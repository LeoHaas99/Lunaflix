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

internal sealed class DualHost : Form {
    const string home="http://127.0.0.1:47831/";
    [DllImport("kernel32.dll")]static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")]static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
    [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]static extern bool RegisterHotKey(IntPtr h,int id,uint modifiers,uint vk);
    [DllImport("user32.dll")]static extern bool UnregisterHotKey(IntPtr h,int id);
    [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr window,int mode);
    [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    static readonly string[] keys={"ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Enter","Escape","Home","ArrowUp","ArrowDown","ArrowRight","ArrowLeft",""};
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static readonly StreamReader input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8);
    static readonly StreamWriter output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true};
    readonly DualSession windows=new DualSession();
    readonly DualScreens screens;
    readonly DualPointer pointer;
    readonly DualHdr hdr;
    readonly DualDisplayWatch display=new DualDisplayWatch();
    readonly DualAudio audio=new DualAudio();
    readonly DualSunshine sunshine=new DualSunshine();
    readonly WebView2 web=new WebView2{Dock=DockStyle.Fill,TabStop=false,Enabled=false};
    readonly System.Windows.Forms.Timer tick=new System.Windows.Forms.Timer{Interval=160};
    readonly Stopwatch elapsed=Stopwatch.StartNew();
    DualPlayer here,there,yieldFrom;
    int holdingOverlay;
    long checkAt,missing=-1,profileCheckAt;
    bool connected,reloadOnConnect,ready,closing,starting,restored,localOnly,calibrating;
    Task opening;
    volatile bool canceled;

    public class Request {
        public string action{get;set;}
        public bool atSignIn{get;set;}
        public bool preferLocalRtx{get;set;}
        public bool calibrating{get;set;}
        public bool fade{get;set;}
        public bool episode{get;set;}
        public string key{get;set;}
        public string room{get;set;}
        public string ticket{get;set;}
        public string path{get;set;}
        public int start{get;set;}
        public string player{get;set;}
        public string label{get;set;}
        public string style{get;set;}
        public string ffmpeg{get;set;}
        public string tracks{get;set;}
    }
    static void Send(object packet){
        try{output.WriteLine(json.Serialize(packet));}catch(IOException){}
    }
    static void Failed(Exception error){Send(new {@event="failed",error=error.Message});}
    protected override bool ShowWithoutActivation{get{return true;}}
    protected override CreateParams CreateParams{
        get{var p=base.CreateParams;p.ExStyle|=0x08000080;return p;}
    }
    internal DualHost(DualScreens screens,DualPointer pointer,DualHdr hdr=null){
        this.screens=screens;this.pointer=pointer;
        this.hdr=hdr??new DualHdr(screens);
        Text="Lunaflix · Moonlight";FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual;BackColor=Color.Black;AutoScaleMode=AutoScaleMode.None;
        Controls.Add(web);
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
    void Prepare(bool atSignIn){
        DualSession.CloseEarly();
        new Thread(Listen){IsBackground=true}.Start();
        if(atSignIn){
            DualSession.WaitForDesktop(delegate{
                DualSunshine.CheckStartup();
                screens.CheckLocal();
                using(var probe=new DualAudio())probe.Find();
            },()=>canceled,Thread.Sleep);
        }
        if(canceled)throw new OperationCanceledException();
        sunshine.Find();screens.CheckLocal();audio.Open();screens.Open();
        pointer.Update(screens.Local,screens.Remote);
        // Set the display's HDR metadata before Sunshine starts capturing.
        hdr.Restore();
        Bounds=screens.Remote;
        ShowWindow(Handle,0);
        for(int i=0;i<keys.Length;i++)
            if(!RegisterHotKey(Handle,100+i,i<4?0u:0x4000u,(uint)(124+i)))
                throw new Exception("Another app uses F"+(13+i)+". Close it so Moonlight can have its own controls.");
        Shown+=(s,e)=>Begin();
    }
    internal static void PlaceLibrary(Form library,Rectangle r){
        // Windows can move the library when a third monitor wakes. Only
        // reposition our own window, keeping focus and the movie's z-order.
        if(library.WindowState==FormWindowState.Minimized)ShowWindow(library.Handle,4);
        if(library.Bounds!=r&&(!SetWindowPos(library.Handle,IntPtr.Zero,r.X,r.Y,r.Width,r.Height,0x14)||library.Bounds!=r))
            throw new InvalidOperationException("Could not return the Moonlight library to its display.");
    }
    void VerifyDisplays(){
        try{
            string problem=screens.DisplayProblem(there==null);
            if(problem!=null)throw new InvalidOperationException(problem);
            if(!calibrating)PositionLibrary();
        }catch{pointer.Suspend();throw;}
    }
    void PositionLibrary(){
        PlaceLibrary(this,screens.Remote);
        pointer.Update(screens.Local,screens.Remote);
    }
    void Verify(){
        if(localOnly||display.Retrying)throw new Exception("Wait for the Dual TV displays to reconnect.");
        VerifyDisplays();
        audio.Check();
    }
    void CheckDisplays(long now,bool? live){
        if(localOnly){
            if(!screens.SameLG())throw new Exception("The connected LG is no longer the main 4K display.");
            return;
        }
        try{
            VerifyDisplays();
            if(display.Retrying){display.Reset();if(!calibrating)ShowWindow(Handle,4);}
        }catch(InvalidOperationException error){
            ShowWindow(Handle,0);
            var result=display.Failed(now,screens.SameLG(),there==null&&!connected&&live==false,here!=null&&here.Ready);
            if(result==DualDisplayWatch.Result.Retry)return;
            if(result==DualDisplayWatch.Result.Stop)throw;

            StopRemote(error);
        }
    }
    // The LG is still on its verified output. A failed remote display or
    // browser must leave the local movie running and saving its position.
    void StopRemote(Exception error){
        localOnly=true;
        pointer.Suspend();
        sunshine.Stop();
        connected=false;Send(new {@event="connection",connected});
        Failed(error);
        Finish(true,false,null);
    }
    internal static async Task ConfigureLibrary(CoreWebView2 core){
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreDefaultContextMenusEnabled=false;
        core.Settings.AreBrowserAcceleratorKeysEnabled=false;
        core.Settings.IsZoomControlEnabled=false;
        core.Settings.IsStatusBarEnabled=false;
        // This window must never take Windows focus from the local LG. In
        // an inactive WebView, focus() moves activeElement but paints no
        // :focus / :focus-within styles. Emulate focus inside this page only.
        await core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled","{\"enabled\":true}");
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
            await ConfigureLibrary(core);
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
            try{
                opening=Task.Run(()=>sunshine.Open(screens,audio.Remote,()=>canceled));
                await opening;
            }
            finally{starting=false;}
            if(canceled){Close();return;}
            Verify();
            ready=true;tick.Start();Send(new {@event="ready",rate=screens.Rate,hdrProfile=hdr.Status});
        }catch(Exception error){if(!canceled)Failed(error);Close();}
    }
    void Receive(Request request){
        if(!ready||closing)return;
        if(request.action=="calibration"){
            string problem=null;
            try{
                Verify();
                Calibration(request.calibrating);
            }catch(Exception error){problem=error.Message;}
            Send(new {@event="calibration",request.ticket,calibrating,error=problem});
            return;
        }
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
            if(remote&&calibrating)throw new Exception("Finish HDR calibration on the connected LG first.");
            if(remote&&(!connected||SunshineStream.Connected()!=true))throw new Exception("Reconnect Moonlight.");
            Verify();
            var player=new DualPlayer(request.room,request.ticket,remote?screens.Remote:screens.Local,Send,request.preferLocalRtx);
            if(remote){
                there=player;
                // A paused local movie may have been alone for a while.
                // Present its frame before the second renderer starts.
                if(here!=null)here.RefreshPausedFrame();
                // Keep the library underneath MPC-BE, on the same monitor.
                SetWindowPos(Handle,new IntPtr(-2),0,0,0,0,0x13);
            }else{
                here=player;
                yieldFrom=player.PreferLocalRtx?there:null;
            }
            player.Open(request.player,request.path,remote?audio.Remote:audio.Local,
                remote?screens.Virtual:screens.Primary,request.start,request.label,request.style,request.ffmpeg,request.tracks,request.fade,request.episode);
        }catch(Exception error){
            if(active==null&&(remote?there:here)!=null)Finish(remote,false,error.Message);
            else Send(new {@event="error",room=request.room,ticket=request.ticket,error=error.Message});
        }
    }
    void Finish(bool remote,bool ended,string problem){
        var player=remote?there:here;
        if(player==null)return;
        yieldFrom=null;
        if(remote)there=null;else here=null;
        try{
            if(problem!=null)Send(new {@event="error",room=player.Room,ticket=player.Ticket,error=problem});
            else player.Finish(ended);
        }finally{
            player.Dispose();
            if(remote&&!closing&&!localOnly){
                holdingOverlay=player.HoldingOverlay;
                if(holdingOverlay==0)ShowLibrary();
            }
        }
    }
    void Button(string button){
        if(!ready||closing||!connected||calibrating||String.IsNullOrEmpty(button))return;
        if(there==null)web.CoreWebView2.PostWebMessageAsString(button);
        else there.Button(button);
    }
    protected override void WndProc(ref Message m){
        IntPtr result;
        if(windows.Handle(m.Msg,m.WParam,EndSession,out result)){m.Result=result;return;}
        if(m.Msg==0x7e){ // WM_DISPLAYCHANGE: old coordinates may now be a physical monitor.
            pointer.Suspend();
            checkAt=0;
        }
        if(m.Msg==0x312){
            int i=m.WParam.ToInt32()-100;
            if(i>=0&&i<keys.Length)Button(keys[i]);
            return;
        }
        base.WndProc(ref m);
    }
    void UpdatePlayer(bool remote){
        var player=remote?there:here;
        if(player==null)return;
        try{
            bool ended;
            if(player.Poll(out ended))Finish(remote,ended,null);
            else if(!remote&&player.Ready){
                if(connected&&there!=null)player.RefreshPausedFrame();
                if(yieldFrom==null)return;
                // Never pause the other room for a failed local launch, or
                // send a delayed request to a different movie.
                var first=yieldFrom;yieldFrom=null;
                if(first==there&&connected)first.YieldRtx();
            }
        }catch(Exception error){Finish(remote,false,error.Message);}
    }
    void CaptureProfile(){
        string previous=hdr.Status;
        hdr.Capture();
        if(hdr.Status!=previous)Send(new {@event="hdr",hdrProfile=hdr.Status});
    }
    // The form owns the display and Sunshine. Hide only the library so
    // Windows apps on this screen can take normal PC focus during setup.
    internal void Calibration(bool enabled){
        if(enabled==calibrating)return;
        if(enabled){
            if(there!=null||holdingOverlay!=0)throw new Exception("Close the Moonlight video before calibration.");
            hdr.BeginCalibration();
            calibrating=true;
            ShowWindow(Handle,0);
            pointer.Suspend();
            profileCheckAt=0;
        }else{
            CaptureProfile();
            PositionLibrary();
            calibrating=false;
            ShowLibrary();
        }
    }
    void ShowLibrary(){
        if(calibrating)return;
        // HWND_TOPMOST, SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE.
        SetWindowPos(Handle,new IntPtr(-1),0,0,0,0,0x53);
    }
    internal void UpdateConnection(long now,bool? live){
        if(live!=false)missing=-1;
        if(live==true&&!connected){
            // Continue Streaming reuses Sunshine's session without launching
            // the app again. Repaint the verified display and rebuild the page
            // (including its remote controls) with the same room key and viewer.
            ShowLibrary();
            if(reloadOnConnect){
                reloadOnConnect=false;
                try{web.CoreWebView2.Reload();}
                catch(Exception){
                    StopRemote(new Exception("Could not reopen the Moonlight library. Restart Dual TV."));
                    return;
                }
            }
            connected=true;
            Send(new {@event="connection",connected});
            return;
        }
        if(live!=false||!connected)return;
        if(missing<0)missing=now;
        if(now-missing<3000)return;
        connected=false;reloadOnConnect=true;
        Calibration(false);
        Send(new {@event="connection",connected});
        Finish(true,false,null);
        // The old episode may already have closed MPC-BE and left its
        // separate black window waiting for a page that is going away.
        if(holdingOverlay!=0)BlackScreenInput.Signal(PlayerSignals.BetweenEpisodes(holdingOverlay));
    }
    void Poll(){
        if(windows.Pending||windows.Ending||closing)return;
        try{
            long now=elapsed.ElapsedMilliseconds;
            if(now>=checkAt){
                checkAt=now+450;
                audio.Check();
                if(!localOnly&&!sunshine.Running)throw new Exception("Sunshine exited. Returning to normal mode.");
                if(here!=null&&audio.PlayingOn(audio.Remote,here.Id))
                    Finish(false,false,"MPC-BE tried to use the Moonlight speakers. Check the connected LG.");
                if(there!=null&&audio.PlayingOn(audio.Local,there.Id))
                    Finish(true,false,"MPC-BE tried to use the local LG. Check Steam Streaming Speakers.");
                bool? live=localOnly?false:SunshineStream.Connected();
                CheckDisplays(now,live);
                if(!localOnly)UpdateConnection(now,live);
                if(calibrating&&!localOnly&&!display.Retrying&&now>=profileCheckAt){
                    profileCheckAt=now+1500;
                    CaptureProfile();
                }
            }
            UpdatePlayer(false);UpdatePlayer(true);
            // Leave the remote library below the outgoing black screen.
            if(holdingOverlay!=0&&(there!=null||!PlayerSignals.HoldingCover(holdingOverlay))){
                holdingOverlay=0;
                if(there==null&&!closing&&!localOnly)ShowLibrary();
            }
            if(localOnly&&here==null)Close();
        }catch(Exception error){Failed(error);Close();}
    }
    static void Clean(Action action){
        try{action();}catch(Exception error){Failed(error);}
    }
    void ClosePlayers(){
        if(closing)return;
        canceled=closing=true;tick.Stop();
        if(calibrating&&!localOnly)CaptureProfile();
        for(int i=0;i<keys.Length;i++)UnregisterHotKey(Handle,i+100);
        // Let both movies start closing before waiting for either one.
        if(here!=null)Clean(here.RequestClose);
        if(there!=null)Clean(there.RequestClose);
        Clean(()=>Finish(false,false,null));Clean(()=>Finish(true,false,null));
    }
    void EndSession(){
        canceled=true;
        Send(new {@event="shutdown"});
        if(opening!=null&&!opening.IsCompleted)try{opening.Wait(2000);}catch(AggregateException){}
        ClosePlayers();
        // Windows can terminate the app as soon as WM_ENDSESSION returns.
        // Complete cleanup here, including the helper's display removal.
        Restore();
        BeginInvoke(new Action(Close));
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        if(starting&&!windows.Ending){
            canceled=true;e.Cancel=true;return;
        }
        ClosePlayers();
        base.OnFormClosing(e);
    }
    void Restore(){
        if(restored)return;
        restored=true;
        Clean(pointer.Dispose);Clean(sunshine.Stop);Clean(audio.Dispose);Clean(screens.Dispose);
        Clean(()=>sunshine.Restore(windows.Ending));
        tick.Dispose();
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
            using(var host=new DualHost(new DualScreens(),new DualPointer()){key=request.key}){
                try{
                    host.Prepare(request.atSignIn);
                    Application.Run(host);
                }finally{host.Restore();}
            }
        }catch(Exception error){Failed(error);}
    }
}
