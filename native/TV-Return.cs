using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Reflection;

[assembly:AssemblyTitle("Lunaflix TV playback controls")]
[assembly:AssemblyProduct("Lunaflix")]
[assembly:AssemblyVersion("0.26.0.0")]

internal sealed class TvReturn : NativeWindow, IDisposable {
    const int Hotkey = 0x4c46, WM_HOTKEY = 0x312, WM_CLOSE = 0x10, PageDown = 0x22;
    const int WM_INPUT=0xff, WM_COMMAND=0x111, PlayPause=889;
    [StructLayout(LayoutKind.Sequential)] struct RawDevice {
        public ushort page,usage;
        public uint flags;
        public IntPtr window;
    }
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(ref RawDevice device,uint count,int size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input,uint command,[Out] byte[] data,ref uint size,int header);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint GetRawInputDeviceInfo(IntPtr device,uint command,StringBuilder name,ref uint size);
    readonly byte[] keyboard=new byte[8+2*IntPtr.Size+16];
    bool listening,okDown;
    readonly Process player;
    readonly IntPtr target, origin;
    readonly uint originPid;
    readonly System.Windows.Forms.Timer timer;
    readonly EventWaitHandle stop;
    readonly EventWaitHandle remoteClose;
    readonly Action done;
    readonly ForegroundEvent foregroundEvent;
    IntPtr foregroundHook;
    bool bound, requested, ended, lastWasPlayer;
    long requestedAt;
    readonly Stopwatch clock = Stopwatch.StartNew();

    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int length);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int length);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h,int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a,uint b,bool attach);
    delegate void ForegroundEvent(IntPtr hook,uint ev,IntPtr h,int obj,int child,uint thread,uint ms);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min,uint max,IntPtr module,ForegroundEvent cb,uint process,uint thread,uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [StructLayout(LayoutKind.Sequential)] struct GuiInfo {
        public int size; public uint flags; public IntPtr active,focus,capture,menu,move,caret; public int l,t,r,b;
    }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GuiInfo info);

    static uint Owner(IntPtr h){uint id;GetWindowThreadProcessId(h,out id);return id;}
    static string Class(IntPtr h){var s=new StringBuilder(128);GetClassName(h,s,s.Capacity);return s.ToString();}
    static bool PlayerClass(string name){return name.StartsWith("MPC-BE",StringComparison.OrdinalIgnoreCase)||name.StartsWith("MediaPlayerClassic",StringComparison.OrdinalIgnoreCase);}
    bool TargetAlive(){return !player.HasExited && IsWindow(target) && Owner(target)==(uint)player.Id && PlayerClass(Class(target));}
    bool ActivePlayer(){
        var h=GetForegroundWindow();if(h==IntPtr.Zero || Owner(h)!=(uint)player.Id || !IsWindowEnabled(target))return false;
        // A renderer can own the fullscreen window. Leave menus and dialog controls their normal keys.
        if(h!=target){
            var name=Class(h);
            if(name=="#32770"||name=="#32768")return false;
            if(!PlayerClass(name)&&GetAncestor(h,3)!=target&&name.IndexOf("fullscreen",StringComparison.OrdinalIgnoreCase)<0)return false;
        }
        var info=new GuiInfo();info.size=Marshal.SizeOf(typeof(GuiInfo));uint pid;uint thread=GetWindowThreadProcessId(h,out pid);
        return !GetGUIThreadInfo(thread,ref info)||(info.flags&0x1e)==0;
    }
    bool OriginAlive(){
        if(origin==IntPtr.Zero || !IsWindow(origin) || Owner(origin)!=originPid || Class(origin)!="Chrome_WidgetWin_1")return false;
        try{using(var p=Process.GetProcessById((int)originPid)){string n=p.ProcessName;if(n!="msedge"&&n!="chrome"&&n!="brave")return false;}}catch{return false;}
        var s=new StringBuilder(256);GetWindowText(origin,s,s.Capacity);return s.ToString().StartsWith("Lunaflix",StringComparison.Ordinal);
    }
    void Restore(){
        if(!OriginAlive())return;
        if(IsIconic(origin))ShowWindowAsync(origin,9);
        uint ignore;uint from=GetCurrentThreadId(),to=GetWindowThreadProcessId(GetForegroundWindow(),out ignore);
        bool joined=to!=0&&from!=to&&AttachThreadInput(from,to,true);
        try{BringWindowToTop(origin);SetForegroundWindow(origin);}finally{if(joined)AttachThreadInput(from,to,false);}
    }
    void Bind(bool enable){
        if(enable!=listening){
            // Observe keyboard reports only during playback. Do not consume Enter on other devices.
            var device=new RawDevice{page=1,usage=6,flags=enable?0x100u:1u,window=enable?Handle:IntPtr.Zero};
            if(RegisterRawInputDevices(ref device,1,Marshal.SizeOf(typeof(RawDevice))))listening=enable;
            okDown=false;
        }
        if(enable&&!bound)bound=RegisterHotKey(Handle,Hotkey,0x4000,PageDown);
        else if(!enable&&bound){UnregisterHotKey(Handle,Hotkey);bound=false;}
    }
    void Update(){
        if(ended)return;
        if(stop.WaitOne(0)){Finish(false);return;}
        if(!TargetAlive()){
            var h=GetForegroundWindow();
            bool shell=h==IntPtr.Zero||Class(h)=="Progman"||Class(h)=="WorkerW";
            Finish(requested||(lastWasPlayer&&shell));return;
        }
        bool active=ActivePlayer();lastWasPlayer=active;
        if(requested&&clock.ElapsedMilliseconds-requestedAt>3500)requested=false;
        if(remoteClose.WaitOne(0)&&active&&!requested)RequestClose();
        Bind(active&&!requested);
    }
    void RequestClose(){
        requestedAt=clock.ElapsedMilliseconds;
        // Normal close flushes native history and triggers watch confirmation.
        requested=PostMessage(target,WM_CLOSE,IntPtr.Zero,IntPtr.Zero);
        if(requested)Bind(false);
    }
    void Finish(bool restore){ended=true;Bind(false);if(restore)Restore();done();}
    void RemoteKey(IntPtr input){
        int header=8+2*IntPtr.Size;
        uint size=(uint)keyboard.Length;
        if(GetRawInputData(input,0x10000003,keyboard,ref size,header)!=keyboard.Length||
           BitConverter.ToInt32(keyboard,0)!=1||BitConverter.ToUInt16(keyboard,header+6)!=(ushort)Keys.Enter)return;
        var device=IntPtr.Size==8?new IntPtr(BitConverter.ToInt64(keyboard,8)):new IntPtr(BitConverter.ToInt32(keyboard,8));
        var name=new StringBuilder(512);
        uint length=(uint)name.Capacity;
        if(GetRawInputDeviceInfo(device,0x20000007,name,ref length)==uint.MaxValue||
           !name.ToString().StartsWith(@"\\?\HID#VID_1915&PID_1025&MI_02#",StringComparison.OrdinalIgnoreCase))return;
        bool down=(keyboard[header+2]&1)==0;
        bool press=down&&!okDown;
        okDown=down;
        if(!press||requested||Control.ModifierKeys!=Keys.None||!TargetAlive()||!ActivePlayer())return;
        // The fullscreen overlay owns Enter while its navigation hotkey is
        // registered. Keep the old device-specific fallback outside it.
        EventWaitHandle owner;
        if(EventWaitHandle.TryOpenExisting(@"Local\Lunaflix.Player.Enter."+player.Id,out owner)){
            owner.Dispose();return;
        }
        PostMessage(target,WM_COMMAND,new IntPtr(PlayPause),IntPtr.Zero);
    }
    protected override void WndProc(ref Message m){
        if(m.Msg==WM_INPUT&&listening)RemoteKey(m.LParam);
        if(m.Msg==WM_HOTKEY&&m.WParam.ToInt32()==Hotkey){
            if(bound&&!requested&&TargetAlive()&&ActivePlayer())RequestClose();
            return;
        }
        base.WndProc(ref m);
    }
    TvReturn(Process p,IntPtr main,IntPtr back,uint backPid,EventWaitHandle end,Action finished){
        player=p;target=main;origin=back;originPid=backPid;stop=end;done=finished;
        remoteClose=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\Lunaflix.TV.Close."+p.Id);
        CreateHandle(new CreateParams{Caption="Lunaflix TV playback controls",Parent=new IntPtr(-3)});
        foregroundEvent=delegate{Update();};
        foregroundHook=SetWinEventHook(3,3,IntPtr.Zero,foregroundEvent,0,0,0);
        timer=new System.Windows.Forms.Timer{Interval=150};timer.Tick+=delegate{Update();};timer.Start();
    }
    public void Dispose(){ended=true;timer.Stop();timer.Dispose();if(foregroundHook!=IntPtr.Zero)UnhookWinEvent(foregroundHook);Bind(false);remoteClose.Dispose();DestroyHandle();}
    [STAThread] static int Main(string[] args){
        int pid;uint backPid;long hwnd,back;
        if(args.Length!=4||!int.TryParse(args[0],out pid)||pid<=0||!long.TryParse(args[1],out hwnd)||hwnd==0||!long.TryParse(args[2],out back)||!uint.TryParse(args[3],out backPid))return 2;
        try{
            using(var p=Process.GetProcessById(pid)){
                var target=new IntPtr(hwnd);
                if(!p.ProcessName.Equals("mpc-be64",StringComparison.OrdinalIgnoreCase)&&!p.ProcessName.Equals("mpc-be",StringComparison.OrdinalIgnoreCase))return 3;
                if(Owner(target)!=(uint)pid||!PlayerClass(Class(target)))return 3;
                using(var mutex=new Mutex(false,@"Local\Lunaflix.TV.Control."+pid)){
                    bool acquired=false;try{
                        try{acquired=mutex.WaitOne(2000);}catch(AbandonedMutexException){acquired=true;}if(!acquired)return 4;
                        using(var stop=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\Lunaflix.TV.Stop."+pid))
                        using(var ctx=new ApplicationContext())
                        using(var watcher=new TvReturn(p,target,new IntPtr(back),backPid,stop,ctx.ExitThread)){
                            Application.Run(ctx);
                        }
                    }finally{if(acquired)mutex.ReleaseMutex();}
                }
            }
            return 0;
        }catch{return 5;}
    }
}
