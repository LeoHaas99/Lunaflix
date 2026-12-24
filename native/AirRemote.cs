using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Only the AIR-300 system and consumer controls. No audio or keyboard capture.
internal static class AirRemote {
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string path,uint access,FileShare share,IntPtr security,FileMode mode,uint flags,IntPtr template);
    [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)]
    static extern int CM_Get_Device_Interface_List_SizeW(out uint size, ref Guid type, string device, uint flags);
    [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)]
    static extern int CM_Get_Device_Interface_ListW(ref Guid type, string device, [Out] char[] paths, uint size, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    delegate bool WindowCallback(IntPtr window,IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback,IntPtr unused);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr GetProp(IntPtr window,string key);
    static readonly Stopwatch launching=new Stopwatch();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window,StringBuilder title,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);

    static string Receiver(bool consumer){
        var hid=new Guid("4d1e55b2-f16f-11cf-88cb-001111000030");
        uint size;
        if(CM_Get_Device_Interface_List_SizeW(out size,ref hid,null,0)!=0)return null;
        var paths=new char[size];
        if(CM_Get_Device_Interface_ListW(ref hid,null,paths,size,0)!=0)return null;
        string prefix=@"\\?\hid#vid_1915&pid_1025&mi_03&"+(consumer?"col02#":"col03#");
        foreach(string path in new string(paths).Split('\0'))
            if(path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))return path;
        return null;
    }
    static uint Owner(IntPtr window){
        uint pid;
        GetWindowThreadProcessId(window,out pid);
        return pid;
    }
    static bool Library(IntPtr window){
        return window!=IntPtr.Zero&&GetProp(window,"Lunaflix.RemoteWindow.1")!=IntPtr.Zero;
    }
    static bool Player(IntPtr window){
        // The overlay can own Enter even if the TV return helper failed to start.
        if(window==IntPtr.Zero)return false;
        uint id=Owner(window);
        EventWaitHandle owner;
        if(!EventWaitHandle.TryOpenExisting(PlayerSignals.Close(id,false),out owner) &&
           !EventWaitHandle.TryOpenExisting(@"Local\Lunaflix.Player.Enter."+id,out owner))return false;
        owner.Dispose();
        return true;
    }
    static bool LibraryOpen(){
        bool found=false;
        EnumWindows(delegate(IntPtr window,IntPtr unused){
            found=Library(window);
            return !found;
        },IntPtr.Zero);
        return found;
    }
    static bool PlaybackWindow(IntPtr h,uint pid){
        var tagged=GetProp(h,"Lunaflix.PlayerWindow.1");
        if(tagged!=IntPtr.Zero)return tagged.ToInt64()==pid;
        // Players open across an update can still have the old remote
        // binding. Only their main MPC window may receive WM_CLOSE.
        var name=new StringBuilder(128);
        GetClassName(h,name,name.Capacity);
        string cls=name.ToString();
        return (cls=="MPC-BE" || cls.StartsWith("MediaPlayerClassic",StringComparison.Ordinal)) && Player(h);
    }
    internal static void CloseAfterStream(WaitHandle cancel){
        var windows=new List<IntPtr>();
        EnumWindows(delegate(IntPtr h,IntPtr unused){windows.Add(h);return true;},IntPtr.Zero);
        BlackScreenInput.Signal(BlackScreenInput.WakeName);
        CloseWindows(windows,cancel,SunshineStream.Connected);
    }
    internal static void CloseWindows(IEnumerable<IntPtr> windows,WaitHandle cancel,Func<bool?> connected){
        const uint Close=0x10;
        var players=new List<Process>();
        var libraries=new Dictionary<IntPtr,uint>();
        try{
            foreach(var h in windows){
                uint pid=Owner(h);
                if(pid==0)continue;
                if(Library(h)){libraries[h]=pid;continue;}
                if(!PlaybackWindow(h,pid))continue;
                if(cancel.WaitOne(0))return;
                // A normal MPC-BE close writes the resume point. Its overlay and
                // return helper follow the player out, even in the background.
                try{
                    var player=Process.GetProcessById((int)pid);
                    players.Add(player);
                    if(Owner(h)==pid && PlaybackWindow(h,pid))PostMessage(h,Close,IntPtr.Zero,IntPtr.Zero);
                }catch(ArgumentException){} // Already exited.
            }
            var wait=Stopwatch.StartNew();
            foreach(var player in players){
                while(wait.ElapsedMilliseconds<10000 && !player.WaitForExit(100))
                    if(cancel.WaitOne(0))return;
            }
        }finally{foreach(var player in players)player.Dispose();}
        // The server stays up to collect playback history. Never force-quit
        // a blocked player or close a new library opened during the wait.
        if(libraries.Count==0 || cancel.WaitOne(0) || (players.Count>0 && connected()==true))return;
        foreach(var pair in libraries)
            if(Owner(pair.Key)==pair.Value && Library(pair.Key))
                PostMessage(pair.Key,Close,IntPtr.Zero,IntPtr.Zero);
    }
    static void Press(bool standby){
        var foreground=GetForegroundWindow();
        // The player watcher rechecks focus and excludes dialogs.
        EventWaitHandle close;
        if(EventWaitHandle.TryOpenExisting(PlayerSignals.Close(Owner(foreground),false),out close)){
            using(close)close.Set();
            return;
        }
        foreach(var name in new[]{"mpc-be64","mpc-be"}){
            var players=Process.GetProcessesByName(name);
            bool local=false;
            foreach(var player in players){
                using(player)local|=!PlayerSignals.Streamed((uint)player.Id);
            }
            if(local)return;
        }
        if(Library(foreground)){
            var title=new StringBuilder(256);
            GetWindowText(foreground,title,title.Capacity);
            if(title.ToString().StartsWith("Lunaflix",StringComparison.Ordinal)&&GetForegroundWindow()==foreground)
                PostMessage(foreground,0x10,IntPtr.Zero,IntPtr.Zero);
        }else if(standby&&!LibraryOpen()&&!launching.IsRunning){
            var root=Path.GetDirectoryName(typeof(AirRemote).Assembly.Location);
            var start=new ProcessStartInfo(Path.Combine(root,"Lunaflix.exe")){WorkingDirectory=root,UseShellExecute=false};
            // A local remote press should use the desktop profile even if Sunshine started the listener.
            start.EnvironmentVariables.Remove("SUNSHINE_APP_NAME");
            try{
                using(Process.Start(start))launching.Restart();
            }catch(System.ComponentModel.Win32Exception){}
        }
    }
    static bool KeepListening(bool standby){
        if(standby&&!launching.IsRunning)return true;
        bool open=LibraryOpen();
        // Allow a cold server and Edge to start before accepting another launch.
        if(open||launching.ElapsedMilliseconds>=30000)launching.Reset();
        return standby||open;
    }
    internal static bool Microphone(byte[] report){
        // AIR-300 consumer control report 2, Voice Command (usage 0x00cf).
        return report.Length>=3 && report[0]==2 && report[1]==0xcf && report[2]==0;
    }
    static void ConsumerPress(byte[] report){
        if(report[0]!=2 || (report[1]==0 && report[2]==0))return;
        if(BlackScreenInput.Signal(BlackScreenInput.WakeName) || !Microphone(report))return;
        var target=GetForegroundWindow();
        if(BlackScreenInput.Signal(BlackScreenInput.RequestName(Owner(target))))return;
        if(!Library(target)){
            // Windowed playback or Lunaflix controls turned off.
            if(!Player(target))return;
            PostMessage(target,0x111,new IntPtr(888),IntPtr.Zero); // ID_PLAY_PAUSE, never toggle
        }
        var screen=new Thread(delegate(){BlackScreen.Run(target);}){IsBackground=true,Name="Lunaflix black screen"};
        screen.SetApartmentState(ApartmentState.STA);
        screen.Start();
    }
    static void Listen(bool standby,bool consumer){
        var quiet=new Stopwatch();
        while(consumer||KeepListening(standby)){
            try{
                string path=Receiver(consumer);
                if(path!=null){
                    // .NET Framework requires an overlapped device handle for async HID reads.
                    using(var device=CreateFile(path,0x80000000,FileShare.ReadWrite,IntPtr.Zero,FileMode.Open,0x40000000,IntPtr.Zero)){
                        if(device.IsInvalid)throw new IOException();
                        using(var stream=new FileStream(device,FileAccess.Read,64,true)){
                            var report=new byte[64];
                            while(consumer||KeepListening(standby)){
                                var read=stream.ReadAsync(report,0,report.Length);
                                while(!read.Wait(1000))if(!consumer&&!KeepListening(standby))return;
                                if(read.Result==0)break;
                                if(read.Result!=3)continue;
                                if(consumer){
                                    if(Microphone(report)){
                                        bool held=quiet.IsRunning&&quiet.ElapsedMilliseconds<350;
                                        quiet.Restart();
                                        if(held)continue;
                                    }
                                    ConsumerPress(report);
                                    continue;
                                }
                                // Report 3, System Power Down (usage 0x81). Ignore releases.
                                if(report[0]!=3||report[1]!=1||report[2]!=0)continue;
                                bool repeat=quiet.IsRunning&&quiet.ElapsedMilliseconds<1500;
                                quiet.Restart();
                                if(!repeat&&!BlackScreenInput.Signal(BlackScreenInput.WakeName))Press(standby);
                            }
                        }
                    }
                }
            }catch(IOException){}catch(AggregateException){}catch(UnauthorizedAccessException){}
            Thread.Sleep(3000);
        }
    }
    [STAThread] static int Main(string[] args){
        try{
            if(args.Length==1){
                if(args[0]=="--watch-lg" || args[0]=="--cancel-lg-watch"){
                    MoonlightWatch.Run(args[0]=="--watch-lg");
                    return 0;
                }
                var target=GetForegroundWindow();
                if(args[0]=="--black-screen" && Library(target))BlackScreen.Run(target);
                return 0;
            }
            string startup=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            bool standby=File.Exists(Path.Combine(startup,"Lunaflix AIR-300.lnk"));
            bool first;
            using(var mutex=new Mutex(true,@"Local\Lunaflix.AirRemote",out first)){
                if(first){
                    new Thread(delegate(){Listen(standby,true);}){IsBackground=true,Name="AIR-300 media buttons"}.Start();
                    Listen(standby,false);
                }
            }
            return 0;
        }catch(Exception){return 4;}
    }
}
