[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$InstallDir,
  [Parameter(Mandatory=$true)][string]$Compiler,
  [switch]$Fetch
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $root 'native'
$dual = Join-Path $InstallDir 'dual'
$cache = Join-Path $root 'runtime\dual-packages'
if (![Environment]::Is64BitOperatingSystem) { throw 'Dual TV requires Windows x64.' }
foreach ($name in 'Lunaflix-Dual','Lunaflix-Screen') {
  if (Get-Process -Name $name -ErrorAction SilentlyContinue) { throw 'End Dual TV in Settings before updating.' }
}
function Expand-VerifiedPackage([string]$Url, [string]$Digest, [string]$Location, [string[]]$Files) {
  $archive = Join-Path $cache ([IO.Path]::GetFileName($Url))
  if (!(Test-Path -LiteralPath $archive -PathType Leaf)) {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $archive
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Digest) {
    throw "Unexpected SHA-256 for $archive. The package was not installed."
  }
  $stage = Join-Path $cache ([guid]::NewGuid().ToString('N'))
  [void][IO.Directory]::CreateDirectory($stage)
  [void][IO.Directory]::CreateDirectory($Location)
  & "$env:WINDIR\System32\tar.exe" -xf $archive -C $stage @Files
  if ($LASTEXITCODE) { throw "Could not unpack $archive." }
  foreach ($member in $Files) {
    $source = Join-Path $stage $member
    if ($member.EndsWith('.cat')) {
      $signature = Get-AuthenticodeSignature -LiteralPath $source
      if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'SignPath Foundation') {
        throw 'The virtual display catalog did not pass the publisher check.'
      }
    }
    Move-Item -LiteralPath $source -Destination (Join-Path $Location ([IO.Path]::GetFileName($member))) -Force
  }
}
if ($Fetch) {
  [void][IO.Directory]::CreateDirectory($cache)
  Expand-VerifiedPackage 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/26.12.3/VirtualDisplayDriver-x64.Driver.Only.zip' '9238068C6288E05445381E7BFB111D71E1A554D44F5F9293D5156D181C83C066' (Join-Path $dual 'vdd') @('MttVDD.cat','MttVDD.inf','MttVDD.dll')
  Expand-VerifiedPackage 'https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-dev-x86_64-20261210-git-afd386480c.7z' '9F7CB0C52E4E1297AA5AB2E33FE59273B81646A8D93B9361042D8D4C875D3AF5' $dual @('libmpv-2.dll')
  Expand-VerifiedPackage 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA' $dual @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll')
}
$flags = @('/nologo','/platform:x64','/optimize+','/codepage:65001','/target:winexe')
& $Compiler @flags "/out:$dual\Lunaflix-Screen.exe" "$native\DualDisplay.cs"
if ($LASTEXITCODE) { throw 'Could not build the temporary display helper.' }
$files = 'DualHost.cs','DualSunshine.cs','DualScreens.cs','DualPlayer.cs','DualAudio.cs','BlackScreenInput.cs','SunshineStream.cs','MoonlightRefresh.cs' | ForEach-Object { Join-Path $native $_ }
& $Compiler @flags "/out:$dual\Lunaflix-Dual.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Management.dll /reference:System.Web.Extensions.dll "/reference:$dual\Microsoft.Web.WebView2.Core.dll" "/reference:$dual\Microsoft.Web.WebView2.WinForms.dll" @files
if ($LASTEXITCODE) { throw 'Could not build the Dual TV player.' }
