[CmdletBinding(DefaultParameterSetName='Setup')]
param(
  [Parameter(Mandatory,ParameterSetName='Prepare')][string]$ClientFile,
  [Parameter(Mandatory,ParameterSetName='Setup')][ValidatePattern('^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$')][string]$Name,
  [Parameter(Mandatory,ParameterSetName='Setup')][switch]$AcceptTerms,
  [Parameter(Mandatory,ParameterSetName='Renew')][switch]$Renew,
  [Parameter(Mandatory,ParameterSetName='Retry')][switch]$Retry
)
$ErrorActionPreference='Stop'
$dir=Join-Path $PSScriptRoot 'phone-dns'
$client=Join-Path $dir 'lego.exe'
# Official go-acme/lego v5.10.3, windows/amd64. Never run an unverified client with a DNS credential.
$digest='73029398D87A666F6A3F1632D033A6BA720FF6A540E40E5950294ED24A9C9EB9'
if ($ClientFile) {
  if ((Get-FileHash -LiteralPath $ClientFile).Hash -ne $digest) { throw 'Unexpected lego.exe version.' }
  if (!(Test-Path -LiteralPath $dir)) {
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      [Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','ContainerInherit, ObjectInherit','None','Allow'))
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
      [void][IO.Directory]::CreateDirectory($dir,$acl)
    } else {
      [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($dir),$acl)
    }
  }
  Copy-Item -LiteralPath $ClientFile -Destination $client -Force
  return
}
if ((Get-FileHash -LiteralPath $client).Hash -ne $digest) { throw 'Missing verified ACME client.' }
$phone=(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'install-settings.json') | ConvertFrom-Json).phone
$ip=$phone.host
if (!$phone.tlsDirectory -or $ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -or
    ([ipaddress]$ip).ToString() -ne $ip) { throw 'Configure home HTTPS first.' }
$active=Join-Path $dir 'active.json'
$pending=Join-Path $dir 'pending.json'
$utf8=[Text.UTF8Encoding]::new($false)
$tokenFormat='^[a-zA-Z0-9-]{20,128}$'

function Read-DuckDnsToken {
  Add-Type -AssemblyName System.Windows.Forms
  $form=[Windows.Forms.Form]::new()
  $form.Text='Lunaflix | Home HTTPS'
  $form.ClientSize=[Drawing.Size]::new(490,234)
  $form.StartPosition='CenterScreen'
  $form.FormBorderStyle='FixedDialog'
  $form.MaximizeBox=$false
  $label=[Windows.Forms.Label]::new()
  $label.SetBounds(18,14,456,95)
  $label.Text="Set up https://$Name.duckdns.org for home Wi-Fi.`r`n`r`nCopy the long value next to 'token' at the top of the DuckDNS account page. Paste it below. Lunaflix will set the address to $ip and store the token encrypted for certificate renewal."
  $box=[Windows.Forms.TextBox]::new()
  $box.SetBounds(18,112,454,26)
  $box.UseSystemPasswordChar=$true
  $hint=[Windows.Forms.Label]::new()
  $hint.SetBounds(18,140,454,36)
  $ok=[Windows.Forms.Button]::new()
  $ok.SetBounds(287,182,185,33)
  $ok.Text='Set up home HTTPS'
  $ok.Enabled=$false
  $ok.DialogResult='OK'
  $box.Add_TextChanged({
    $ok.Enabled=$box.Text.Trim() -match $tokenFormat
    $hint.Text=if ($ok.Enabled) { '' } else { 'Check that you copied the entire token, including the hyphens.' }
  })
  $form.AcceptButton=$ok
  $form.Controls.AddRange(@($label,$box,$hint,$ok))
  try {
    if ($form.ShowDialog() -eq 'OK') { return $box.Text.Trim() }
  } finally { $box.Clear(); $form.Dispose() }
}

if ($Renew -or $Retry) {
  $record=Get-Content -LiteralPath $(if ($Renew) {$active} else {$pending}) -Raw | ConvertFrom-Json
  if ($record.domain -notmatch '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org$' -or $record.address -ne $ip) {
    throw 'Reconfigure the DuckDNS name for this home address.'
  }
  $Name=$record.domain.Split('.')[0]
  $secure=ConvertTo-SecureString ([IO.File]::ReadAllText((Join-Path $dir "$Name.token")))
  $token=[Net.NetworkCredential]::new('',$secure).Password
} else {
  if (!$AcceptTerms) { throw "The Let's Encrypt subscriber agreement needs approval." }
  $Name=$Name.ToLowerInvariant()
  $token=Read-DuckDnsToken
  if (!$token) { return }
}
$domain="$Name.duckdns.org"
$record=@{domain=$domain;address=$ip} | ConvertTo-Json -Compress
$status=Join-Path $dir 'status.txt'
function Set-DuckStatus([string]$message) {
  [IO.File]::WriteAllText($status,([DateTimeOffset]::Now.ToString('s')+' '+$message),$utf8)
}
function Stop-DuckSetup([string]$message) {
  Set-DuckStatus $message
  if (!$Renew -and !$Retry) {
    [void][Windows.Forms.MessageBox]::Show($message,'Lunaflix | Home HTTPS','OK','Warning')
  }
  exit 1
}
function Set-DuckHomeAddress {
  # An omitted ip would publish the public WAN address.
  Set-DuckStatus 'Checking the private DNS address.'
  try {
    $reply=Invoke-RestMethod -UseBasicParsing -Uri "https://www.duckdns.org/update?domains=$Name&token=$token&ip=$ip&verbose=true" -MaximumRedirection 0 -TimeoutSec 30
  } catch { Stop-DuckSetup 'DuckDNS update unavailable. Check the connection and try again.' }
  $lines=$reply.Trim() -split '\r\n|\n|\r'
  if ($lines[0].Trim() -eq 'KO') { Stop-DuckSetup "DuckDNS refused the update. Check that $Name is listed under domains in the account you copied the token from." }
  if ($lines[0].Trim() -ne 'OK' -or $lines.Count -lt 3) { Stop-DuckSetup 'DuckDNS returned an unexpected response. Check the current IP on the dashboard.' }
  if ($lines[1].Trim() -ne $ip -or $lines[2].Trim()) { Stop-DuckSetup "Check that the current IP is $ip and IPv6 is empty." }
}
if ($token -notmatch $tokenFormat) { Stop-DuckSetup 'Invalid token format.' }
$lock=[IO.File]::Open((Join-Path $dir 'update.lock'),'OpenOrCreate','ReadWrite','None')
try {
  if (!$Renew) {
    Set-DuckHomeAddress
    $encrypted=ConvertFrom-SecureString (ConvertTo-SecureString $token -AsPlainText -Force)
    [IO.File]::WriteAllText((Join-Path $dir "$Name.token"),$encrypted,$utf8)
    [IO.File]::WriteAllText($pending,$record,$utf8)
  }
  Set-DuckStatus 'Checking the certificate with DNS validation.'
  $store=Join-Path $dir 'acme'
  $start=[Diagnostics.ProcessStartInfo]::new()
  $start.FileName=$client
  $start.WorkingDirectory=$dir
  $start.UseShellExecute=$false
  $start.CreateNoWindow=$true
  $start.RedirectStandardError=$true
  $start.RedirectStandardOutput=$true
  $start.EnvironmentVariables['DUCKDNS_TOKEN']=$token
  $start.EnvironmentVariables['LEGO_DISABLE_CNAME_SUPPORT']='true'
  $start.Arguments='run --accept-tos --server letsencrypt --account-id lunaflix --key-type EC384 --dns duckdns --dns.propagation.wait 90s --domains '+$domain+' --path "'+$store+'"'
  $process=[Diagnostics.Process]::Start($start)
  # Provider failures can contain credential-bearing URLs. Keep raw logs off disk.
  $errors=$process.StandardError.ReadToEndAsync()
  $output=$process.StandardOutput.ReadToEndAsync()
  $finished=$process.WaitForExit(720000)
  if (!$finished) { $process.Kill() }
  # Reassert the home address after DNS validation, even on failed renewal.
  Set-DuckHomeAddress
  if (!$finished) { Set-DuckStatus 'ACME timeout.'; exit 1 }
  if ($process.ExitCode -ne 0) {
    $reason=switch -Regex ($errors.Result) {
      'rateLimited' { 'Certificate authority rate limit.'; break }
      'NXDOMAIN|SERVFAIL|incorrect TXT|DNS problem' { 'The certificate authority could not verify the DNS record.'; break }
      'request to change TXT|duckdns:' { 'DuckDNS validation record update failed.'; break }
      default { 'Certificate request failed.' }
    }
    Set-DuckStatus $reason
    exit 1
  }
  if (!(Test-Path -LiteralPath (Join-Path $store "certificates\$domain.crt")) -or
      !(Test-Path -LiteralPath (Join-Path $store "certificates\$domain.key"))) {
    Set-DuckStatus 'Certificate files were not generated.'
    exit 1
  }
  if (!$Renew) { [IO.File]::WriteAllText($active,$record,$utf8) }
  Set-DuckStatus 'Certificate check complete.'
} finally { $lock.Dispose() }
