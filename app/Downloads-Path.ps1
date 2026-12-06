$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$key = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
$value = $key.'{374DE290-123F-4565-9164-39C4925E467B}'
if (!$value) { throw 'Downloads folder is not configured.' }
[Environment]::ExpandEnvironmentVariables($value)
