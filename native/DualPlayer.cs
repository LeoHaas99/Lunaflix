using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Each room owns one MPC-BE /new instance and the ordinary Lunaflix WPF
// overlay. Only the matching /slave receiver can report playback progress.
internal sealed class DualPlayer : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
    delegate bool MonitorProc(IntPtr monitor,IntPtr dc,ref Rect area,IntPtr data);
    [DllImport("user32.dll")]static extern bool EnumDisplayMonitors(IntPtr dc,IntPtr clip,MonitorProc callback,IntPtr data);
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr window,out Rect bounds);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string caption);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")]static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")]static extern int GetWindowLong(IntPtr h,int index);
    [DllImport("user32.dll")]static extern int SetWindowLong(IntPtr h,int index,int value);
    [DllImport("user32.dll")]static extern bool EnableWindow(IntPtr h,bool enabled);
    [DllImport("user32.dll")]static extern bool SetProp(IntPtr window,string key,IntPtr value);
    [DllImport("user32.dll")]static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder name,int length);
    delegate bool WindowProc(IntPtr h,IntPtr unused);
    [DllImport("user32.dll")]static extern bool EnumWindows(WindowProc callback,IntPtr data);
    IntPtr MovieWindow(){
        IntPtr result=IntPtr.Zero;
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            if(Owner(h)!=movie.Id)return true;
            var cls=new StringBuilder(96);GetClassName(h,cls,cls.Capacity);
            if(cls.ToString()!="MPC-BE"&&!cls.ToString().StartsWith("MediaPlayerClassic",StringComparison.Ordinal))return true;
            result=h;return false;
        },IntPtr.Zero);
        return result;
    }
    [DllImport("user32.dll")]static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr window,int command);
    [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]static extern bool AttachThreadInput(uint a,uint b,bool attach);

    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Action<object> send;
    readonly object sync=new object();
    readonly bool remote;
    readonly Rectangle screen;
    internal readonly string Room,Ticket;
    internal readonly bool PreferLocalRtx;
    Process movie,overlay;
    EventWaitHandle close,ready;
    IntPtr receiver,origin,window;
    double position,duration;
    int source;
    long nextSave,nextRedraw;
    long focusUntil;
    bool attached,closeRequested,paused;
    volatile bool reachedEnd;
    internal int Id{get{return movie==null?0:movie.Id;}}
    internal bool Ready{get{return attached&&!closeRequested;}}
    internal int HoldingOverlay{get;private set;}
    internal DualPlayer(string room,string ticket,Rectangle screen,Action<object> output,bool preferLocalRtx){
        Room=room;Ticket=ticket;send=output;remote=room=="remote";this.screen=screen;
        PreferLocalRtx=room=="local"&&preferLocalRtx;
    }
    static int MonitorNumber(Rectangle screen){
        int current=0,number=0;
        EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,delegate(IntPtr h,IntPtr dc,ref Rect area,IntPtr data){
            current++;
            if(area.left==screen.Left&&area.top==screen.Top&&area.right==screen.Right&&area.bottom==screen.Bottom)number=current;
            return true;
        },IntPtr.Zero);
        if(number==0)throw new Exception("The selected screen is no longer available.");
        return number;
    }
    static string Quoted(string value){
        if(String.IsNullOrWhiteSpace(value)||value.IndexOfAny(new[]{'"','\r','\n','\0'})>=0)
            throw new Exception("Invalid playback argument.");
        return "\""+value+"\"";
    }
    static uint Owner(IntPtr h){uint pid;GetWindowThreadProcessId(h,out pid);return pid;}
    static void Focus(IntPtr target,bool raise=false){
        if(!IsWindow(target))return;
        uint pid,from=GetCurrentThreadId(),to=GetWindowThreadProcessId(GetForegroundWindow(),out pid);
        bool linked=from!=to&&to!=0&&AttachThreadInput(from,to,true);
        try{
            if(raise)BringWindowToTop(target);
            SetForegroundWindow(target);
        }finally{if(linked)AttachThreadInput(from,to,false);}
    }
    internal static bool AwaitingFocus(IntPtr foreground,IntPtr launchWindow,IntPtr player,long now,long deadline){
        return now<deadline&&foreground!=player&&(foreground==IntPtr.Zero||foreground==launchWindow);
    }
    void ActivateLocal(){
        // The first MPC window can exist before its renderer is ready.
        // Hand off from the launching library once the movie is fullscreen.
        // A deliberate switch to another app must always be respected.
        if(focusUntil==0)return;
        if(!AwaitingFocus(GetForegroundWindow(),origin,window,clock.ElapsedMilliseconds,focusUntil)){
            focusUntil=0;
            return;
        }
        if(IsWindowVisible(window)&&IsWindowEnabled(window)&&!IsIconic(window)){
            Focus(window,true);
            if(GetForegroundWindow()==window)focusUntil=0;
        }
    }
    internal void Open(string player,string file,string device,string display,int start,string label,string style,string ffmpeg,string tracks,bool fade,bool episode){
        if(!Path.IsPathRooted(file)||!File.Exists(file))throw new Exception("Video unavailable.");
        int monitor=MonitorNumber(screen);
        string exe=DualMpcProfile.Prepare(player,Room,display,device,episode);
        string controls=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..","Lunaflix-Player.exe"));
        string channel="Lunaflix.Player."+Guid.NewGuid().ToString("N");
        string args=channel+" --dual-"+Room;
        if(fade)args+=" --fade="+screen.Left+","+screen.Top;
        args+=" "+Quoted("--tracks="+tracks)+" "+Quoted(label)+" "+Quoted(style);
        if(!String.IsNullOrEmpty(ffmpeg)&&File.Exists(ffmpeg))args+=" "+Quoted(ffmpeg)+" "+Quoted(file);
        overlay=new Process{StartInfo=new ProcessStartInfo(controls,args){
            WorkingDirectory=Path.GetDirectoryName(controls),UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true}};
        overlay.OutputDataReceived+=(s,e)=>Sample(e.Data);
        overlay.Start();overlay.BeginOutputReadLine();
        for(int i=0;i<120&&!overlay.HasExited;i++){
            receiver=FindWindowEx(new IntPtr(-3),IntPtr.Zero,null,channel);
            if(receiver!=IntPtr.Zero&&Owner(receiver)==overlay.Id)break;
            Thread.Sleep(25);
        }
        if(receiver==IntPtr.Zero||Owner(receiver)!=overlay.Id)throw new Exception("Lunaflix controls could not start.");
        if(fade)EventWaitHandle.TryOpenExisting(PlayerSignals.Ready(channel),out ready);
        origin=GetForegroundWindow();
        args=Quoted(file)+(remote?" /nofocus":"")+" /new /play"+(episode?"":" /close")+" /monitor "+monitor+" /fullscreen /start "+
            Math.Max(1L,(long)start*1000)+" /slave "+receiver.ToInt64();
        if(ready!=null)args+=" /minimized";
        movie=Process.Start(new ProcessStartInfo(exe,args){
            WorkingDirectory=Path.GetDirectoryName(exe),UseShellExecute=remote,
            WindowStyle=remote?ProcessWindowStyle.Hidden:ProcessWindowStyle.Normal});
        close=new EventWaitHandle(false,EventResetMode.AutoReset,PlayerSignals.Close((uint)movie.Id,remote));
    }
    void Sample(string line){
        if(line==null)return;
        if(line=="ended"){reachedEnd=true;return;}
        string[] values=line.Split('|');
        int pid;double seconds,total;
        if(values.Length!=4||!Int32.TryParse(values[0],out pid)||
           !double.TryParse(values[1],NumberStyles.AllowDecimalPoint,CultureInfo.InvariantCulture,out seconds)||
           !double.TryParse(values[2],NumberStyles.Integer,CultureInfo.InvariantCulture,out total)||total<=0||seconds<0)return;
        lock(sync){source=pid;position=seconds;duration=total;paused=values[3]=="1";}
    }
    internal void Button(string key){
        if(!remote||!attached||receiver==IntPtr.Zero||Owner(receiver)!=overlay.Id)return;
        int vk=key=="Enter"?13:key=="Escape"?27:key=="ArrowLeft"?37:key=="ArrowUp"?38:
               key=="ArrowRight"?39:key=="ArrowDown"?40:0;
        if(vk!=0)PostMessage(receiver,0x8421,new IntPtr(vk),IntPtr.Zero);
    }
    internal void YieldRtx(){
        if(remote&&Ready&&receiver!=IntPtr.Zero&&Owner(receiver)==overlay.Id)
            PostMessage(receiver,0x8422,new IntPtr(movie.Id),IntPtr.Zero);
    }
    // NVIDIA can move RTX to the other video when frames stop arriving.
    internal bool ScheduleRedraw(long now,bool framePaused){
        if(!PreferLocalRtx||!framePaused||now<nextRedraw)return false;
        nextRedraw=now+250;
        return true;
    }
    // MPC-BE's minimal view command calls RepaintVideo on the paused frame.
    // It keeps the local private profile's native bars hidden, without
    // seeking, changing focus or issuing playback commands to either TV.
    internal void RefreshPausedFrame(){
        const int ViewMinimal=827;
        if(!Ready)return;
        lock(sync){if(source!=movie.Id||!ScheduleRedraw(clock.ElapsedMilliseconds,paused))return;}
        if(IsIconic(window)||!IsWindowEnabled(window)||!Matches())return;
        PostMessage(window,0x111,new IntPtr(ViewMinimal),IntPtr.Zero);
    }
    void Report(string kind,bool ended){
        lock(sync){
            send(new {@event=kind,room=Room,ticket=Ticket,position=ended?duration:position,duration,ended});
        }
    }
    bool Matches(){
        Rect bounds;
        return Owner(window)==movie.Id&&GetWindowRect(window,out bounds)&&bounds.left==screen.Left&&
            bounds.top==screen.Top&&bounds.right==screen.Right&&bounds.bottom==screen.Bottom;
    }
    internal bool Poll(out bool ended){
        ended=false;
        if(reachedEnd){ended=true;return true;}
        if(movie.HasExited||close.WaitOne(0)){
            if(!attached)throw new Exception("MPC-BE closed before the movie started.");
            lock(sync)ended=movie.HasExited&&duration>0&&position>=duration-3;
            return true;
        }
        if(overlay.HasExited){
            // MPC disconnects its /slave receiver while closing, before
            // Windows signals the end of the process.
            if(!attached||!movie.WaitForExit(800))throw new Exception("Lunaflix controls closed. Reopen the movie.");
            lock(sync)ended=duration>0&&position>=duration-3;
            return true;
        }
        if(ready!=null){
            if(!ready.WaitOne(0)&&clock.ElapsedMilliseconds<10000){
                // Even minimized, the remote player may briefly take input
                // from the local screen before its first frame.
                if(remote&&Owner(GetForegroundWindow())==movie.Id)Focus(origin);
                return false;
            }
            ready.Dispose();ready=null;
        }
        if(window==IntPtr.Zero){
            IntPtr h=MovieWindow();
            if(h!=IntPtr.Zero&&Owner(h)==movie.Id){
                window=h;
                if(remote){
                    bool restore=Owner(GetForegroundWindow())==movie.Id;
                    SetWindowLong(window,-20,(GetWindowLong(window,-20)&~0x40000)|0x08000080);
                    if(!IsWindowVisible(window)||IsIconic(window))ShowWindow(window,4);
                    EnableWindow(window,false);
                    if(restore)Focus(origin);
                }else{
                    SetProp(window,"Lunaflix.PlayerWindow.1",new IntPtr(movie.Id));
                    if(IsIconic(window))ShowWindow(window,9);
                    else if(!IsWindowVisible(window))ShowWindow(window,5);
                }
            }
        }
        if(remote&&window!=IntPtr.Zero&&Owner(window)==movie.Id){
            if((GetWindowLong(window,-16)&0x08000000)==0)EnableWindow(window,false);
            if(Owner(GetForegroundWindow())==movie.Id)Focus(origin);
        }
        if(!attached){
            if(clock.ElapsedMilliseconds>24000)throw new Exception("MPC-BE did not open fullscreen on the selected TV.");
            lock(sync){
                if(source==0||window==IntPtr.Zero)return false;
                if(source!=movie.Id)throw new Exception("The player connected to a different instance.");
            }
            if(!Matches())return false;
            attached=true;
            if(!remote)focusUntil=clock.ElapsedMilliseconds+1800;
        }
        if(!IsIconic(window)&&!Matches())throw new Exception("MPC-BE left its assigned TV.");
        if(!remote)ActivateLocal();
        if(clock.ElapsedMilliseconds>=nextSave){Report("progress",false);nextSave=clock.ElapsedMilliseconds+3000;}
        return false;
    }
    internal void Finish(bool ended){Report("closed",ended);}
    internal void RequestClose(){
        if(closeRequested||movie==null||movie.HasExited)return;
        var target=window==IntPtr.Zero?MovieWindow():window;
        if(target!=IntPtr.Zero&&Owner(target)==movie.Id)closeRequested=PostMessage(target,0x10,IntPtr.Zero,IntPtr.Zero);
    }
    public void Dispose(){
        bool restore=!remote&&movie!=null&&Owner(GetForegroundWindow())==movie.Id;
        if(ready!=null)ready.Dispose();
        if(close!=null)close.Dispose();
        if(movie!=null){
            if(!movie.HasExited){
                RequestClose();
                if(!movie.WaitForExit(3000)&&!movie.HasExited)movie.Kill();
            }
            movie.Dispose();
        }
        if(overlay!=null){
            // An advancing player releases its own black window through the
            // episode pipe. The room must be free to start the next video now.
            if(!overlay.HasExited&&PlayerSignals.HoldingCover(overlay.Id))HoldingOverlay=overlay.Id;
            else if(!overlay.WaitForExit(900)&&!overlay.HasExited)overlay.Kill();
            overlay.Dispose();
        }
        if(restore)Focus(origin);
    }
}
