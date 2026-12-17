# A separate process survives a Node crash. Scope the Windows synchronization
# objects to this installation so a test copy cannot stop the installed app.
function Get-LunaflixWatchName($folder) {
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($folder.ToUpperInvariant())
        return 'Local\Lunaflix-' + [BitConverter]::ToString($hash.ComputeHash($bytes))
    } finally { $hash.Dispose() }
}

function Stop-LunaflixWatch($folder) {
    $name = Get-LunaflixWatchName $folder
    $stop = [Threading.EventWaitHandle]::new($false, 'ManualReset', "$name-stop")
    $lock = [Threading.Mutex]::new($false, $name)
    try {
        [void]$stop.Set()
        try { $owned = $lock.WaitOne(10000) }
        catch [Threading.AbandonedMutexException] { $owned = $true }
        if (!$owned) { throw 'Lunaflix server monitor did not stop.' }
        $lock.ReleaseMutex()
    } finally { $stop.Dispose(); $lock.Dispose() }
}

function Start-LunaflixWatch($folder, $data) {
    $name = Get-LunaflixWatchName $folder
    $lock = [Threading.Mutex]::new($false, $name)
    $owned = $false
    try {
        try { $owned = $lock.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $owned = $true }
        if (!$owned) { return }
        $stop = [Threading.EventWaitHandle]::new($false, 'ManualReset', "$name-stop")
        $start = [Diagnostics.ProcessStartInfo]::new()
        $start.FileName = Join-Path $folder 'runtime\node.exe'
        $start.Arguments = '"' + (Join-Path $folder 'server.mjs') + '"'
        $start.WorkingDirectory = $folder
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $delay = 1
        while (!$stop.WaitOne(0)) {
            $uptime = [Diagnostics.Stopwatch]::StartNew()
            try { $child = [Diagnostics.Process]::Start($start) }
            catch {
                # An update can briefly lock the runtime during recovery.
                if ($stop.WaitOne($delay * 1000)) { return }
                $delay = [Math]::Min(60, $delay * 2)
                continue
            }
            try {
                while (!$child.WaitForExit(500)) {
                    if ($stop.WaitOne(0)) {
                        if (!$child.HasExited) { $child.Kill() }
                        [void]$child.WaitForExit(5000)
                        return
                    }
                }
                if ($child.ExitCode -eq 0 -or $stop.WaitOne(0)) { return }
                if ($uptime.Elapsed.TotalSeconds -ge 60) { $delay = 1 }
                $failure = @{time=[DateTime]::UtcNow.ToString('o'); pid=$child.Id; exitCode=$child.ExitCode; retrySeconds=$delay}
                try {
                    [IO.File]::WriteAllText((Join-Path $data 'server-crash.json'), ($failure | ConvertTo-Json))
                } catch { Write-Warning 'Could not save server crash details.' }
            } finally { $child.Dispose() }
            if ($stop.WaitOne($delay * 1000)) { return }
            $delay = [Math]::Min(60, $delay * 2)
        }
    } finally {
        if ($stop) { $stop.Dispose() }
        if ($owned) { $lock.ReleaseMutex() }
        $lock.Dispose()
    }
}
