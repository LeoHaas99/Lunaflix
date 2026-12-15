$ErrorActionPreference='Stop'
try {
 # Node may inherit module paths from PowerShell 7. Use Windows PowerShell's bundled cmdlets.
 Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
 $request=([Console]::In.ReadToEnd() | ConvertFrom-Json)
 if ($request.action -eq 'protect') {
  $secure=ConvertTo-SecureString -String $request.value -AsPlainText -Force
  [Console]::Out.Write((ConvertFrom-SecureString $secure))
 } elseif ($request.action -eq 'unprotect') {
  $secure=ConvertTo-SecureString -String $request.value
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
 } else { throw 'Unknown operation' }
} catch { [Console]::Error.Write('Could not access the Windows-protected TMDB credential. Please enter it again in Settings.');exit 1 }
