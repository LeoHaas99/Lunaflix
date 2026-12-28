param(
 [Parameter(Mandatory=$true)][string]$Browser,
 [Parameter(Mandatory=$true)][string]$Url,
 [string]$SecondUrl,[string]$ThirdUrl,
 [switch]$ValidateOnly
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class LunaflixBraveWindow {
 public delegate bool Callback(IntPtr hwnd, IntPtr extra);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback cb, IntPtr extra);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint thread);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr obj,int index,StringBuilder text,int size,out int needed);
 public static string DesktopName() {var text=new StringBuilder(512);int needed;GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,text,1024,out needed);return text.ToString();}
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
 [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hwnd);
 public static void Activate(IntPtr hwnd) {
  uint ignored; uint foregroundThread=GetWindowThreadProcessId(GetForegroundWindow(),out ignored);
  uint currentThread=GetCurrentThreadId(); bool attached=false;
  try {if(foregroundThread!=0 && foregroundThread!=currentThread)attached=AttachThreadInput(currentThread,foregroundThread,true);
   BringWindowToTop(hwnd);SetForegroundWindow(hwnd);
  } finally {if(attached)AttachThreadInput(currentThread,foregroundThread,false);}
 }
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
 public static IntPtr Find(uint pid) {
  IntPtr found=IntPtr.Zero;
  EnumWindows((hwnd, extra)=>{uint owner;GetWindowThreadProcessId(hwnd,out owner);
   if(owner==pid){var c=new StringBuilder(256);GetClassName(hwnd,c,256);if(c.ToString() == "Chrome_WidgetWin_1"){found=hwnd;return false;}}
   return true;},IntPtr.Zero);
  return found;
 }
}
'@
# Validate every tab before launching Brave once with separate quoted URLs.
$arguments = foreach ($address in @($Url,$SecondUrl,$ThirdUrl)) {
 if (!$address) { continue }
 $link = [Uri]$address
 if (!$link.IsAbsoluteUri -or $link.Scheme -ne 'https' -or $link.UserInfo -or !$link.IsDefaultPort) { throw 'Unsupported external link.' }
 $catalogueSite = $link.Host -in @('letterboxd.com','www.letterboxd.com','themoviedb.org','www.themoviedb.org')
 $filmSearch = $false
 if ($link.Host -eq 'thepiratebay.org' -and $link.AbsolutePath -ceq '/search.php') {
  Add-Type -AssemblyName System.Web
  $query = [System.Web.HttpUtility]::ParseQueryString($link.Query)
  $filmSearch = ![string]::IsNullOrWhiteSpace($query['q'])
 } elseif (!$link.Fragment -and (
  ($link.Host -eq '1337x.to' -and !$link.Query -and $link.AbsolutePath -cmatch '^/search/([^/]+)/1/$') -or
  ($link.Host -eq 'ext.to' -and $link.AbsolutePath -ceq '/browse/' -and $link.Query -cmatch '^\?q=([^&]+)$')
 )) {
  $filmSearch = ![string]::IsNullOrWhiteSpace([Uri]::UnescapeDataString($Matches[1].Replace('+',' ')))
 }
 if (!$catalogueSite -and !$filmSearch) { throw 'Unsupported external link.' }
 '"' + $link.AbsoluteUri + '"'
}
$startInfo = New-Object System.Diagnostics.ProcessStartInfo
$startInfo.FileName = $Browser
$startInfo.Arguments = $arguments -join ' '
$startInfo.UseShellExecute = $true
$startInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Normal
if ($ValidateOnly) {
 [pscustomobject]@{Browser=$startInfo.FileName;Arguments=$startInfo.Arguments} | ConvertTo-Json -Compress
 exit 0
}
if ([LunaflixBraveWindow]::DesktopName().StartsWith('CodexSandboxDesktop')) { throw 'Reopen Lunaflix from the Windows Start menu, then try the link again.' }
$null = [System.Diagnostics.Process]::Start($startInfo)
# Brave may forward the URL to a process which was already running.
for ($attempt=0; $attempt -lt 40; $attempt++) {
 foreach ($candidate in @(Get-Process -Name brave -ErrorAction SilentlyContinue)) {
  $handle = [LunaflixBraveWindow]::Find([uint32]$candidate.Id)
  if ($handle -eq [IntPtr]::Zero) { continue }
  $command = if ([LunaflixBraveWindow]::IsIconic($handle)) {9} else {5}
  $null = [LunaflixBraveWindow]::ShowWindowAsync($handle,$command)
  [LunaflixBraveWindow]::Activate($handle)
  Start-Sleep -Milliseconds 150
  if ([LunaflixBraveWindow]::IsWindowVisible($handle) -and [LunaflixBraveWindow]::GetForegroundWindow() -eq $handle) { exit 0 }
 }
 Start-Sleep -Milliseconds 150
}
throw 'Brave opened, but Windows did not allow it to take focus. Select Brave from the taskbar.'
