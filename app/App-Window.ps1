Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ReelroomAppWindow {
 public delegate bool Callback(IntPtr window, IntPtr extra);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr extra);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int count);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();

 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr GetProp(IntPtr hwnd,string key);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetProp(IntPtr hwnd,string key,IntPtr data);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr hwnd,string key);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a,uint b,bool value);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,uint flags);
 [StructLayout(LayoutKind.Sequential)] struct Rect{public int l,t,r,b;}
 [StructLayout(LayoutKind.Sequential)] struct Monitor{public int size;public Rect bounds,work;public uint flags;}
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect r);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr h,ref Monitor info);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 static string Tag(string role){return role=="tv"?"Lunaflix.StreamWindow.1":"Lunaflix.DesktopWindow.1";}
 public static uint WindowOwner(IntPtr h){uint id;GetWindowThreadProcessId(h,out id);return id;}
 public static bool IsLibraryWindow(IntPtr h){
  if(h==IntPtr.Zero||!IsWindowVisible(h))return false;
  var title=new StringBuilder(512);GetWindowText(h,title,title.Capacity);
  var kind=new StringBuilder(128);GetClassName(h,kind,kind.Capacity);
  if(!title.ToString().StartsWith("Lunaflix",StringComparison.Ordinal)||kind.ToString()!="Chrome_WidgetWin_1")return false;
  try{using(var p=Process.GetProcessById((int)WindowOwner(h))){var n=p.ProcessName;return n=="msedge"||n=="brave"||n=="chrome";}}catch{return false;}
 }
 public static IntPtr Marked(string role){foreach(var h in Find())if(GetProp(h,Tag(role))!=IntPtr.Zero)return h;return IntPtr.Zero;}
 public static bool Mark(IntPtr h,string role){return Array.IndexOf(Find(),h)>=0&&SetProp(h,Tag(role),new IntPtr(1));}
 public static bool MarkRemote(IntPtr h){return IsLibraryWindow(h)&&SetProp(h,"Lunaflix.RemoteWindow.1",new IntPtr(1));}
 const string LgStream="Lunaflix.LgStream.1";
 public static bool IsLgLaunch(string role,string app,string client){
  return role=="tv" && !String.IsNullOrEmpty(app) && System.Text.RegularExpressions.Regex.IsMatch(client??"", @"\b(LG|webOS)\b",System.Text.RegularExpressions.RegexOptions.IgnoreCase);
 }
 public static void MarkLgStream(IntPtr h,string role,string app,string client){
  if(IsLgLaunch(role,app,client))
   SetProp(h,LgStream,new IntPtr(1));
  else RemoveProp(h,LgStream);
 }
 public static bool IsLgStream(IntPtr h){return h!=IntPtr.Zero&&GetProp(h,LgStream)!=IntPtr.Zero;}
 public static bool FullBounds(IntPtr h){Rect r;var m=new Monitor();m.size=Marshal.SizeOf(typeof(Monitor));
  if(!GetWindowRect(h,out r)||!GetMonitorInfo(MonitorFromWindow(h,2),ref m))return false;
  return Math.Abs(r.l-m.bounds.l)<=2 && Math.Abs(r.t-m.bounds.t)<=2 && Math.Abs(r.r-m.bounds.r)<=2 && Math.Abs(r.b-m.bounds.b)<=2;}
 public static void Activate(IntPtr h){if(IsIconic(h))ShowWindowAsync(h,9);uint ignored;uint a=GetCurrentThreadId(),b=GetWindowThreadProcessId(GetForegroundWindow(),out ignored);
  bool attached=b!=0&&a!=b&&AttachThreadInput(a,b,true);try{BringWindowToTop(h);SetForegroundWindow(h);}finally{if(attached)AttachThreadInput(a,b,false);}}
 public static void EnterFullIfNeeded(IntPtr h){if(Array.IndexOf(Find(),h)<0||FullBounds(h))return;
  // Directed only to our identified Edge window. Another program may own the foreground.
  PostMessage(h,0x100,new IntPtr(0x7a),new IntPtr(0x00570001));PostMessage(h,0x101,new IntPtr(0x7a),new IntPtr(unchecked((int)0xc0570001)));}
 public static IntPtr[] Find() {
  var windows=new List<IntPtr>();
  EnumWindows((window,extra)=>{
   if(!IsWindowVisible(window))return true;
   var title=new StringBuilder(512);GetWindowText(window,title,title.Capacity);
   if(!title.ToString().StartsWith("Lunaflix",StringComparison.Ordinal))return true;
   var kind=new StringBuilder(128);GetClassName(window,kind,kind.Capacity);
   if(kind.ToString()!="Chrome_WidgetWin_1")return true;
   uint id;GetWindowThreadProcessId(window,out id);
   try {using(var process=Process.GetProcessById((int)id))if(process.ProcessName=="msedge")windows.Add(window);}catch{}
   return true;
  },IntPtr.Zero);
  return windows.ToArray();
 }
}
'@

function Set-ReelroomMaximized([IntPtr[]]$PreviousWindows) {
    # Edge may reuse another browser process and ignore its startup window style.
    # Wait for the actual app window, then maximize that window through Windows.
    $stable = 0
    $selected = [IntPtr]::Zero
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        $windows = @([ReelroomAppWindow]::Find())
        $newWindows = @($windows | Where-Object { $PreviousWindows -notcontains $_ })
        $target = [IntPtr]::Zero
        if ($newWindows.Count) { $target = $newWindows[0] }
        elseif ($attempt -ge 10) {
            $foreground = [ReelroomAppWindow]::GetForegroundWindow()
            if ($windows -contains $foreground) { $target = $foreground }
        }
        if ($target -ne [IntPtr]::Zero) {
            if ($target -ne $selected) { $stable = 0; $selected = $target }
            if ([ReelroomAppWindow]::IsZoomed($target)) { $stable++ }
            else { $stable = 0; $null = [ReelroomAppWindow]::ShowWindowAsync($target,3) }
            if ($stable -ge 4) { return $selected }
        }
        Start-Sleep -Milliseconds 200
    }
}

function Show-LunaflixFullWindow([string]$Edge,[string]$Url,[string]$ProfileDir,[ValidateSet('desktop','tv')][string]$Role) {
    $existing=[ReelroomAppWindow]::Marked($Role)
    if($existing -ne [IntPtr]::Zero){
        [ReelroomAppWindow]::Activate($existing)
        Start-Sleep -Milliseconds 250
        [ReelroomAppWindow]::EnterFullIfNeeded($existing)
        return $existing
    }
    $before=@([ReelroomAppWindow]::Find())
    $open=New-Object System.Diagnostics.ProcessStartInfo
    $open.FileName=$Edge
    $open.Arguments='--user-data-dir="'+$ProfileDir+'" --no-first-run --no-default-browser-check --disable-background-mode --start-fullscreen --app="'+$Url+'"'
    $open.UseShellExecute=$false
    $open.WindowStyle=[Diagnostics.ProcessWindowStyle]::Normal
    $launched=[Diagnostics.Process]::Start($open)
    $browserId=$launched.Id
    $launched.Dispose()
    for($i=0;$i -lt 90;$i++){
        Start-Sleep -Milliseconds 150
        $new=@([ReelroomAppWindow]::Find()|Where-Object {$before -notcontains $_})
        foreach($handle in $new){
            $ownerId=[ReelroomAppWindow]::WindowOwner($handle)
            if($ownerId -ne $browserId){
                # A warm Edge instance can create the window. Match its own application profile.
                $cmdline=(Get-CimInstance Win32_Process -Filter ("ProcessId="+$ownerId) -ErrorAction SilentlyContinue).CommandLine
                if(!$cmdline -or $cmdline.IndexOf($ProfileDir,[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
            }
            if(![ReelroomAppWindow]::Mark($handle,$Role)){continue}
            [ReelroomAppWindow]::Activate($handle)
            # Edge applies --start-fullscreen asynchronously on startup.
            for($k=0;$k -lt 14 -and ![ReelroomAppWindow]::FullBounds($handle);$k++){Start-Sleep -Milliseconds 100}
            [ReelroomAppWindow]::EnterFullIfNeeded($handle)
            return $handle
        }
    }
}
