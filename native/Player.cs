using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;

// The overlay never takes input focus. It is completely hidden between
// interactions so Windows can present MPC's video normally during playback.
internal sealed class Player : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Bounds {public int left,top,right,bottom;}
    [StructLayout(LayoutKind.Sequential)] struct Cursor {public int x,y;}
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo {public int size;public Bounds screen,work;public int flags;}
    [StructLayout(LayoutKind.Sequential)] struct GuiInfo {
        public int size,flags;public IntPtr active,focus,capture,menu,move,caret;public Bounds r;
    }
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Bounds bounds);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,int flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Cursor point,int flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor,ref MonitorInfo info);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Cursor cursor);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref Cursor point);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GuiInfo info);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int key);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int key,int value);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,int flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int command);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,int command);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    delegate bool WindowCallback(IntPtr h,IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread,WindowCallback callback,IntPtr l);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h,out uint key,out byte alpha,out int flags);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h,uint key,byte alpha,int flags);
    delegate void WindowShown(IntPtr hook,uint ev,IntPtr h,int obj,int child,uint thread,uint ms);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min,uint max,IntPtr module,WindowShown callback,uint process,uint thread,uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);

    readonly MpcSession session;
    readonly DispatcherTimer timer=new DispatcherTimer();
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly string title,style,originalLanguage;
    string preferredLanguage,preferredSubtitle;
    NamedPipeClientStream trackPipe;
    long nextTrackCheck;
    readonly bool moonlight;
    readonly StreamWriter progress;
    long lastDirection,directionStarted,selectionUntil,focusLostAt;
    int lastKey;
    readonly PlayerPreview previews;
    readonly MoonlightRefresh refresh;
    PlayerView view;
    PlayerRemote remote;
    PlayerMouse mouse;
    PlayerBlackScreen black;
    EventWaitHandle blackRequest;
    Window window;
    IntPtr handle,flybar,showHook;
    WindowShown onShow;
    Cursor previous;
    Bounds screen;
    bool active,paused,fading,resumed,reportedPause;
    long lastActivity,nextPoll,hideAt,retryAt,firstMiss;
    int failures;

    // A visible MPC window can still be drawing its logo. Require a fresh
    // position that advances, including when resuming well into a movie.
    internal sealed class Startup {
        long loadedAt=-1;
        double? previous;
        internal bool Ready(long now,bool loaded,bool paused,double? position){
            if(now>=10000)return true; // Never obscure an error dialog indefinitely.
            if(!loaded){loadedAt=-1;previous=null;return false;}
            if(loadedAt<0)loadedAt=now;
            if(now-loadedAt>=2000 || (paused&&now-loadedAt>=300))return true;
            if(!position.HasValue)return false;
            double delta=position.Value-(previous??position.Value);
            previous=position;
            return delta>0&&delta<=1;
        }
    }
    Startup startup;
    Window cover;
    EventWaitHandle ready;
    readonly bool fadePlayback;
    EventWaitHandle episodeCover;
    volatile bool pipeClosed;
    long holdUntil;
    long signaledAt;
    void PlaceCover(Bounds area){
        int width=area.right-area.left,height=area.bottom-area.top;
        if(width<=0||height<=0)return;
        cover=new Window{
            Title="Lunaflix",WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,
            Background=Brushes.Black,ShowInTaskbar=false,ShowActivated=false,Focusable=false,
            Cursor=System.Windows.Input.Cursors.None,Topmost=true,Width=1,Height=1
        };
        var handle=new WindowInteropHelper(cover).EnsureHandle();
        ShowWindow(handle,0);
        SetWindowLong(handle,-20,GetWindowLong(handle,-20)|0x08000080);
        HwndSource.FromHwnd(handle).CompositionTarget.BackgroundColor=Colors.Black;
        SetWindowPos(handle,IntPtr.Zero,area.left,area.top,width,height,0x14);
        cover.Show();
        SetWindowPos(handle,new IntPtr(-1),area.left,area.top,width,height,0x50);
    }
    void BeginStartup(string channel,string target){
        if(target==null)return;
        ready=new EventWaitHandle(false,EventResetMode.ManualReset,PlayerSignals.Ready(channel));
        startup=new Startup();
        if(target=="window")return;
        // Dual TV provides a point on its assigned display. Normal launches
        // start on the library's monitor, even before MPC creates a window.
        var parts=target.Split(',');
        IntPtr monitor;
        if(parts.Length==2){
            monitor=MonitorFromPoint(new Cursor{x=int.Parse(parts[0]),y=int.Parse(parts[1])},2);
        }else{
            var origin=new IntPtr(long.Parse(target));
            monitor=MonitorFromWindow(origin==IntPtr.Zero?GetForegroundWindow():origin,2);
        }
        var info=new MonitorInfo{size=Marshal.SizeOf(typeof(MonitorInfo))};
        if(GetMonitorInfo(monitor,ref info))PlaceCover(info.screen);
    }
    void Uncover(){
        startup=null;
        if(ready!=null){if(signaledAt==0)ready.Set();ready.Dispose();ready=null;}
        if(cover!=null){cover.Close();cover=null;}
        if(episodeCover!=null){episodeCover.Dispose();episodeCover=null;}
        holdUntil=0;
    }
    bool Starting(long now){
        if(session.Target==IntPtr.Zero)return now<3000;
        if(!session.Alive)return false;
        // Keep the fullscreen background until the launcher restores MPC.
        if(signaledAt>0)return now-signaledAt<1000&&(!IsWindowVisible(session.Target)||IsIconic(session.Target));
        bool sample=session.Loaded&&session.ReadPosition();
        if(startup.Ready(now,session.Loaded,session.FramePaused,sample?(double?)session.Seconds:null)){
            ready.Set();
            signaledAt=now;
        }
        return true;
    }
    Player(string channel,string label,string overlayStyle,PlayerPreview previewSource,bool lgStream,bool dual,bool remoteTV,string tracks,string fade) {
        moonlight=remoteTV;
        fadePlayback=fade!=null;
        if(dual)progress=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true};
        title=label;style=overlayStyle;
        previews=previewSource;
        // The launcher waits for the session receiver before spawning MPC.
        // Bring up the non-activating black surface before publishing it.
        try{BeginStartup(channel,fade);}catch(Exception e){Debug.WriteLine(e);Uncover();}
        session=new MpcSession(channel);
        var languages=tracks.Split('-');
        originalLanguage=languages[0];
        if(languages.Length==4){
            preferredLanguage=languages[1];
            preferredSubtitle=languages[2];
            ConnectTracks(languages[3]);
        }
        session.EndReached+=delegate{
            if(sent)return;
            if(!dismissed&&plan[4]>0&&(active||Foreground())&&(black==null||!black.Active))
                Advance(plan[6]==1?(15-countdown/1000).ToString():"manual");
            // Dual TV lets the receiver handle EOF so it can cover the room
            // first. Still close normally for a finale or a dismissed offer.
            if(!sent&&progress!=null){
                try{progress.WriteLine("ended");}catch(IOException){session.Back();}
            }
        };
        if(moonlight){
            session.Direction=StreamDirection;
            session.YieldRequested=delegate{
                if(active&&session.Alive&&!black.Active)session.YieldRtx(clock.ElapsedMilliseconds);
            };
        }
        if(lgStream)refresh=new MoonlightRefresh(()=>SunshineStream.Connected()==true);
        timer.Interval=TimeSpan.FromMilliseconds(50);
        timer.Tick+=Tick;
        timer.Start();
    }
    void ConnectTracks(string channel){
        Guid id;
        if(!Guid.TryParseExact(channel,"N",out id))return;
        try{
            trackPipe=new NamedPipeClientStream(".","Lunaflix.Tracks."+channel,PipeDirection.InOut,PipeOptions.Asynchronous);
            trackPipe.Connect(200);
            var dispatcher=Dispatcher.CurrentDispatcher;
            var reader=new Thread(delegate(){
                try{
                    var input=new StreamReader(trackPipe,Encoding.ASCII);
                    for(;;){
                        string line=input.ReadLine();
                        if(line==null||line=="release")return;
                        var fields=line.Split('|');
                        if(fields.Length!=7)continue;
                        var values=new int[7];
                        for(int i=0;i<7;i++)if(!Int32.TryParse(fields[i],out values[i])||values[i]<0)return;
                        dispatcher.BeginInvoke(new Action(delegate{plan=values;}));
                    }
                }catch(IOException){}catch(InvalidOperationException){}
                finally{pipeClosed=true;}
            });
            reader.IsBackground=true;
            reader.Start();
            session.AudioChanged=delegate(string language){
                preferredLanguage=language;
                SaveTrack("audio",language);
            };
            session.SubtitleChanged=delegate(string language){
                preferredSubtitle=language;
                SaveTrack("subtitle",language);
            };
        }catch(IOException){}catch(TimeoutException){}catch(UnauthorizedAccessException){}
    }
    bool SaveTrack(string kind,string language){
        if(trackPipe==null||!trackPipe.IsConnected)return false;
        try{
            var bytes=Encoding.ASCII.GetBytes(kind+":"+language+"\n");
            trackPipe.Write(bytes,0,bytes.Length);
            return true;
        }catch(IOException){}catch(InvalidOperationException){}
        session.AudioChanged=session.SubtitleChanged=null;
        return false;
    }
    int[] plan=new int[7];
    long lastSample,countdown,lastCardTick;
    bool sent,dismissed,skipDismissed;
    int card;
    void Advance(string mode){
        if(sent)return;
        // Cover the outgoing display before MPC can expose the library.
        // This window has no MPC owner, so survives the old process exiting.
        if(fadePlayback&&!pipeClosed){
            try{
                var info=new MonitorInfo{size=Marshal.SizeOf(typeof(MonitorInfo))};
                if(GetMonitorInfo(MonitorFromWindow(session.Target,2),ref info)){
                    PlaceCover(info.screen);
                    if(progress!=null)using(var process=Process.GetCurrentProcess())
                        episodeCover=new EventWaitHandle(false,EventResetMode.ManualReset,PlayerSignals.BetweenEpisodes(process.Id));
                }
            }catch(Exception e){Debug.WriteLine(e);Uncover();}
        }
        if(!SaveTrack(cover==null?"next":"covered",mode)){Uncover();return;}
        sent=true;
        if(cover==null){session.Back();return;}
        holdUntil=clock.ElapsedMilliseconds+46000;
        // Let WPF paint black before closing the old player and saving history.
        Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(delegate{
            if(active)Deactivate();
            session.Back();
        }));
    }
    void DismissCard(){
        if(card==1)skipDismissed=true;
        if(card==2)dismissed=true;
        card=0;
        view.ShowEpisode(null,false);
    }
    void AcceptCard(){
        if(card==1){session.Seek(plan[1]);DismissCard();}
        else if(card==2)Advance("now");
    }
    // Never charge a long scheduler stall or time spent behind another window.
    internal static long EpisodeElapsed(long current,long delta,bool visible,bool paused){
        return visible&&!paused?current+Math.Max(0,Math.Min(150,delta)):current;
    }
    void EpisodeTick(long now){
        int action=0;
        double t=session.Seconds;
        if(!sent&&!skipDismissed&&t>=plan[0]&&t<plan[1])action=1;
        if(!sent&&!dismissed&&plan[4]>0&&plan[2]>0&&t>=plan[2])action=2;
        if(action!=card){
            countdown=0;lastCardTick=now;
            card=action;
            if(card==0){view.ShowEpisode(null,false);return;}
            if(!window.IsVisible||fading){Wake();lastActivity=now-6000;}
        }
        if(card==0)return;
        bool idle=now-lastActivity>3000&&view.Selected==null&&!view.Interacting;
        string caption=card==1?"Skip intro":"Next episode   S"+plan[4]+" E"+plan[5];
        if(card==2&&plan[3]==1&&plan[6]==1&&!dismissed){
            countdown=EpisodeElapsed(countdown,now-lastCardTick,idle&&window.IsVisible&&!fading,session.Paused);
            if(countdown>=15000){Advance("now");return;}
            caption+="   ·   "+(15-countdown/1000)+"s";
        }else countdown=0;
        lastCardTick=now;
        view.ShowEpisode(caption,idle);
    }
    // Only the paired dual host sends Moonlight directions to this receiver.
    // No global hooks or gamepad polling are installed for a streamed movie.
    void StreamDirection(int vk){
        var key=PlayerRemote.Keyboard(vk);
        if(key==RemoteKey.None)return;
        long now=clock.ElapsedMilliseconds;
        if(lastKey!=vk||now-lastDirection>360)directionStarted=now;
        lastKey=vk;lastDirection=now;
        Navigate(key,now-directionStarted);
    }
    void CreateWindow() {
        view=new PlayerView(session,title,style,moonlight);
        if(previews!=null)view.EnablePreviews(previews);
        view.Activity+=Wake;
        view.EpisodeActions(AcceptCard,DismissCard);
        view.BlackScreenRequested+=ShowBlackScreen;
        black=new PlayerBlackScreen(view.Root,moonlight?IntPtr.Zero:session.Target,session.Post,progress!=null);
        window=new Window {
            Title="Lunaflix Player",WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,
            AllowsTransparency=true,Background=Brushes.Transparent,ShowActivated=false,
            ShowInTaskbar=false,Topmost=true,Focusable=false,Width=1,Height=1,
            Content=black,IsHitTestVisible=!moonlight
        };
        handle=new WindowInteropHelper(window).EnsureHandle();
        ShowWindow(handle,0); // consume the launcher's hidden startup state
        SetWindowLong(handle,-20,GetWindowLong(handle,-20)|0x08000080|(moonlight?0x20:0)); // NOACTIVATE | TOOLWINDOW
        HwndSource.FromHwnd(handle).AddHook(WindowMessage);
        if(!moonlight)remote=new PlayerRemote(handle,session.Target,Navigate);
        uint pid;
        GetWindowThreadProcessId(session.Target,out pid);
        onShow=OnPlayerWindowShown;
        showHook=SetWinEventHook(0x8002,0x8002,IntPtr.Zero,onShow,pid,0,0); // EVENT_OBJECT_SHOW
    }
    void ShowBlackScreen() {
        if(!active || black.Active || (!moonlight&&GetForegroundWindow()!=session.Target))return;
        session.CancelYield();
        if(refresh!=null)refresh.Stop();
        fading=resumed=false;
        view.Reset();
        black.Open(session.Paused);
        ShowWindowOnScreen();
    }
    IntPtr WindowMessage(IntPtr h,int msg,IntPtr w,IntPtr l,ref bool handled) {
        if(msg==0x21){handled=true;return new IntPtr(3);} // WM_MOUSEACTIVATE / MA_NOACTIVATE
        if(!moonlight && black.Active && BlackScreenInput.WakeMessage(msg,l.ToInt64())){
            handled=true;black.Dismiss();return new IntPtr(1);
        }
        if(msg==0x312 && remote!=null){handled=true;remote.Hotkey(w.ToInt32(),clock.ElapsedMilliseconds);}
        return IntPtr.Zero;
    }
    void Navigate(RemoteKey key,long heldMilliseconds) {
        Bounds bounds;
        if(!active || !session.Loaded || !session.Alive || !Fullscreen(out bounds))return;
        if(black.Active){black.Dismiss();return;}
        if(card!=0&&!view.Interacting&&view.Selected==null){
            if(key==RemoteKey.Back){DismissCard();return;}
            if(key==RemoteKey.OK){AcceptCard();return;}
        }
        if(!window.IsVisible || fading){
            view.Reset();
            if(!session.ReadPosition())return;
        }
        Wake();
        if(progress!=null&&!moonlight)selectionUntil=clock.ElapsedMilliseconds+900;
        view.Navigate(key,heldMilliseconds);
    }
    // MPC can redisplay its toolbar as the overlay fades away beneath a
    // stationary pointer. React to the actual child window, even while idle.
    void OnPlayerWindowShown(IntPtr hook,uint ev,IntPtr h,int obj,int child,uint thread,uint ms) {
        if(!active || obj!=0 || child!=0 || !session.IsToolbar(h))return;
        Bounds area;
        if(Fullscreen(out area))session.DismissToolbar(area.right-area.left,area.bottom-area.top);
    }
    bool Foreground() {
        var h=session.Target;
        if(moonlight)return !IsIconic(h);
        if(GetForegroundWindow()!=h || !IsWindowEnabled(h) || IsIconic(h))return false;
        var gui=new GuiInfo{size=Marshal.SizeOf(typeof(GuiInfo))};
        return !GetGUIThreadInfo(0,ref gui) || (gui.flags&0x1e)==0; // menus and modal loops
    }
    bool Fullscreen(out Bounds r) {
        r=new Bounds();
        if(!Foreground())return false;
        var h=session.Target;
        var monitor=new MonitorInfo{size=Marshal.SizeOf(typeof(MonitorInfo))};
        return GetMonitorInfo(MonitorFromWindow(h,0),ref monitor) && GetWindowRect(h,out r) &&
               r.Equals(monitor.screen) && (GetWindowLong(h,-16)&0xc00000)==0;
    }

    // MPC-BE also has a separate top-right pop-up controlled by its own
    // mouse timer. Match only that player-owned flybar, preserving its saved
    // preference and restoring its opacity on leaving fullscreen.
    void SuppressFlybar() {
        uint pid;
        uint thread=GetWindowThreadProcessId(session.Target,out pid);
        EnumThreadWindows(thread,delegate(IntPtr h,IntPtr ignored){
            Bounds r;uint key;byte alpha;int flags;
            if(GetWindow(h,4)==session.Target && GetLayeredWindowAttributes(h,out key,out alpha,out flags) &&
               key==0xff00ff && alpha==150 && flags==3 && GetWindowRect(h,out r) &&
               r.right==screen.right-10 && r.top==screen.top+10 &&
               r.right-r.left==9*(r.bottom-r.top-10)+10 && SetLayeredWindowAttributes(h,key,0,flags)) {
                flybar=h;return false;
            }
            return true;
        },IntPtr.Zero);
    }
    void RestoreFlybar() {
        if(flybar!=IntPtr.Zero && GetWindow(flybar,4)==session.Target)
            SetLayeredWindowAttributes(flybar,0xff00ff,150,3);
        flybar=IntPtr.Zero;
    }
    void ShowWindowOnScreen(){
        int width=screen.right-screen.left,height=screen.bottom-screen.top;
        double scale=Math.Min(height/810.0,width/1100.0);
        view.Root.Width=width/scale;
        view.Root.Height=height/scale;
        if(!black.Active)view.Update();
        if(!window.IsVisible){
            // Put the hidden surface on its TV before WPF chooses a DPI.
            if(progress!=null)SetWindowPos(handle,IntPtr.Zero,screen.left,screen.top,width,height,0x14);
            window.Show();
        }
        SetWindowPos(handle,new IntPtr(-1),screen.left,screen.top,width,height,0x50);
    }
    // A fullscreen activation can raise MPC over a visible overlay. Only
    // correct that player's own z-order, never fight the other TV for focus.
    void CheckSurface(){
        if(progress==null||!window.IsVisible)return;
        Bounds actual;
        bool fix=!IsWindowVisible(handle)||!GetWindowRect(handle,out actual)||!screen.Equals(actual);
        IntPtr above=handle;
        for(int i=0;!fix&&i<64;i++){
            above=GetWindow(above,3); // GW_HWNDPREV
            if(above==IntPtr.Zero)break;
            fix=above==session.Target;
        }
        if(fix)SetWindowPos(handle,new IntPtr(-1),screen.left,screen.top,
            screen.right-screen.left,screen.bottom-screen.top,0x50);
    }
    void Wake() {
        if(black!=null && black.Active)return;
        resumed=false;
        lastActivity=clock.ElapsedMilliseconds;
        if(window==null || !active)return;
        if(!window.IsVisible || fading) {
            fading=false;
            double from=window.IsVisible?view.Root.Opacity:0;
            if(!window.IsVisible) {
                nextPoll=lastActivity+250;
                ShowWindowOnScreen();
            }
            view.Root.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(from,1,TimeSpan.FromMilliseconds(145)));
        }
    }
    void Hide() {
        fading=false;
        if(card!=0){
            card=0;
            countdown=0;
            view.ShowEpisode(null,false);
        }
        if(window!=null && window.IsVisible){window.Hide();view.Reset();}
    }
    void Deactivate() {
        active=false;
        if(refresh!=null)refresh.Stop();
        if(mouse!=null){mouse.Dispose();mouse=null;}
        if(remote!=null)remote.Release();
        Hide();
        if(black!=null)black.Close();
        if(blackRequest!=null){blackRequest.Dispose();blackRequest=null;}
        RestoreFlybar();
    }
    void Fade() {
        fading=true;
        int duration=resumed?140:230;
        hideAt=clock.ElapsedMilliseconds+duration;
        view.Root.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(0,TimeSpan.FromMilliseconds(duration)));
    }
    internal static int IdleDelay(bool paused,bool resumed) {return paused?5200:resumed?380:3000;}

    bool ConfirmSession() {
        // A reused MPC window replies only to its most recent /slave receiver.
        if(clock.ElapsedMilliseconds<retryAt)return false;
        if(session.ReadPosition()){
            if(session.Duration>0&&clock.ElapsedMilliseconds>=lastSample){
                lastSample=clock.ElapsedMilliseconds+5000;
                SaveTrack("tick",((int)session.Seconds)+":"+session.Duration);
            }
            if(progress!=null&&session.Duration>0){
                try{
                    reportedPause=session.FramePaused;
                    progress.WriteLine(String.Format(CultureInfo.InvariantCulture,"{0}|{1:0.###}|{2}|{3}",
                        session.ProcessId,session.Seconds,session.Duration,reportedPause?1:0));
                }catch(IOException){Dispatcher.CurrentDispatcher.InvokeShutdown();return false;}
            }
            firstMiss=retryAt=0;failures=0;return true;
        }
        // Private /new instances cannot be taken over by the next movie.
        // A busy HDR renderer may briefly miss replies after a pause or seek.
        if(progress!=null && session.Alive){
            long now=clock.ElapsedMilliseconds;
            if(firstMiss==0)firstMiss=now;
            if(now-firstMiss<8000){retryAt=now+250;return false;}
        }
        Deactivate();
        if(progress!=null||++failures>=4)Dispatcher.CurrentDispatcher.InvokeShutdown();
        return false;
    }
    void UpdateRefresh(long now) {
        if(refresh==null)return;
        var corner=new Cursor();
        bool playing=!session.Paused && ClientToScreen(session.Target,ref corner);
        refresh.Update(now,playing,corner.x,corner.y);
    }
    void Tick(object sender,EventArgs args) {
        long now=clock.ElapsedMilliseconds;
        if(holdUntil>0){
            if(!pipeClosed&&now<holdUntil)return;
            Uncover();
        }
        if(session.Loaded){
            session.InitialAudio(originalLanguage,preferredLanguage);
            session.UpdateSubtitles(preferredSubtitle);
        }
        if(startup!=null){
            try{if(Starting(now))return;}catch(Exception e){Debug.WriteLine(e);}
            Uncover();
        }
        if(session.Target==IntPtr.Zero && now<15000)return;
        if(!session.Alive){Dispatcher.CurrentDispatcher.InvokeShutdown();return;}
        // MPC-BE does not push changes made with its own menu or shortcuts.
        if(session.AudioChanged!=null&&now>=nextTrackCheck){
            nextTrackCheck=now+1500;
            session.CheckTracks();
        }
        if(moonlight&&session.ResumeDue(now)){session.Post(MpcSession.Play);return;}
        // Tell the dual host about a pause promptly even if the overlay is
        // hidden or the black screen is covering the picture.
        if(progress!=null&&!moonlight&&session.FramePaused!=reportedPause)nextPoll=0;
        Bounds bounds;
        if(!session.Loaded || title==null || !Fullscreen(out bounds)) {
            // Starting the second renderer can momentarily change foreground
            // ownership. Release keyboard input immediately but avoid a full
            // hide/show cycle (and losing the current selection) for one blip.
            if(progress!=null&&!moonlight&&active&&session.Loaded&&window.IsVisible&&
               !black.Active&&!IsIconic(session.Target)&&GetForegroundWindow()!=session.Target){
                remote.Release();
                if(focusLostAt==0)focusLostAt=now;
                if(now-focusLostAt<250)return;
            }
            if(active)Deactivate();
            // The local movie keeps playing when another desktop app has
            // focus. Continue reporting its position without claiming keys.
            if(progress!=null&&!moonlight&&session.Loaded&&now>=nextPoll){
                if(!ConfirmSession())return;
                nextPoll=now+1000;
            }
            // Keep native controls when the overlay is disabled or MPC is windowed.
            if(refresh==null&&session.Loaded&&now>=nextPoll){
                // A reused window stops replying to the old receiver.
                if(!ConfirmSession())return;
                nextPoll=now+2500;
            }
            if(refresh!=null){
                if(!session.Loaded || !Foreground()){refresh.Stop();return;}
                if(now>=nextPoll){
                    if(!ConfirmSession())return;
                    nextPoll=now+2500;
                }
                UpdateRefresh(now);
            }
            return;
        }
        focusLostAt=0;
        if(active && blackRequest!=null && blackRequest.WaitOne(0))ShowBlackScreen();
        if(active && black.Active){
            // Neither the pause notification nor an air mouse moving over the
            // picture should wake it. Keep the same window up until a press.
            if(!bounds.Equals(screen)){screen=bounds;ShowWindowOnScreen();}
            if(progress!=null&&now>=nextPoll){
                CheckSurface();
                if(ConfirmSession())nextPoll=now+1000;
            }
            if(!black.ShouldDismiss())return;
            GetCursorPos(out previous);
            paused=session.Paused;
            if(remote!=null)remote.ResetInput();
            view.Update();
            black.Close();
            Wake();
            return;
        }
        Cursor pos=new Cursor();
        // Ignore tiny movements from an air mouse resting on the couch.
        bool inside=!moonlight && GetCursorPos(out pos) && pos.x>=bounds.left && pos.x<bounds.right &&
                    pos.y>=bounds.top && pos.y<bounds.bottom;
        int threshold=view!=null && view.Selected!=null?10:2;
        bool moved=inside && (Math.Abs(pos.x-previous.x)>threshold || Math.Abs(pos.y-previous.y)>threshold);
        if(moved || !inside)previous=pos;
        // Don't bring up the control bar for a scheduled RTX pause.
        bool changed=!session.Yielding&&paused!=session.Paused;
        bool playingAgain=active && changed && !session.Paused;
        bool show=!active || moved || changed || !bounds.Equals(screen);
        if(active && !bounds.Equals(screen)){Hide();RestoreFlybar();}
        if(!session.Yielding)paused=session.Paused;
        screen=bounds;
        if(!active || changed || (show && !window.IsVisible) || now>=nextPoll) {
            if(!ConfirmSession())return;
            if(window==null)CreateWindow();
            if(!moonlight&&blackRequest==null){
                uint pid;GetWindowThreadProcessId(session.Target,out pid);
                blackRequest=new EventWaitHandle(false,EventResetMode.AutoReset,BlackScreenInput.RequestName(pid));
            }
            active=true;
            if(!moonlight&&mouse==null)mouse=new PlayerMouse(session.Target,delegate{Bounds area;return Fullscreen(out area);});
            if(flybar==IntPtr.Zero)SuppressFlybar();
            if(show || window.IsVisible) {
                view.Update();
                CheckSurface();
                nextPoll=now+250;
            } else nextPoll=now+2500;
        }
        // Also cover toolbar creation before the show hook was registered,
        // or a missed event during a fullscreen transition.
        if(show || (inside && pos.y>=bounds.bottom-(bounds.bottom-bounds.top)/6))
            session.DismissToolbar(bounds.right-bounds.left,bounds.bottom-bounds.top);
        // A moving air mouse must not turn Down, Right into a seek.
        // A real click still takes over immediately in PreviewMouseDown.
        if(moved)view.Pointer(now>=selectionUntil);
        if(show){Wake();resumed=playingAgain;}
        if(remote!=null){remote.Bind(now);remote.Poll(now,view.OnTimeline);}
        if(black.Active)return;
        UpdateRefresh(now);
        EpisodeTick(now);
        if(card!=0)return;
        if(fading && now>=hideAt)Hide();
        if(window.IsVisible && !fading && !view.Interacting && now-lastActivity>IdleDelay(paused,resumed))Fade();
    }
    public void Dispose() {
        timer.Stop();
        Uncover();
        if(trackPipe!=null)trackPipe.Dispose();
        if(refresh!=null)refresh.Dispose();
        if(blackRequest!=null)blackRequest.Dispose();
        if(black!=null)black.Dispose();
        if(mouse!=null)mouse.Dispose();
        if(previews!=null)previews.Dispose();
        if(remote!=null)remote.Dispose();
        if(showHook!=IntPtr.Zero)UnhookWinEvent(showHook);
        RestoreFlybar();
        session.Dispose();
    }
    [STAThread] static int Main(string[] args) {
        if(args.Length<2 || !args[0].StartsWith("Lunaflix.Player.",StringComparison.Ordinal))return 2;
        bool remoteTV=args[1]=="--dual-remote",dual=remoteTV||args[1]=="--dual-local";
        bool lgStream=remoteTV||args[1]=="--lg-stream";
        int first=lgStream||dual?2:1;
        string tracks="und",fade=null;
        if(first<args.Length&&args[first].StartsWith("--fade=",StringComparison.Ordinal))
            fade=args[first++].Substring("--fade=".Length);
        if(first<args.Length&&args[first].StartsWith("--tracks=",StringComparison.Ordinal))
            tracks=args[first++].Substring("--tracks=".Length);
        int count=args.Length-first;
        if(count!=1 && count!=2 && count!=4 && !(count==0&&!dual))return 2;
        try {
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            var previews=count==4?new PlayerPreview(args[first+2],args[first+3]):null;
            var label=count>0?Encoding.UTF8.GetString(Convert.FromBase64String(args[first])):null;
            using(var player=new Player(args[0],label,count>=2?args[first+1]:null,previews,lgStream,dual,remoteTV,tracks,fade)){
                Dispatcher.Run();
            }
            return 0;
        } catch(Exception e) {
            Debug.WriteLine(e);
            return 1; // Playback and the TV remote are independent of this UI.
        }
    }
}
