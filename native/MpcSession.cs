using System;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Interop;

// Local MPC-BE /slave protocol (mpcapi.h). The renderer, filters, playback
// engine, input focus and history all stay in the normal MPC-BE process.
internal sealed class MpcSession : IDisposable {
    internal const int Play=887, Pause=888, PlayPause=889, Options=815, PlayerMenu=949, SubtitleMenu=1001, AudioMenu=1000;
    const int CopyData=0x4a, Command=0x111;
    const uint Connect=0x50000000, LoadState=0x50000001, PlayMode=0x50000002,
        NowPlaying=0x50000003, Subtitles=0x50000004, Audio=0x50000005,
        Position=0x50000007, Seeked=0x50000008, Disconnect=0x5000000b;
    const uint SetPosition=0xa0002000, SetAudio=0xa0002004, SetSubtitle=0xa0002005,
        GetSubtitles=0xa0003000, GetAudio=0xa0003001, GetPosition=0xa0003004;
    [StructLayout(LayoutKind.Sequential)] struct Packet {
        public UIntPtr command;
        public int size;
        public IntPtr text;
    }
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int length);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string caption);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,int msg,IntPtr w,ref Packet data,int flags,int timeout,out IntPtr result);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);

    internal sealed class Tracks {
        public string[] Names=new string[0];
        public int Selected=-1;
        public static Tracks Parse(string value) {
            var tracks=new Tracks();
            var parts=Fields(value);
            if(value=="" || value=="-1" || value=="-2")return tracks;
            int index;
            if(int.TryParse(parts[parts.Length-1],out index))Array.Resize(ref parts,parts.Length-1);
            else index=-1; // 1.9.1 can omit the index after switching subtitles off.
            tracks.Selected=index;
            tracks.Names=parts;
            return tracks;
        }
    }
    internal static string[] Fields(string value) {
        // A literal vertical bar is escaped in both track names and file titles.
        var parts=value.Replace("\\|","\0").Split('|');
        for(int i=0;i<parts.Length;i++)parts[i]=parts[i].Replace('\0','|');
        return parts;
    }

    readonly HwndSource receiver;
    uint pid;
    Process process;
    bool disconnected,positionReceived;
    public IntPtr Target { get; private set; }
    public Action<int> Direction {get;set;}
    public Action YieldRequested {get;set;}
    string playMode;
    long resumeAt;
    internal bool Yielding {get{return resumeAt!=0;}}
    public uint ProcessId {get{return pid;}}
    public bool Loaded { get; private set; }
    public bool Paused { get; private set; }
    internal bool FramePaused {get{return Loaded&&playMode=="1";}}
    public double Seconds { get; private set; }
    public int Duration { get; private set; }
    public string FileLabel { get; private set; }
    public Tracks Sound=new Tracks(),Captions=new Tracks();

    public MpcSession(string channel) {
        receiver=new HwndSource(new HwndSourceParameters(channel) {
            ParentWindow=new IntPtr(-3),WindowStyle=0,Width=0,Height=0, HwndSourceHook=Receive
        });
    }
    public void Dispose() {
        receiver.Dispose();
        if(process!=null)process.Dispose();
    }
    public bool Alive {
        get {
            uint owner;
            return !disconnected && process!=null && !process.HasExited &&
                GetWindowThreadProcessId(Target,out owner)!=0 && owner==pid;
        }
    }
    bool Attach(IntPtr window) {
        var cls=new StringBuilder(64);
        GetClassName(window,cls,cls.Capacity);
        if(cls.ToString()!="MPC-BE" && !cls.ToString().StartsWith("MediaPlayerClassic",StringComparison.Ordinal))return false;
        GetWindowThreadProcessId(window,out pid);
        try {
            var p=Process.GetProcessById((int)pid);
            if(!p.ProcessName.Equals("mpc-be64",StringComparison.OrdinalIgnoreCase) &&
               !p.ProcessName.Equals("mpc-be",StringComparison.OrdinalIgnoreCase)){p.Dispose();return false;}
            process=p;
            Target=window;
            return true;
        } catch(ArgumentException){return false;}
    }
    IntPtr Receive(IntPtr h,int message,IntPtr sender,IntPtr data,ref bool handled) {
        if(message==0x8422&&YieldRequested!=null&&pid!=0&&sender.ToInt64()==pid){
            handled=true;
            receiver.Dispatcher.BeginInvoke(YieldRequested);
            return IntPtr.Zero;
        }
        if(message==0x8421&&Direction!=null){
            handled=true;
            int key=sender.ToInt32();
            receiver.Dispatcher.BeginInvoke(new Action(()=>{if(Direction!=null)Direction(key);}));
            return IntPtr.Zero;
        }
        if(message!=CopyData || sender==IntPtr.Zero || data==IntPtr.Zero)return IntPtr.Zero;
        var packet=(Packet)Marshal.PtrToStructure(data,typeof(Packet));
        if(packet.size<2 || packet.size>1048576 || packet.size%2!=0 || packet.text==IntPtr.Zero)return IntPtr.Zero;
        var command=packet.command.ToUInt64();
        if(Target==IntPtr.Zero && command==Connect)Attach(sender);
        if(sender!=Target)return IntPtr.Zero;
        Apply(command,Marshal.PtrToStringUni(packet.text,packet.size/2-1));
        handled=true;
        return new IntPtr(1);
    }
    internal void Apply(ulong command,string value) {
        switch(command) {
            case Disconnect: disconnected=true;CancelYield();break;
            case LoadState:
                if(value!="2"){
                    playMode=null;CancelYield();
                    Loaded=false; Duration=0; Seconds=0;
                    Sound=new Tracks(); Captions=new Tracks();
                }
                break;
            case PlayMode:
                playMode=value;
                Paused=value!="0";
                if(value!="1")CancelYield();
                break;
            case NowPlaying:
                var parts=Fields(value);
                int duration;
                if(parts.Length==5 && int.TryParse(parts[4],out duration) && duration>=0) {
                    FileLabel=parts[3];
                    Duration=duration;
                    Loaded=true;
                }
                break;
            case Audio: Sound=Tracks.Parse(value);break;
            case Subtitles: Captions=Tracks.Parse(value);break;
            case Position:
            case Seeked:
                double position;
                if(double.TryParse(value.Replace(',','.'),NumberStyles.AllowDecimalPoint,CultureInfo.InvariantCulture,out position)) {
                    Seconds=position;
                    positionReceived=true;
                }
                break;
        }
    }
    // Replies arrive synchronously via WM_COPYDATA. Allow reentrancy and
    // limit the wait if MPC is busy switching filters or changing displays.
    void Send(uint command,string value="") {
        if(!Alive)return;
        var data=new Packet {command=new UIntPtr(command),size=(value.Length+1)*2,text=Marshal.StringToHGlobalUni(value)};
        IntPtr result;
        try { SendMessageTimeout(Target,CopyData,receiver.Handle,ref data,2,350,out result); }
        finally { Marshal.FreeHGlobal(data.text); }
    }
    public void Post(int id) {
        if(id==PlayPause||id==Pause||id==Play)CancelYield();
        if(Alive)PostMessage(Target,Command,new IntPtr(id),IntPtr.Zero);
    }
    // A short break in frame delivery lets NVIDIA choose the other video.
    // Only resume our own pause, never an existing pause, stop or new file.
    internal void YieldRtx(long now){
        if(!Loaded||playMode!="0"||Yielding)return;
        Post(Pause);
        resumeAt=now+2000;
    }
    internal void CancelYield(){resumeAt=0;}
    internal bool ResumeDue(long now){
        if(!Yielding||now<resumeAt)return false;
        CancelYield();
        return FramePaused;
    }
    public void Back() {
        if(!Alive)return;
        EventWaitHandle close;
        if(EventWaitHandle.TryOpenExisting(PlayerSignals.Close(pid,Direction!=null),out close)) {
            using(close)close.Set();
        } else PostMessage(Target,0x10,IntPtr.Zero,IntPtr.Zero);
    }
    public bool ReadPosition() {
        positionReceived=false;
        Send(GetPosition);
        return positionReceived;
    }
    public void Seek(double seconds) {
        if(Duration>0)Send(SetPosition,Math.Max(0,Math.Min(Duration,seconds)).ToString("0.###",CultureInfo.InvariantCulture));
    }
    public void RefreshTracks() {
        Send(GetAudio);
        Send(GetSubtitles);
    }
    public void SelectTrack(bool audio,int index) {
        Send(audio?SetAudio:SetSubtitle,index.ToString(CultureInfo.InvariantCulture));
    }

    // A fast pointer can reach the very bottom before the overlay appears.
    // Tell MPC's fullscreen auto-hide handler the pointer left the toolbar,
    // without moving the actual cursor or changing the user's toolbar settings.
    public bool IsToolbar(IntPtr h) {
        return h!=IntPtr.Zero && h==FindWindowEx(Target,IntPtr.Zero,"ToolbarWindow32",null);
    }
    public void DismissToolbar(int width,int height) {
        var toolbar=FindWindowEx(Target,IntPtr.Zero,"ToolbarWindow32",null);
        if(toolbar!=IntPtr.Zero && IsWindowVisible(toolbar) && Alive)
            PostMessage(Target,0x200,IntPtr.Zero,new IntPtr(((height/2)<<16)|(width/2)));
    }

}
