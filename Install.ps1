[CmdletBinding()]
param(
  [switch]$Restore,
  [string]$BackupFolder,
  [string]$NodePath,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\Lunaflix'),
  [string]$DataDir,
  [ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$LetterboxdProfile,
  [ValidatePattern('^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$')][string]$PhoneAddress,
  [string]$PhoneFFmpeg,
  [string]$AndroidBundle,
  [string]$AndroidPlatformTools,
  [switch]$PhoneRTX,
  [ValidateSet('Code','HomeNetwork')][string]$PhoneAccessMode,
  [switch]$PhoneHttps,
  [switch]$RenewPhoneCertificate,
  [switch]$DisablePhoneAccess,
  [switch]$AirRemoteStartup,
  [switch]$BackgroundStartup,
  [switch]$DualTV,
  [switch]$NoShortcut
)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'app'
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
if ($BackgroundStartup) {
  $backgroundLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Lunaflix Background.lnk'
  $background = (New-Object -ComObject WScript.Shell).CreateShortcut($backgroundLink)
  $launcher = Join-Path $InstallDir 'Lunaflix.exe'
  if ((Test-Path -LiteralPath $backgroundLink) -and $background.TargetPath -ne $launcher) {
    throw "Another installation owns $backgroundLink."
  }
}
$configPath = Join-Path $InstallDir 'install-settings.json'
$previous = if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
}
if (!$DataDir) {
  $DataDir = if ($previous.dataDirectory) { $previous.dataDirectory } else { Join-Path $env:LOCALAPPDATA 'Lunaflix\data' }
}
$DataDir = [IO.Path]::GetFullPath($DataDir)
if (($PhoneHttps -or $RenewPhoneCertificate -or $PhoneAccessMode) -and ($DisablePhoneAccess -or (!$PhoneAddress -and !$previous.phone.host))) {
  throw 'Phone settings need phone access enabled and a home IPv4 address.'
}
if (!$PSBoundParameters.ContainsKey('BackupFolder')) {
  if ($previous -and $previous.PSObject.Properties['backupDirectory']) { $BackupFolder = $previous.backupDirectory }
  else {
    $cloud = @($env:OneDriveConsumer,$env:OneDrive) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -First 1
    if ($cloud) { $BackupFolder = Join-Path $cloud 'Lunaflix Backups' }
  }
}
if ($BackupFolder) { $BackupFolder = [IO.Path]::GetFullPath($BackupFolder) }
$database = Join-Path $DataDir 'library.sqlite'
if ($Restore) {
  if (Test-Path -LiteralPath $database) { throw "A library already exists at $database. Nothing was restored or overwritten." }
  if (!$BackupFolder) { throw 'Choose your synced backup with -BackupFolder.' }
  $snapshot = Get-ChildItem -LiteralPath (Join-Path $BackupFolder 'snapshots') -Filter '*.sqlite' -File |
    Where-Object { $_.Name -match '^\d{4}-\d\d-\d\dT[\d-]+Z\.sqlite$' } | Sort-Object Name -Descending | Select-Object -First 1
  if (!$snapshot) { throw 'No Lunaflix database snapshots were found in that backup.' }
}
if (!$NodePath) {
  $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($node) { $NodePath = $node.Source }
  elseif (Test-Path -LiteralPath (Join-Path $InstallDir 'runtime\node.exe')) { $NodePath = Join-Path $InstallDir 'runtime\node.exe' }
  else { throw 'Install Node.js 24 or later, or pass -NodePath with the path to node.exe.' }
}
$NodePath = (Resolve-Path -LiteralPath $NodePath).Path
& $NodePath -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { throw 'Node.js 24 or later is required.' }
$compiler = @('Framework64','Framework') | ForEach-Object {
  Join-Path $env:WINDIR "Microsoft.NET\$_\v4.0.30319\csc.exe"
} | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (!$compiler) { throw 'The Windows .NET Framework 4.x C# compiler is required for the launchers.' }
function Get-ContentDigest([string]$File) {
  $stream=[IO.File]::OpenRead($File)
  try {
    $sha=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)) } finally { $sha.Dispose() }
  } finally { $stream.Dispose() }
}
function Copy-Changed([string]$From, [string]$To) {
  if (Test-Path -LiteralPath $To -PathType Leaf) {
    if ((Get-ContentDigest $From) -eq (Get-ContentDigest $To)) { return }
  }
  Copy-Item -LiteralPath $From -Destination $To -Force
}
$runtime = Join-Path $InstallDir 'runtime'
$public = Join-Path $InstallDir 'public'
foreach ($dir in @($InstallDir,$public,$runtime,$DataDir)) { [void][IO.Directory]::CreateDirectory($dir) }
if ($AndroidBundle) {
  $apk=Join-Path $AndroidBundle 'Lunaflix.apk'
  $releaseInfo=Join-Path $AndroidBundle 'release.json'
  $release=Get-Content -LiteralPath $releaseInfo -Raw | ConvertFrom-Json
  if (!$release.code -or (Get-FileHash -LiteralPath $apk).Hash -ne $release.sha256) { throw 'Android package verification failed.' }
  $destination=Join-Path $DataDir 'android'
  [void][IO.Directory]::CreateDirectory($destination)
  Copy-Changed $apk (Join-Path $destination 'Lunaflix.apk')
  Copy-Changed $releaseInfo (Join-Path $destination 'release.json')
}
if ($AndroidPlatformTools) {
  $toolsDirectory=Join-Path $runtime 'platform-tools'
  [void][IO.Directory]::CreateDirectory($toolsDirectory)
  foreach ($name in @('adb.exe','AdbWinApi.dll','AdbWinUsbApi.dll','NOTICE.txt')) {
    Copy-Changed (Join-Path $AndroidPlatformTools $name) (Join-Path $toolsDirectory $name)
  }
}
if ($PhoneRTX) {
  if (![Environment]::Is64BitOperatingSystem) { throw 'Phone RTX requires Windows x64.' }
  $version = '9.46'
  $package = "NVEncC_${version}_x64.7z"
  $cache = Join-Path $PSScriptRoot 'runtime'
  $archive = Join-Path $cache $package
  $target = Join-Path $runtime "nvenc-$version"
  [void][IO.Directory]::CreateDirectory($cache)
  if (!(Test-Path -LiteralPath $archive -PathType Leaf)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/rigaya/NVEnc/releases/download/$version/$package" -OutFile $archive
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '8015ABD66DDF3D1A5E611B1F47E332A8146338FC18C95FA1C65A842842236EDF') {
    throw "NVEncC checksum mismatch. Check $archive before retrying."
  }
  [void][IO.Directory]::CreateDirectory($target)
  & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $target --exclude=HWEncVppPreview.exe --exclude=nvVFXVideoFrameGeneration.dll
  if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the RTX Video encoder.' }
}
if ($DualTV -or (Test-Path -LiteralPath (Join-Path $InstallDir 'dual\Lunaflix-Dual.exe'))) {
  & (Join-Path $PSScriptRoot 'scripts\Install-DualTV.ps1') -InstallDir $InstallDir -Compiler $compiler -Fetch:$DualTV
}
# Only the application payload is installed. Local databases and configuration never come from the checkout.
foreach ($f in (Get-ChildItem -LiteralPath $source -File)) {
  if ($f.Extension -in @('.mjs','.ps1','.ico') -or $f.Name -eq 'version.txt') { Copy-Changed $f.FullName (Join-Path $InstallDir $f.Name) }
}
foreach ($f in (Get-ChildItem -LiteralPath (Join-Path $source 'public') -File)) {
  if ($f.Extension -in @('.js','.html','.css','.svg','.ico','.png','.webmanifest')) { Copy-Changed $f.FullName (Join-Path $public $f.Name) }
}
Copy-Changed $NodePath (Join-Path $runtime 'node.exe')
$receiver = Join-Path $InstallDir 'Lunaflix-AirRemote.exe'
$remoteLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Lunaflix AIR-300.lnk'
$resumeRemote = $false
if (Test-Path -LiteralPath $remoteLink) {
  $remoteShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($remoteLink)
  $resumeRemote = $remoteShortcut.TargetPath -eq $receiver
  if ($AirRemoteStartup -and !$resumeRemote) { throw "Another installation owns $remoteLink." }
}
foreach ($pair in @(@('Launcher.cs','Lunaflix.exe'),@('TV-Return.cs','Lunaflix-TV-Return.exe'),@('AirRemote.cs','Lunaflix-AirRemote.exe'))) {
  $cs = Join-Path (Join-Path $PSScriptRoot 'native') $pair[0]
  $out = Join-Path $InstallDir $pair[1]
  if ($out -eq $receiver) {
    $cs = @($cs,(Join-Path $PSScriptRoot 'native\BlackScreen.cs'),(Join-Path $PSScriptRoot 'native\BlackScreenInput.cs'),
            (Join-Path $PSScriptRoot 'native\SunshineStream.cs'),(Join-Path $PSScriptRoot 'native\MoonlightWatch.cs'),'/reference:System.Drawing.dll')
    foreach ($listener in (Get-Process -Name Lunaflix-AirRemote -ErrorAction SilentlyContinue)) {
      if ($listener.Path -eq $receiver -and $listener.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId) {
        Stop-Process -InputObject $listener
        [void]$listener.WaitForExit(5000)
        $resumeRemote = $true
      }
    }
  }
  & $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll "/win32icon:$(Join-Path $InstallDir 'Lunaflix.ico')" "/out:$out" $cs
  if ($LASTEXITCODE -ne 0) { throw "Could not build $($pair[1])." }
}
$wpf = Join-Path (Split-Path -Parent $compiler) 'WPF'
$native = Join-Path $PSScriptRoot 'native'
& $compiler /nologo /target:winexe /optimize+ /codepage:65001 /reference:System.Xaml.dll `
  "/reference:$wpf\WindowsBase.dll" "/reference:$wpf\PresentationCore.dll" "/reference:$wpf\PresentationFramework.dll" `
  "/win32icon:$(Join-Path $InstallDir 'Lunaflix.ico')" "/out:$InstallDir\Lunaflix-Player.exe" `
  "/resource:$native\Player.xaml,Player.xaml" "$native\Player.cs" "$native\MpcSession.cs" "$native\PlayerView.cs" "$native\PlayerRemote.cs" `
  "/resource:$public\pointers.svg,pointers.svg" "$native\PlayerCursor.cs" "$native\PlayerMouse.cs" "$native\PlayerPreview.cs" `
  "$native\BlackScreenInput.cs" "$native\PlayerBlackScreen.cs" "$native\MoonlightRefresh.cs" "$native\SunshineStream.cs"
if ($LASTEXITCODE -ne 0) { throw 'Could not build Lunaflix Player.' }
if ($Restore) {
  $tempDb = Join-Path $DataDir ('restore-'+[guid]::NewGuid().ToString('N')+'.sqlite')
  try {
    [IO.File]::Copy($snapshot.FullName,$tempDb,$false)
    & $NodePath (Join-Path $PSScriptRoot 'scripts\verify-backup.mjs') $tempDb
    if ($LASTEXITCODE -ne 0) { throw 'The selected snapshot did not pass the database check.' }
    $fromArt = Join-Path $BackupFolder 'artwork'
    if (Test-Path -LiteralPath $fromArt -PathType Container) {
      $toArt = Join-Path $DataDir 'artwork'
      [void][IO.Directory]::CreateDirectory($toArt)
      foreach ($img in (Get-ChildItem -LiteralPath $fromArt -File | Where-Object { $_.Name -match '^(movie|tv)-\d+-(poster|backdrop)\.(jpg|png)$' })) {
        $to = Join-Path $toArt $img.Name
        if (!(Test-Path -LiteralPath $to)) { [IO.File]::Copy($img.FullName,$to,$false) }
        if ((Get-ContentDigest $img.FullName) -ne (Get-ContentDigest $to)) { throw "Artwork verification failed for $($img.Name)." }
      }
    } else { Write-Warning 'This backup has no artwork folder.' }
    [IO.File]::Move($tempDb,$database)
  } finally { if ([IO.File]::Exists($tempDb)) { [IO.File]::Delete($tempDb) } }
}
$config = [ordered]@{dataDirectory=$DataDir;backupDirectory=$BackupFolder}
if ($LetterboxdProfile) { $config.letterboxdProfile=$LetterboxdProfile }
elseif ($previous.letterboxdProfile) { $config.letterboxdProfile=$previous.letterboxdProfile }
if (!$DisablePhoneAccess -and ($PhoneAddress -or $previous.phone.host)) {
  $address = if ($PhoneAddress) { $PhoneAddress } else { $previous.phone.host }
  if ([Net.IPAddress]::Parse($address).ToString() -ne $address) { throw 'Enter the full IPv4 address of your PC on home Wi-Fi.' }
  $config.phone = @{host=$address}
  # A regular update keeps the choice. A different adapter requires a fresh opt-in.
  $keepHomeAccess = !$PhoneAccessMode -and $address -eq $previous.phone.host -and $previous.phone.accessMode -ceq 'HomeNetwork'
  if ($PhoneAccessMode -eq 'HomeNetwork' -or $keepHomeAccess) {
    $config.phone.accessMode = 'HomeNetwork'
  } else {
    $password = $previous.phone.password
    if (!$password) {
      $bytes = New-Object byte[] 18
      $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
      try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
      $password = [Convert]::ToBase64String($bytes)
    }
    $config.phone.password = $password
    if ($previous.phone.allowShortCode -is [bool] -and $previous.phone.allowShortCode) { $config.phone.allowShortCode = $true }
  }
  if ($PhoneFFmpeg) { $config.phone.ffmpeg = (Get-Item -LiteralPath $PhoneFFmpeg).FullName }
  elseif ($previous.phone.ffmpeg) { $config.phone.ffmpeg = $previous.phone.ffmpeg }
  if ($PhoneHttps -or $RenewPhoneCertificate -or $previous.phone.tlsDirectory -or $config.phone.accessMode -eq 'HomeNetwork') {
    $tls = $previous.phone.tlsDirectory
    if (!$tls -or $RenewPhoneCertificate -or $address -ne $previous.phone.host) {
      $tls = Join-Path $InstallDir ('phone-tls\'+[guid]::NewGuid().ToString('N'))
      & (Join-Path $PSScriptRoot 'scripts\New-PhoneCertificate.ps1') -Directory $tls -Address $address
      Write-Output "Transfer only Lunaflix-Home.cer from $tls to your phone."
    }
    $config.phone.tlsDirectory = $tls
  }
}
[IO.File]::WriteAllText($configPath,($config | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
if (!$NoShortcut) {
  $start = [Environment]::GetFolderPath('Programs')
  [void][IO.Directory]::CreateDirectory($start)
  $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $start 'Lunaflix.lnk'))
  $shortcut.TargetPath=Join-Path $InstallDir 'Lunaflix.exe'
  $shortcut.WorkingDirectory=$InstallDir
  $shortcut.IconLocation=$shortcut.TargetPath+',0'
  $shortcut.Save()
}
if ($BackgroundStartup) {
  $background.TargetPath = $launcher
  $background.Arguments = '--background'
  $background.WorkingDirectory = $InstallDir
  $background.Description = 'Start the Lunaflix server at sign-in without opening a window'
  $background.Save()
}
if ($AirRemoteStartup) {
  $remoteShortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($remoteLink)
  $remoteShortcut.TargetPath = $receiver
  $remoteShortcut.WorkingDirectory = $InstallDir
  $remoteShortcut.Description = 'Open Lunaflix in desktop mode with the Fantec AIR-300 power button'
  $remoteShortcut.Save()
}
if ($AirRemoteStartup -or $resumeRemote) {
  Start-Process -FilePath $receiver -WindowStyle Hidden
}
Write-Output "Installed Lunaflix in $InstallDir."
if ($config.phone.tlsDirectory) {
  if ($config.phone.accessMode -eq 'HomeNetwork') { Write-Output 'Every device on the home subnet can access the phone library without a code.' }
  Write-Output 'Phone address: https://lunaflix.local'
  Write-Output "Phone setup: http://$($config.phone.host):47832/"
} elseif ($PhoneAddress -and $config.phone) {
  Write-Output "Phone address: http://${PhoneAddress}:47832"
  Write-Output "Phone access code: $($config.phone.password)"
}
if ($Restore) { Write-Output "Restored $($snapshot.Name). Reconnect your drive and TMDB in Settings." }
