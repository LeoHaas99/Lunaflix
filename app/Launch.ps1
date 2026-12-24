param([switch]$NoWindow,[switch]$Restart,[switch]$TV,[switch]$Stop,[switch]$Watch,[switch]$SignIn)
$ErrorActionPreference = 'Stop'
$appFolder = $PSScriptRoot
$dataFolder = Join-Path $appFolder 'data'
$installConfig = Join-Path $appFolder 'install-settings.json'
if (Test-Path -LiteralPath $installConfig) {
    $installSettings = Get-Content -LiteralPath $installConfig -Raw | ConvertFrom-Json
    if ($installSettings.dataDirectory) { $dataFolder = $installSettings.dataDirectory }
}
. (Join-Path $appFolder 'Server-Watch.ps1')
if ($Watch) { Start-LunaflixWatch $appFolder $dataFolder; exit }
$tvLaunch=$TV -or $env:SUNSHINE_APP_NAME -in @('Lunaflix','Lunaflix TV')
$role=if($tvLaunch){'tv'}else{'desktop'}
$remote = Join-Path $appFolder 'Lunaflix-AirRemote.exe'
if (!$Stop -and !$NoWindow) {
    . (Join-Path $appFolder 'App-Window.ps1')
    # Observe the stream even during a cold start or after the TV window
    # closes while playback continues. Local launches leave the watch alone.
    if ($tvLaunch -and $env:SUNSHINE_APP_NAME) {
        $lg = [ReelroomAppWindow]::IsLgLaunch($role,$env:SUNSHINE_APP_NAME,$env:SUNSHINE_CLIENT_NAME)
        $mode = if ($lg) { '--watch-lg' } else { '--cancel-lg-watch' }
        Start-Process -FilePath $remote -ArgumentList $mode -WindowStyle Hidden -ErrorAction SilentlyContinue
    }
}
$url = 'http://127.0.0.1:47831'
$expectedVersion = [IO.File]::ReadAllText((Join-Path $appFolder 'version.txt')).Trim()
if (!$Stop -and !$Restart) {
 try {
    $runningVersion = Invoke-RestMethod -Uri "$url/api/version" -TimeoutSec 2
    if ($runningVersion.version -ne $expectedVersion) { $Restart = $true }
 } catch { $Restart = $true }
}
if ($Restart -or $Stop) {
    Stop-LunaflixWatch $appFolder
    $pidFile = Join-Path $dataFolder 'server.pid'
    if (Test-Path -LiteralPath $pidFile) {
        $serverProcessId = [int]([IO.File]::ReadAllText($pidFile).Trim())
        $existingServer = Get-Process -Id $serverProcessId -ErrorAction SilentlyContinue
        if ($existingServer -and $existingServer.Path -eq (Join-Path $appFolder 'runtime\node.exe')) {
            Stop-Process -Id $serverProcessId
            $existingServer.WaitForExit(5000) | Out-Null
        }
    }
}
if ($Stop) { exit }
try { $null = Invoke-RestMethod -Uri "$url/api/library" -TimeoutSec 2 } catch {
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $startInfo.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Watch'
    $startInfo.WorkingDirectory = $appFolder
    $startInfo.UseShellExecute = $true
    $startInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $null = [System.Diagnostics.Process]::Start($startInfo)
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        Start-Sleep -Milliseconds 250
        try { $null = Invoke-RestMethod -Uri "$url/api/library" -TimeoutSec 1; break } catch {}
    }
}
try {
    $readyVersion = Invoke-RestMethod -Uri "$url/api/version" -TimeoutSec 3
    if ($readyVersion.version -ne $expectedVersion) { throw 'Old server still running.' }
} catch { throw 'Lunaflix could not load its updated server. Close Lunaflix and run Start Lunaflix.cmd again.' }
# Only the Windows background shortcut requests resume. An ordinary window,
# app update or server watchdog restart must never start the display helper.
if ($SignIn -and $NoWindow -and (Test-Path -LiteralPath (Join-Path $appFolder 'dual\resume-at-sign-in') -PathType Leaf)) {
    $session = Invoke-RestMethod -Uri "$url/api/session" -TimeoutSec 5
    $headers = @{ Origin=$url; 'X-Reelroom-Token'=$session.token }
    $null = Invoke-RestMethod -Uri "$url/api/dual-tv" -Method Post -Headers $headers -ContentType 'application/json' `
        -Body '{"enabled":true,"atSignIn":true}' -TimeoutSec 30
}
if ($NoWindow) { exit }
$windowUrl = $url + '/?v=' + $expectedVersion
$windowUrl += '&launcher='+$role
if ($tvLaunch) { $windowUrl += '&layout=tv' }
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (Test-Path -LiteralPath $edge) {
    # Each app window owns its Edge settings. Seed a new app profile before Edge
    # starts so it won't register and download its optional scareware image model.
    $profileName=if($tvLaunch){'TV Browser'}else{'Desktop Browser'}
    $screenProfile=Join-Path (Split-Path -Parent $dataFolder) $profileName
    $localState=Join-Path $screenProfile 'Local State'
    if (![IO.File]::Exists($localState)) {
        $null=[IO.Directory]::CreateDirectory($screenProfile)
        $stream=$null
        try {
            $stream=[IO.File]::Open($localState,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        } catch [IO.IOException] { if (![IO.File]::Exists($localState)) { throw } }
        if ($stream) {
            try {
                $seed=[Text.Encoding]::UTF8.GetBytes('{"edge":{"techscam_detection":{"enabled":false}}}')
                $stream.Write($seed,0,$seed.Length)
            } finally { $stream.Dispose() }
        }
    }
    $startFull=$true
    try { $startFull=[bool](Invoke-RestMethod -Uri "$url/api/window-startup" -TimeoutSec 3).$role } catch {}
    if ($startFull) {
        $window = Show-LunaflixFullWindow -Edge $edge -Url $windowUrl -ProfileDir $screenProfile -Role $role
    } else {
        $previousWindows = @([ReelroomAppWindow]::Find())
        $windowInfo = New-Object System.Diagnostics.ProcessStartInfo
        $windowInfo.FileName = $edge
        $windowInfo.Arguments = '--user-data-dir="' + $screenProfile + '" --no-first-run --no-default-browser-check --disable-background-mode --app="' + $windowUrl + '" --start-maximized'
        $windowInfo.UseShellExecute = $true
        $windowInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Maximized
        $null = [System.Diagnostics.Process]::Start($windowInfo)
        $window = Set-ReelroomMaximized -PreviousWindows $previousWindows
    }
    if ($window) {
        $ownerId = [ReelroomAppWindow]::WindowOwner($window)
        $browser = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId" -ErrorAction SilentlyContinue
        if ($browser.CommandLine -and $browser.CommandLine.IndexOf($screenProfile,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
            if ([ReelroomAppWindow]::MarkRemote($window)) {
                # Sunshine launches the library, but a shared background server launches
                # the player. Refresh the client marker even when Edge reuses a window.
                [ReelroomAppWindow]::MarkLgStream($window,$role,$env:SUNSHINE_APP_NAME,$env:SUNSHINE_CLIENT_NAME)
                Start-Process -FilePath $remote -WindowStyle Hidden -ErrorAction SilentlyContinue
            }
        }
    }
} else { $null = [System.Diagnostics.Process]::Start($windowUrl) }
