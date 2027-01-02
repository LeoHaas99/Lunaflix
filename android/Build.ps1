[CmdletBinding()]
param(
  [string]$Gradle='gradle.bat',
  [string]$HomeDirectory,
  [string]$Output=(Join-Path $PSScriptRoot '..\runtime\android-release'),
  [string]$SigningDirectory=(Join-Path ([Environment]::GetFolderPath('UserProfile')) '.android\lunaflix')
)
$ErrorActionPreference='Stop'
if(!$env:JAVA_HOME -or !$env:ANDROID_HOME){ throw 'Set JAVA_HOME and ANDROID_HOME first.' }
$arguments=@('--console=plain','-p',$PSScriptRoot,'testDebugUnitTest','assembleRelease')
if($HomeDirectory){
  $base=(Get-Content -Raw -LiteralPath (Join-Path $HomeDirectory 'home.txt')).Trim()
  if($base -notmatch '^https://[a-zA-Z0-9.-]+(:\d+)?$'){throw 'Use a home HTTPS address with no path or credentials.'}
  $arguments+=('-PlunaflixHome='+(Resolve-Path -LiteralPath $HomeDirectory).Path)
}
& $Gradle @arguments
if($LASTEXITCODE){throw 'Android build failed.'}
$signer=Join-Path $env:ANDROID_HOME 'build-tools\35.0.0\apksigner.bat'
$tool=Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$release=Join-Path $PSScriptRoot 'app\build\outputs\apk\release'
$metadata=(Get-Content -Raw -LiteralPath (Join-Path $release 'output-metadata.json') | ConvertFrom-Json).elements[0]
$apk=Join-Path $release $metadata.outputFile
[void][IO.Directory]::CreateDirectory($SigningDirectory)
[void][IO.Directory]::CreateDirectory($Output)
$store=Join-Path $SigningDirectory 'app.p12'
$secret=Join-Path $SigningDirectory 'password.dpapi'
if(!(Test-Path -LiteralPath $secret)){
  if(Test-Path -LiteralPath $store){throw 'Restore the original signing password before updating this app.'}
  $random=New-Object byte[] 32
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  try{$rng.GetBytes($random)}finally{$rng.Dispose()}
  ConvertTo-SecureString ([Convert]::ToBase64String($random)) -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Encoding ASCII -LiteralPath $secret
}
$password=Get-Content -LiteralPath $secret | ConvertTo-SecureString
$env:LUNAF_APP_SIGNER=[Net.NetworkCredential]::new('local',$password).Password
try{
  if(!(Test-Path -LiteralPath $store)){
    & $tool -genkeypair -keystore $store -storetype PKCS12 -storepass:env LUNAF_APP_SIGNER -alias lunaflix -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Lunaflix Home' -noprompt
    if($LASTEXITCODE){throw 'Could not create signing key.'}
  }
  $package=Join-Path $Output 'Lunaflix.apk'
  & $signer sign --ks $store --ks-pass env:LUNAF_APP_SIGNER --ks-key-alias lunaflix --out $package $apk
  if($LASTEXITCODE){throw 'APK signing failed.'}
  & $signer verify --verbose $package
  if($LASTEXITCODE){throw 'APK verification failed.'}
  $info=@{version=$metadata.versionName;code=$metadata.versionCode;sha256=(Get-FileHash -LiteralPath $package).Hash}
  $info | ConvertTo-Json | Set-Content -Encoding ASCII -LiteralPath (Join-Path $Output 'release.json')
  Write-Output "Built $package"
}finally{
  Remove-Item Env:\LUNAF_APP_SIGNER -ErrorAction SilentlyContinue
}
