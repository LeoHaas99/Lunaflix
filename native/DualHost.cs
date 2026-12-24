using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class DualHost : Form, IMessageFilter {
    const string home="http://127.0.0.1:47831/";
    [DllImport("kernel32.dll")]static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")]static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
    [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]static extern bool RegisterHotKey(IntPtr h,int id,uint modifiers,uint vk);
    [DllImport("user32.dll")]static extern bool UnregisterHotKey(IntPtr h,int id);
    [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern IntPtr GetProp(IntPtr h,string name);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
    [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]static extern bool AttachThreadInput(uint a,uint b,bool attach);
    IntPtr library;
    static bool Library(IntPtr h){return h!=IntPtr.Zero&&GetProp(h,"Lunaflix.RemoteWindow.1")!=IntPtr.Zero;}
    void LocalFocus(IntPtr target){
        uint pid;
        uint a=GetCurrentThreadId(),b=GetWindowThreadProcessId(GetForegroundWindow(),out pid);
        bool attached=b!=0&&a!=b&&AttachThreadInput(a,b,true);
        try{SetForegroundWindow(target);}finally{if(attached)AttachThreadInput(a,b,false);}
    }
    [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr window,int mode);
    [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    static readonly string[] keys={"ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Enter","Escape","Home","ArrowUp","ArrowDown","ArrowRight","ArrowLeft",""};
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static readonly StreamReader input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8);
    static readonly StreamWriter output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true};
    readonly DualScreens screens=new DualScreens();
    readonly DualAudio audio=new DualAudio();
    readonly DualSunshine sunshine=new DualSunshine();
    readonly WebView2 web=new WebView2{Dock=DockStyle.Fill,TabStop=false,Enabled=false};
    readonly Panel video=new Panel{Dock=DockStyle.Fill,Visible=false,Enabled=false,BackColor=Color.Black};
    readonly System.Windows.Forms.Timer tick=new System.Windows.Forms.Timer{Interval=160};
    readonly Stopwatch elapsed=Stopwatch.StartNew();
    readonly MoonlightRefresh refresh;
    readonly EventWaitHandle close,black;
    EventWaitHandle wake;
    Form local;
    Panel localVideo;
    DualPlayer here,there;
    long checkAt,missing;
    bool connected,ready,closing,starting;
    volatile bool canceled;

    public class Request {
        public string action{get;set;}
        public string key{get;set;}
        public string room{get;set;}
        public string ticket{get;set;}
        public string path{get;set;}
        public int start{get;set;}
    }
    static void Send(object packet){
        try{output.WriteLine(json.Serialize(packet));}catch(IOException){}
    }
    static void Failed(Exception error){Send(new {@event="failed",error=error.Message});}
    protected override bool ShowWithoutActivation{get{return true;}}
    protected override CreateParams CreateParams{
        get{var p=base.CreateParams;p.ExStyle|=0x08000080;return p;}
    }
    DualHost(){
        var id=(uint)Process.GetCurrentProcess().Id;
        close=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\Lunaflix.TV.Close."+id);
        black=new EventWaitHandle(false,EventResetMode.AutoReset,BlackScreenInput.RequestName(id));
        refresh=new MoonlightRefresh(()=>connected);
        Text="Lunaflix · Moonlight";FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual;BackColor=Color.Black;AutoScaleMode=AutoScaleMode.None;
        Controls.Add(web);Controls.Add(video);
        tick.Tick+=(s,e)=>Poll();
    }
    void Listen(){
        try{
            string line;
            var parser=new JavaScriptSerializer();
            while((line=input.ReadLine())!=null){
                var message=parser.Deserialize<Request>(line);
                BeginInvoke(new Action(()=>Receive(message)));
            }
        }catch(Exception){}
        canceled=true;
        try{BeginInvoke(new Action(()=>{if(ready)Close();}));}catch(InvalidOperationException){}
    }
    void Prepare(){
        sunshine.Find();audio.Open();screens.Open();
        Bounds=screens.Remote;
        ShowWindow(Handle,0);
        for(int i=0;i<keys.Length;i++)
            if(!RegisterHotKey(Handle,100+i,i<4?0u:0x4000u,(uint)(124+i)))
                throw new Exception("Another app uses F"+(13+i)+". Close it so Moonlight can have its own controls.");
        new Thread(Listen){IsBackground=true}.Start();
        Shown+=(s,e)=>Begin();
    }
    void Verify(){
        if(!screens.Valid()||Bounds!=screens.Remote||!screens.HdrEnabled())
            throw new Exception("The Windows display layout or HDR changed. Dual TV has stopped.");
        audio.Check();
    }
    async void Begin(){
        try{
            var r=screens.Remote;
            if(!SetWindowPos(Handle,new IntPtr(-1),r.X,r.Y,r.Width,r.Height,0x50))
                throw new Exception("Could not position the Moonlight window.");
            Verify();
            var folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Lunaflix","Dual Browser");
            var env=await CoreWebView2Environment.CreateAsync(null,folder);
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.NewWindowRequested+=(s,e)=>e.Handled=true;
            core.NavigationStarting+=(s,e)=>e.Cancel=!e.Uri.StartsWith(home,StringComparison.Ordinal);
            core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            var loaded=new TaskCompletionSource<bool>();
            core.NavigationCompleted+=(s,e)=>loaded.TrySetResult(e.IsSuccess);
            core.Navigate(home+"?launcher=moonlight&layout=tv#"+key);
            if(await Task.WhenAny(loaded.Task,Task.Delay(30000))!=loaded.Task||!loaded.Task.Result)
                throw new Exception("Could not open the separate Moonlight library.");
            if(canceled){Close();return;}
            starting=true;
            try{await Task.Run(()=>sunshine.Open(screens,audio.Remote,()=>canceled));}
            finally{starting=false;}
            if(canceled){Close();return;}
            Verify();
            ready=true;tick.Start();Send(new {@event="ready",rate=screens.Rate});
        }catch(Exception error){if(!canceled)Failed(error);Close();}
    }
    void Receive(Request request){
        if(!ready||closing)return;
        bool remote=request.room=="remote";
        if(!remote&&request.room!="local")return;
        var active=remote?there:here;
        if(request.action=="stop"){
            if(active!=null&&active.Ticket==request.ticket)Finish(remote,false,null);
            return;
        }
        if(request.action!="play")return;
        try{
            if(active!=null)throw new Exception("This TV is already playing.");
            if(remote&&(!connected||SunshineStream.Connected()!=true))throw new Exception("Reconnect Moonlight.");
            Verify();
            var player=new DualPlayer(request.room,request.ticket,Send);
            if(remote){
                there=player;video.Visible=true;video.BringToFront();web.Visible=false;
                player.Initialize(video.Handle,audio.Remote,request.start);
            }else{
                here=player;
                local=new Form{Text="Lunaflix · LG",BackColor=Color.Black,FormBorderStyle=FormBorderStyle.None,
                    StartPosition=FormStartPosition.Manual,Bounds=screens.Local,TopMost=true,KeyPreview=true};
                localVideo=new Panel{Dock=DockStyle.Fill,Enabled=false,BackColor=Color.Black};
                local.Controls.Add(localVideo);
                local.FormClosing+=(s,e)=>{if(here!=null){e.Cancel=true;BeginInvoke(new Action(()=>Finish(false,false,null)));}};
                library=GetForegroundWindow();
                local.Show();local.Activate();
                if(Library(library)&&GetForegroundWindow()==library)LocalFocus(local.Handle);
                player.Initialize(localVideo.Handle,audio.Local,request.start);
            }
            player.Load(request.path);
        }catch(Exception error){
            if(active==null&&(remote?there:here)!=null)Finish(remote,false,error.Message);
            else Send(new {@event="error",room=request.room,ticket=request.ticket,error=error.Message});
        }
    }
    void Finish(bool remote,bool ended,string problem){
        var player=remote?there:here;
        if(player==null)return;
        if(remote){there=null;refresh.Stop();}else here=null;
        try{
            if(problem!=null)Send(new {@event="error",room=player.Room,ticket=player.Ticket,error=problem});
            else player.Finish(ended);
        }finally{
            player.Dispose();
            if(remote){video.Visible=false;web.Visible=true;}
            else{
                Wake();
                if(local!=null){
                    bool returnToLibrary=local.ContainsFocus&&Library(library);
                    local.Dispose();local=null;
                    if(returnToLibrary)LocalFocus(library);
                }
            }
        }
    }
    void Wake(){
        if(wake==null)return;
        wake.Dispose();wake=null;
        if(localVideo!=null&&!localVideo.IsDisposed)localVideo.Visible=true;
    }
    void Button(bool remote,string button){
        if(!ready||closing||String.IsNullOrEmpty(button))return;
        if(remote&&!connected)return;
        var player=remote?there:here;
        if(player==null){
            if(remote)web.CoreWebView2.PostWebMessageAsString(button);
            return;
        }
        if(!remote&&wake!=null){Wake();return;}
        if(button=="Escape")Finish(remote,false,null);
        else try{player.Button(button);}catch(Exception error){Finish(remote,false,error.Message);}
    }
    protected override void WndProc(ref Message m){
        if(m.Msg==0x312){
            int i=m.WParam.ToInt32()-100;
            if(i>=0&&i<keys.Length)Button(true,keys[i]);
            return;
        }
        base.WndProc(ref m);
    }
    public bool PreFilterMessage(ref Message m){
        if(m.Msg!=0x100||here==null||local==null||!local.ContainsFocus)return false;
        var key=(Keys)m.WParam.ToInt32();
        switch(key){
            case Keys.Return:case Keys.Space:case Keys.MediaPlayPause:
                if((m.LParam.ToInt64()&0x40000000)==0)Button(false,"Enter");return true;
            case Keys.Back:case Keys.Escape:case Keys.BrowserBack:case Keys.MediaStop:Button(false,"Escape");return true;
            case Keys.Up:case Keys.PageUp:Button(false,"ArrowUp");return true;
            case Keys.Down:case Keys.PageDown:Button(false,"ArrowDown");return true;
            case Keys.Left:Button(false,"ArrowLeft");return true;
            case Keys.Right:Button(false,"ArrowRight");return true;
        }
        return false;
    }
    void UpdatePlayer(bool remote){
        var player=remote?there:here;
        if(player==null)return;
        try{
            if(player.Poll())Finish(remote,true,null);
        }catch(Exception error){Finish(remote,false,error.Message);}
    }
    void Poll(){
        try{
            long now=elapsed.ElapsedMilliseconds;
            if(now>=checkAt){
                checkAt=now+450;Verify();
                if(!sunshine.Running)throw new Exception("Sunshine exited. Returning to normal mode.");
                bool? live=SunshineStream.Connected();
                if(live!=false)missing=0;
                if(live==true&&!connected){connected=true;Send(new {@event="connection",connected});}
                if(live==false&&connected){
                    if(missing==0)missing=now;
                    if(now-missing>=3000){
                        connected=false;Send(new {@event="connection",connected});Finish(true,false,null);
                    }
                }
            }
            if(close.WaitOne(0))Finish(false,false,null);
            if(wake!=null&&wake.WaitOne(0))Wake();
            if(black.WaitOne(0)&&here!=null&&wake==null){
                here.Button("Pause");localVideo.Visible=false;
                wake=new EventWaitHandle(false,EventResetMode.AutoReset,BlackScreenInput.WakeName);
            }
            UpdatePlayer(false);UpdatePlayer(true);
            refresh.Update(now,there!=null&&there.Playing,screens.Remote.Left,screens.Remote.Top);
        }catch(Exception error){Failed(error);Close();}
    }
    static void Clean(Action action){
        try{action();}catch(Exception error){Failed(error);}
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        if(starting){
            canceled=true;e.Cancel=true;return;
        }
        canceled=true;
        closing=true;tick.Stop();
        Clean(()=>Finish(false,false,null));Clean(()=>Finish(true,false,null));
        for(int i=0;i<keys.Length;i++)UnregisterHotKey(Handle,i+100);
        base.OnFormClosing(e);
    }
    void Restore(){
        Clean(sunshine.Stop);Clean(refresh.Dispose);Clean(screens.Dispose);Clean(audio.Dispose);Clean(sunshine.Restore);
        close.Dispose();black.Dispose();tick.Dispose();
    }
    string key;
    [STAThread]static void Main(){
        try{
            var request=json.Deserialize<Request>(input.ReadLine());
            Guid token;
            if(request.action!="start"||!Guid.TryParse(request.key,out token))return;
            // Sunshine outlives this process when normal mode is restored.
            // Its handles must not keep the server's helper pipes open.
            for(int i=-10;i>=-12;i--)SetHandleInformation(GetStdHandle(i),1,0);
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            using(var host=new DualHost{key=request.key}){
                try{
                    host.Prepare();
                    Application.AddMessageFilter(host);
                    Application.Run(host);
                }finally{host.Restore();}
            }
        }catch(Exception error){Failed(error);}
    }
}
