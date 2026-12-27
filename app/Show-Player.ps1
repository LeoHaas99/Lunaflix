param([Parameter(Mandatory=$true)][string]$Player,[Parameter(Mandatory=$true)][string]$Media,[switch]$Fullscreen,[long]$StartMilliseconds=-1,[ValidateSet('desktop','tv')][string]$OriginRole,
      [switch]$Fade,[ValidatePattern('^[a-z]{2,3}(-[a-z]{2,3}-[a-z]{2,3}-[a-f0-9]{32})?$')][string]$Tracks='und',
      [ValidatePattern('^[A-Za-z0-9+/]+={0,2}$')][string]$OverlayTitle,
      [ValidatePattern('^([0-9a-fA-F]{6}-){3}(desktop|large|extra)$')][string]$OverlayStyle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class ReelroomWindow {
 public delegate bool Callback(IntPtr hwnd, IntPtr extra);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback cb, IntPtr extra);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool SetProp(IntPtr hwnd,string key,IntPtr data);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string name);
 public static int Receiver(uint pid,string name) {
  uint owner;
  var h=FindWindowEx(new IntPtr(-3),IntPtr.Zero,null,name);
  return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out owner)!=0 && owner==pid ? h.ToInt32() : 0;
 }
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
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup {public int size;public string reserved,desktop,title;public int x,y,w,h,cw,ch,fill,flags;public short show,reserved2;public IntPtr data,input,output,error;}
 [StructLayout(LayoutKind.Sequential)] struct Started {public IntPtr process,thread;public uint id,tid;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string file,StringBuilder args,IntPtr p,IntPtr t,bool inherit,uint flags,IntPtr env,string cwd,ref Startup s,out Started result);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 public static uint Start(string file,string args,bool hidden){
  var s=new Startup();s.size=Marshal.SizeOf(typeof(Startup));s.flags=1;s.show=(short)(hidden?0:1);Started result;
  // Neither long-lived GUI process may inherit the HTTP helper's stdout/stderr pipes.
  if(!CreateProcess(file,new StringBuilder("\""+file+"\" "+args),IntPtr.Zero,IntPtr.Zero,false,hidden?0x08000000u:0u,IntPtr.Zero,null,ref s,out result))throw new System.ComponentModel.Win32Exception();
  try{return result.id;}finally{CloseHandle(result.thread);CloseHandle(result.process);}
 }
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
   if(owner==pid){var c=new StringBuilder(256);GetClassName(hwnd,c,256);if((c.ToString() == "MPC-BE" || c.ToString().StartsWith("MediaPlayerClassic"))){found=hwnd;return false;}}
   return true;},IntPtr.Zero);
  return found;
 }
}
'@
# Explicit normal visibility avoids inheriting the background server's hidden startup state.
if ([ReelroomWindow]::DesktopName().StartsWith('CodexSandboxDesktop')) {
 throw 'Lunaflix is running on the development desktop. Double-click Start Lunaflix.cmd in Windows Explorer to restart it on your desktop, then press Play again.'
}
$origin=[IntPtr]::Zero
$originId=[uint32]0
$lgStream=$false
try{
 . (Join-Path $PSScriptRoot 'App-Window.ps1')
 $fg=[ReelroomAppWindow]::GetForegroundWindow()
 $ours=@([ReelroomAppWindow]::Find())
 if([ReelroomAppWindow]::IsLibraryWindow($fg)){$origin=$fg}
 elseif($OriginRole){$origin=[ReelroomAppWindow]::Marked($OriginRole)}
 if($origin -eq [IntPtr]::Zero -and $ours.Count -eq 1){$origin=$ours[0]}
 if($origin -ne [IntPtr]::Zero){$originId=[ReelroomAppWindow]::WindowOwner($origin)}
 $lgStream=$OriginRole -eq 'tv' -and [ReelroomAppWindow]::IsLgStream($origin)
}catch{$origin=[IntPtr]::Zero;$originId=0}
$arguments = '"' + $Media + '" /play'
# MPC-BE 1.9.1 applies the explicit seek only when rtStart > 0. One millisecond
# overrides another viewer's native resume position for a fresh start.
if ($StartMilliseconds -ge 0) { $arguments += ' /start ' + [Math]::Max([long]1,$StartMilliseconds) }
if ($Fullscreen) { $arguments += ' /fullscreen' }
# MPC-BE needs the notification window at launch, even when reusing an instance.
# A missing or slow overlay must never prevent native playback.
$overlay=Join-Path $PSScriptRoot 'Lunaflix-Player.exe'
$ready=$null
# The receiver can select audio and subtitles without displaying overlay controls.
if (Test-Path -LiteralPath $overlay -PathType Leaf) {
 try {
  $channel='Lunaflix.Player.'+[guid]::NewGuid().ToString('N')
  # A preview decoder is optional. Pass only the resolved executable and
  # the file being opened, never the phone server's other settings.
  $previewArgs=''
  try {
   $config=Join-Path $PSScriptRoot 'install-settings.json'
   $decoder=if(Test-Path -LiteralPath $config){(Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json).phone.ffmpeg}
   if(!$decoder -or !(Test-Path -LiteralPath $decoder -PathType Leaf)){
    $decoder=(Get-Command -Name ffmpeg.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
   }
   if($decoder -and $OverlayStyle){
    $previewArgs=' "{0}" "{1}"' -f (Get-Item -LiteralPath $decoder).FullName,$Media
   }
  }catch{}
  $playerArgs=$channel
  if ($lgStream) { $playerArgs+=' --lg-stream' }
  if ($Fade) {
   if ($Fullscreen) { $playerArgs+=" --fade=$($origin.ToInt64())" }
   else { $playerArgs+=' --fade=window' }
  }
  $playerArgs+=" --tracks=$Tracks"
  if ($OverlayTitle) { $playerArgs+=" $OverlayTitle $OverlayStyle$previewArgs" }
  $hostId=[ReelroomWindow]::Start($overlay,$playerArgs,$true)
  for ($wait=0; $wait -lt 60; $wait++) {
   $receiver=[ReelroomWindow]::Receiver($hostId,$channel)
   if ($receiver) {
    $arguments += " /slave $receiver"
    if ($Fade) { $ready=[Threading.EventWaitHandle]::OpenExisting("Local\$channel.Ready") }
    break
   }
   Start-Sleep -Milliseconds 25
  }
 } catch {}
}
# Fullscreen MPC-BE can promote its logo above even a topmost window.
# Only start minimized when the receiver has offered a playback-ready signal.
if ($ready) { $arguments+=' /minimized' }
try {
 $startedId=[ReelroomWindow]::Start($Player,$arguments,($null -ne $ready))
 if ($ready) { [void]$ready.WaitOne(10000) }
} finally { if ($ready) { $ready.Dispose() } }
$playerName = [IO.Path]::GetFileNameWithoutExtension($Player)
for ($attempt=0; $attempt -lt 50; $attempt++) {
 $candidates = @(Get-Process -Name $playerName -ErrorAction SilentlyContinue | Sort-Object @{Expression={if($_.Id -eq $startedId){0}else{1}}})
 foreach ($candidate in $candidates) {
  # Only fall back to a reused window once the forwarding process has exited.
  if($candidate.Id -ne $startedId -and $startedId -in $candidates.Id){continue}
  if($candidate.Path -ne $Player){continue}
  $handle = [ReelroomWindow]::Find([uint32]$candidate.Id)
  if ($handle -eq [IntPtr]::Zero) { continue }
  $command = if ([ReelroomWindow]::IsIconic($handle)) {9} else {5}
  $null = [ReelroomWindow]::ShowWindowAsync($handle,$command)
  if ([ReelroomWindow]::MonitorFromWindow($handle,0) -eq [IntPtr]::Zero) {
   $null = [ReelroomWindow]::SetWindowPos($handle,[IntPtr]::Zero,80,80,1100,720,0x0044)
  }
  [ReelroomWindow]::Activate($handle)
  Start-Sleep -Milliseconds 150
  if ([ReelroomWindow]::IsWindowVisible($handle) -and ![ReelroomWindow]::IsIconic($handle)) {
   # Identify this exact MPC window even with the overlay or return shortcut off.
   $null=[ReelroomWindow]::SetProp($handle,'Lunaflix.PlayerWindow.1',[IntPtr]$candidate.Id)
   # A new launch takes over the existing binding and captures the window that started this title.
   try{$old=[Threading.EventWaitHandle]::OpenExisting('Local\Lunaflix.TV.Stop.'+$candidate.Id);try{[void]$old.Set()}finally{$old.Dispose()}}catch{}
   $shortcut=$false
   try{
     $remote=Join-Path $PSScriptRoot 'Lunaflix-TV-Return.exe'
     $argsForReturn=('{0} {1} {2} {3}' -f $candidate.Id,$handle.ToInt64(),$origin.ToInt64(),$originId)
     $null=[ReelroomWindow]::Start($remote,$argsForReturn,$true);$shortcut=$true
   }catch{$shortcut=$false}
   @{visible=$true;foreground=([ReelroomWindow]::GetForegroundWindow() -eq $handle);processId=$candidate.Id;returnShortcut=$shortcut} | ConvertTo-Json -Compress
   exit 0
  }
 }
 Start-Sleep -Milliseconds 150
}
throw 'MPC-BE started but its window could not be shown. Check whether the player has a dialog open.'
