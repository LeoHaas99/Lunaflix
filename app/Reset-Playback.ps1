$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$stream = $null
try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    if (Get-Process -Name 'mpc-be','mpc-be64' -ErrorAction SilentlyContinue) {
        throw 'Close MPC-BE first, then reset the position. An open player could save the old position again.'
    }
    $stream = [System.IO.File]::Open($request.file, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    if (Get-Process -Name 'mpc-be','mpc-be64' -ErrorAction SilentlyContinue) { throw 'Close MPC-BE first, then try again.' }
    $memory = New-Object System.IO.MemoryStream
    $stream.CopyTo($memory)
    $original = $memory.ToArray()
    $memory.Dispose()
    if ([Convert]::ToBase64String($original) -cne $request.before) { throw 'MPC-BE history changed. Refresh and try again.' }
    # Keep the exact previous file as a recovery copy before touching the original.
    [System.IO.File]::WriteAllBytes(($request.file + '.lunaflix-reset.bak'), $original)
    $updated = [Convert]::FromBase64String($request.after)
    $stream.Position = 0
    $stream.Write($updated,0,$updated.Length)
    $stream.SetLength($updated.Length)
    $stream.Flush($true)
    $stream.Dispose()
    $stream = $null
    '{"ok":true}'
} catch {
    @{ok=$false;error=$_.Exception.Message} | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($null -ne $stream) { $stream.Dispose() }
}
