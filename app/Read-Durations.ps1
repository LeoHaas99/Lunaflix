$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$files = [Console]::In.ReadToEnd() | ConvertFrom-Json
$shell = New-Object -ComObject Shell.Application
$result = @{}
foreach ($file in $files) {
    try {
        $folder = $shell.NameSpace([System.IO.Path]::GetDirectoryName($file.path))
        $item = $folder.ParseName([System.IO.Path]::GetFileName($file.path))
        $ticks = $item.ExtendedProperty('System.Media.Duration')
        if ($ticks -gt 0) { $result[$file.id] = [double]$ticks / 10000000 }
    } catch { }
}
ConvertTo-Json -InputObject $result -Compress
