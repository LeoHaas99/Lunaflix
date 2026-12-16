using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Read only the AIR-300 system-control collection. Windows still applies
// its own power policy independently of this listener.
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
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);

    static string Receiver(){
        var hid=new Guid("4d1e55b2-f16f-11cf-88cb-001111000030");
        uint size;
        if(CM_Get_Device_Interface_List_SizeW(out size,ref hid,null,0)!=0)return null;
        var paths=new char[size];
        if(CM_Get_Device_Interface_ListW(ref hid,null,paths,size,0)!=0)return null;
        foreach(string path in new string(paths).Split('\0'))
            if(path.StartsWith(@"\\?\hid#vid_1915&pid_1025&mi_03&col03#",StringComparison.OrdinalIgnoreCase))return path;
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
    static bool LibraryOpen(){
        bool found=false;
        EnumWindows(delegate(IntPtr window,IntPtr unused){
            found=Library(window);
            return !found;
        },IntPtr.Zero);
        return found;
    }
    static void Press(bool standby){
        var foreground=GetForegroundWindow();
        // The player watcher rechecks focus and excludes dialogs.
        EventWaitHandle close;
        if(EventWaitHandle.TryOpenExisting(@"Local\Lunaflix.TV.Close."+Owner(foreground),out close)){
            using(close)close.Set();
            return;
        }
        foreach(var name in new[]{"mpc-be64","mpc-be"}){
            var players=Process.GetProcessesByName(name);
            foreach(var player in players)player.Dispose();
            if(players.Length!=0)return;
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
    static void Listen(bool standby){
        var quiet=new Stopwatch();
        while(KeepListening(standby)){
            try{
                string path=Receiver();
                if(path!=null){
                    // .NET Framework requires an overlapped device handle for async HID reads.
                    using(var device=CreateFile(path,0x80000000,FileShare.ReadWrite,IntPtr.Zero,FileMode.Open,0x40000000,IntPtr.Zero)){
                        if(device.IsInvalid)throw new IOException();
                        using(var stream=new FileStream(device,FileAccess.Read,64,true)){
                            var report=new byte[64];
                            while(KeepListening(standby)){
                                var read=stream.ReadAsync(report,0,report.Length);
                                while(!read.Wait(1000))if(!KeepListening(standby))return;
                                if(read.Result==0)break;
                                // Report 3, System Power Down (usage 0x81). Ignore releases.
                                if(read.Result!=3||report[0]!=3||report[1]!=1||report[2]!=0)continue;
                                bool repeat=quiet.IsRunning&&quiet.ElapsedMilliseconds<1500;
                                quiet.Restart();
                                if(!repeat)Press(standby);
                            }
                        }
                    }
                }
            }catch(IOException){}catch(AggregateException){}catch(UnauthorizedAccessException){}
            Thread.Sleep(3000);
        }
    }
    static int Main(){
        try{
            string startup=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            bool standby=File.Exists(Path.Combine(startup,"Lunaflix AIR-300.lnk"));
            bool first;
            using(var mutex=new Mutex(true,@"Local\Lunaflix.AirRemote",out first)){
                if(first)Listen(standby);
            }
            return 0;
        }catch(Exception){return 4;}
    }
}
