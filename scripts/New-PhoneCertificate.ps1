param(
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][ipaddress]$Address
)
$ErrorActionPreference = 'Stop'
if ($Address.AddressFamily -ne 'InterNetwork') { throw 'Choose an IPv4 address.' }

# Generate a unique issuer for this installation. Only its PUBLIC certificate
# leaves this process. The saved key is for the phone server alone.
$issuerKey = [Security.Cryptography.RSACng]::new(2048)
$serverKey = [Security.Cryptography.RSACng]::new(2048)
$sign = [Security.Cryptography.RSASignaturePadding]::Pkcs1
$sha = [Security.Cryptography.HashAlgorithmName]::SHA256
$now = [DateTimeOffset]::UtcNow
$certPath = Join-Path $Directory 'Lunaflix-Home.cer'
$serverPath = Join-Path $Directory 'server.pfx'
try {
  $id = [guid]::NewGuid().ToString('N').Substring(0,10)
  $root = [Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=Lunaflix Home $id",$issuerKey,$sha,$sign)
  $root.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$true,0,$true))
  $root.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('KeyCertSign, CrlSign',$true))
  $root.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($root.PublicKey,$false))
  $issuer = $root.CreateSelfSigned($now.AddDays(-1),$now.AddDays(801))

  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=lunaflix.local',$serverKey,$sha,$sign)
  $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddDnsName('lunaflix.local')
  $san.AddIpAddress($Address)
  $request.CertificateExtensions.Add($san.Build())
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('DigitalSignature, KeyEncipherment',$true))
  $usage = [Security.Cryptography.OidCollection]::new()
  [void]$usage.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($usage,$false))
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($request.PublicKey,$false))
  $leaf = $request.Create($issuer,$now.AddMinutes(-10),$now.AddDays(800),[guid]::NewGuid().ToByteArray())
  $server = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($leaf,$serverKey)
  $pfx = $server.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,'')
  if (Test-Path -LiteralPath $Directory) { throw 'Choose a new folder for phone certificates.' }
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','ContainerInherit, ObjectInherit','None','Allow'))
  if ($PSVersionTable.PSEdition -eq 'Desktop') {
    [void][IO.Directory]::CreateDirectory($Directory,$acl)
  } else {
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($Directory),$acl)
  }
  [IO.File]::WriteAllBytes($serverPath,$pfx)
  [IO.File]::WriteAllBytes((Join-Path $Directory 'server.cer'),$leaf.RawData)
  [IO.File]::WriteAllBytes($certPath,$issuer.RawData)
} finally {
  foreach ($resource in @($server,$leaf,$issuer,$serverKey,$issuerKey)) {
    if ($resource) { $resource.Dispose() }
  }
}
