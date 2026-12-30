using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

internal static class PlayerChecks {
    static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string name);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int key);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetProp(IntPtr h,string name,IntPtr value);
    static IntPtr RefreshWindow(){
        int pid=System.Diagnostics.Process.GetCurrentProcess().Id;
        IntPtr h=IntPtr.Zero;
        while((h=FindWindowEx(IntPtr.Zero,h,"Static","Lunaflix Moonlight"))!=IntPtr.Zero){
            uint owner;GetWindowThreadProcessId(h,out owner);
            if(owner==pid)return h;
        }
        return IntPtr.Zero;
    }
    static void CheckDisconnect(){
        int elapsed=0;
        Check(!MoonlightWatch.Disconnected(()=>false,ms=>(elapsed+=ms)>30000,()=>false) && elapsed==30000,
              "a failed LG connection expires without closing anything");
        elapsed=0;
        Func<bool?> stream=()=>{
            if(elapsed==500 || elapsed==3500)return true; // startup, then a quick reconnect
            if(elapsed==6000)return null; // UDP table changed while reading
            return false;
        };
        Check(MoonlightWatch.Disconnected(stream,ms=>(elapsed+=ms)>9500,()=>false) && elapsed==9500,
              "require three seconds offline after the first reliable negative sample at 6500 ms");
        Check(!MoonlightWatch.Disconnected(()=>true,ms=>true,()=>false),"superseded LG session");
        elapsed=0;
        Check(!MoonlightWatch.Disconnected(stream,ms=>(elapsed+=ms)>9500,()=>true)&&elapsed==0,
              "a late LG watcher cannot adopt a Dual TV stream");
        Check(!MoonlightWatch.Disconnected(stream,ms=>(elapsed+=ms)>9500,()=>elapsed>=9000)&&elapsed==9500,
              "switching to Dual TV cancels pending window cleanup");
    }
    // A hidden window in a separate process lets us check normal exit and
    // ordering without targeting any real app windows on the test desktop.
    static int TestPlayer(){
        using(var form=new System.Windows.Forms.Form())
        using(var timeout=new System.Windows.Forms.Timer{Interval=5000}){
            timeout.Tick+=delegate{System.Windows.Forms.Application.ExitThread();};
            form.FormClosed+=delegate{Thread.Sleep(200);System.Windows.Forms.Application.ExitThread();};
            timeout.Start();
            Console.WriteLine(form.Handle.ToInt64());
            System.Windows.Forms.Application.Run();
            return form.IsDisposed?0:1;
        }
    }
    static void CheckWindowClose(){
        using(var desktop=new System.Windows.Forms.Form())
        using(var tv=new System.Windows.Forms.Form())
        using(var other=new System.Windows.Forms.Form{Text="Lunaflix"})
        using(var cancel=new ManualResetEvent(false))
        using(var player=Process.Start(new ProcessStartInfo(typeof(PlayerChecks).Assembly.Location,"--test-player"){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true
        })){
            var target=new IntPtr(long.Parse(player.StandardOutput.ReadLine()));
            Check(SetProp(target,"Lunaflix.PlayerWindow.1",new IntPtr(player.Id)),"mark playback");
            Check(SetProp(desktop.Handle,"Lunaflix.RemoteWindow.1",new IntPtr(1)) &&
                  SetProp(tv.Handle,"Lunaflix.RemoteWindow.1",new IntPtr(1)),"mark both libraries");
            Check(SetProp(other.Handle,"Lunaflix.PlayerWindow.1",new IntPtr(player.Id)),"stale player marker");
            var windows=new[]{desktop.Handle,other.Handle,target,tv.Handle};
            cancel.Set();
            AirRemote.CloseWindows(windows,cancel,()=>false);
            System.Windows.Forms.Application.DoEvents();
            Check(!player.HasExited && !desktop.IsDisposed && !tv.IsDisposed,"new launch cancels pending closes");
            cancel.Reset();
            bool early=false;
            desktop.FormClosing+=delegate{early|=!player.HasExited;};
            tv.FormClosing+=delegate{early|=!player.HasExited;};
            var closing=System.Threading.Tasks.Task.Run(()=>AirRemote.CloseWindows(windows,cancel,()=>false));
            while(!closing.Wait(10))System.Windows.Forms.Application.DoEvents();
            System.Windows.Forms.Application.DoEvents();
            Check(player.HasExited && player.ExitCode==0 && !early,"wait for player exit before closing libraries");
            Check(desktop.IsDisposed && tv.IsDisposed && !other.IsDisposed,"close both roles and ignore unrelated windows");
        }
        using(var desktop=new System.Windows.Forms.Form())
        using(var cancel=new ManualResetEvent(false)){
            Check(SetProp(desktop.Handle,"Lunaflix.RemoteWindow.1",new IntPtr(1)),"desktop only");
            AirRemote.CloseWindows(new[]{desktop.Handle},cancel,()=>false);
            System.Windows.Forms.Application.DoEvents();
            Check(desktop.IsDisposed,"close desktop when TV library and player are already gone");
        }
    }
    static void CheckRefreshWatchdog(){
        var watch=new RefreshWatchdog();
        for(int i=0;i<6;i++)Check(!watch.Sample(i*1000,60,i*60),"60 Hz fallback is never a slowdown");
        Check(!watch.Sample(6000,120,360),"new display needs a baseline");
        Check(!watch.Sample(7000,120,438)&&!watch.Sample(8000,120,518),"two slow seconds tolerated");
        Check(!watch.Sample(9000,120,618),"exactly 100 redraws per second clears the streak");
        Check(!watch.Sample(10000,120,697)&&!watch.Sample(11000,120,775),"isolated dips do not accumulate");
        Check(!watch.Sample(14500,120,790),"a delayed timer breaks the streak");
        Check(!watch.Sample(15500,120,870)&&!watch.Sample(16500,120,949),"fresh samples after delay");
        Check(!watch.Sample(17500,0,960),"unknown display rate cancels detection");
        Check(!watch.Sample(18500,119,980),"fractional 120 Hz mode warms up");
        Check(!watch.Sample(19500,119,1060)&&!watch.Sample(20500,119,1140),"two slow intervals");
        Check(!watch.Sample(21499,119,1200),"a short poll cannot trigger a restart");
        Check(watch.Sample(21750,119,1240)&&watch.Rate==80,"use elapsed time for three consecutive slow seconds");
        watch.Reset();
        for(int i=1;i<30;i++)Check(!watch.Sample(21750+i*1000,120,1240),"cooldown survives transitions");
        Check(watch.Sample(51750,120,1240),"a stalled worker may be retried after 30 seconds");

        using(var session=new MpcSession("Lunaflix.Tests."+Guid.NewGuid())){
            var timing=new RefreshWatchdog();
            session.PlaybackTransition+=timing.Reset;
            session.Apply(0x50000003,"|||clip.mkv|300");
            session.Apply(0x50000002,"0");
            timing.Sample(0,120,0);timing.Sample(1000,120,80);timing.Sample(2000,120,160);
            session.Apply(0x50000008,"100");
            Check(!timing.Sample(3000,120,200),"seek resets timing");
            timing.Sample(4000,120,280);timing.Sample(5000,120,360);
            session.YieldRtx(5000);session.Apply(0x50000002,"1");
            Check(session.ResumeDue(7000),"RTX handoff resumes");
            session.Apply(0x50000002,"0");
            Check(!timing.Sample(7000,120,360)&&!timing.Sample(8000,120,440),"no recovery for RTX pause");
            session.Apply(0x50000007,"101");
            session.Apply(0x50000002,"0");
            Check(!timing.Sample(9000,120,520)&&timing.Sample(10000,120,600),"routine notifications keep timing");
        }
    }
    static void CheckRefreshRecovery(){
        // Hold only our test worker inside its first simulated flush. The UI
        // should request a restart without waiting or opening a second window.
        using(var entered=new ManualResetEvent(false))
        using(var release=new ManualResetEvent(false)){
            int attempts=0,first=0,second=0;
            string incident=null;
            Func<int> flush=()=>{
                int id=Thread.CurrentThread.ManagedThreadId;
                if(Interlocked.CompareExchange(ref first,id,0)==0){
                    entered.Set();
                    release.WaitOne(5000);
                }else if(id!=first)Interlocked.Exchange(ref second,id);
                Thread.Sleep(1);
                return 0;
            };
            using(var refresh=new MoonlightRefresh(()=>true,(x,y)=>x==24&&y==42?120:60,flush,
                    line=>{attempts++;incident=line;})){
                try{
                    refresh.Update(0,true,24,42);
                    Check(entered.WaitOne(1500),"refresh worker entered flush");
                    var original=RefreshWindow();
                    for(int i=1;i<=3;i++)refresh.Update(i*1000,true,24,42);
                    Check(attempts==0,"startup and two slow intervals are safe");
                    refresh.Update(4000,true,24,42);
                    Check(attempts==1&&incident.Contains("120 Hz")&&incident.Contains("0.0 redraws/s"),"log stalled marker once");
                    refresh.Update(4050,true,24,42);
                    Check(original!=IntPtr.Zero&&RefreshWindow()==original&&second==0,"no overlap during teardown");
                    release.Set();
                    Check(SpinWait.SpinUntil(()=>{
                        refresh.Update(4100,true,24,42);
                        return Volatile.Read(ref second)!=0;
                    },1500),"a new refresh worker takes over");
                    Check(RefreshWindow()!=IntPtr.Zero&&attempts==1,"replacement marker is active");
                }finally{release.Set();}
            }
            Check(RefreshWindow()==IntPtr.Zero,"replacement is disposed");
        }
    }
    static void CheckMoonlight(){
        CheckRefreshWatchdog();
        CheckRefreshRecovery();
        var table=new byte[4+3*12];
        BitConverter.GetBytes(3).CopyTo(table,0);
        for(int i=0;i<3;i++){
            int port=48000-i,offset=4+i*12;
            table[offset+4]=(byte)(port>>8);table[offset+5]=(byte)port;
            BitConverter.GetBytes(201).CopyTo(table,offset+8);
        }
        Check(SunshineStream.OwnsStreamPorts(table,201),"Sunshine stream on consecutive UDP ports");
        BitConverter.GetBytes(202).CopyTo(table,12);
        Check(!SunshineStream.OwnsStreamPorts(table,201),"another process cannot complete the stream");
        bool connected=false;
        Func<bool,bool> wait=visible=>System.Threading.SpinWait.SpinUntil(()=> (RefreshWindow()!=IntPtr.Zero)==visible,1500);
        using(var refresh=new MoonlightRefresh(()=>connected)){
            refresh.Update(0,true,0,0);
            Check(RefreshWindow()==IntPtr.Zero,"idle Sunshine");
            connected=true;
            refresh.Update(1000,true,0,0);
            Check(wait(true),"stream starts");
            var window=RefreshWindow();
            Check((GetWindowLong(window,-20)&0x080800a8)==0x080800a8,"click-through, layered and never activated");
            refresh.Update(1100,true,0,0);
            Check(RefreshWindow()==window,"same window on repeated polls");
            refresh.Update(1200,false,0,0);
            Check(wait(false),"pause stops refresh");
            Check(SpinWait.SpinUntil(()=>{refresh.Update(1500,true,0,0);return RefreshWindow()!=IntPtr.Zero;},1500),"resume");
            connected=false;
            refresh.Update(2500,true,0,0);
            Check(wait(false),"disconnect");
            connected=true;
            Check(SpinWait.SpinUntil(()=>{refresh.Update(3500,true,0,0);return RefreshWindow()!=IntPtr.Zero;},1500),"reconnect");
        }
        Check(wait(false),"player exit removes corner");
        CheckDisconnect();
        CheckWindowClose();
    }
    static void CheckControlFades(RenderTargetBitmap frame){
        // Sample a strip away from the title, timeline and transport controls.
        const int width=128;
        var strip=new byte[width*4*frame.PixelHeight];
        frame.CopyPixels(new Int32Rect(400,0,width,frame.PixelHeight),strip,width*4,0);
        Func<int,byte> alpha=y=>strip[y*width*4+3];
        Check(alpha(0)<155 && alpha(50)>70 && alpha(50)<120,"soft title fade");
        Check(alpha(809)<175 && alpha(760)>105 && alpha(760)<150,"soft playback fade");
        Check(alpha(140)==1 && alpha(615)==1,"fades stay close to the controls");
        int mixed=0;
        for(int y=0;y<128;y++){
            int first=y*width*4;
            for(int x=1;x<width;x++){
                if(strip[first+4*x]!=strip[first]){mixed++;break;}
            }
        }
        Check(mixed>10,"low blue levels are distributed across pixels instead of solid stripes");
    }
    static void CheckDualControls(){
        uint pid=(uint)Process.GetCurrentProcess().Id;
        using(var cover=new EventWaitHandle(false,EventResetMode.ManualReset,PlayerSignals.BetweenEpisodes((int)pid))){
            Check(PlayerSignals.HoldingCover((int)pid),"retain the advancing overlay");
            Check(!PlayerSignals.HoldingCover((int)pid+1),"a different room can close its overlay");
        }
        Check(!PlayerSignals.HoldingCover((int)pid),"release the overlay after a handoff");
        using(var local=new EventWaitHandle(false,EventResetMode.AutoReset,PlayerSignals.Close(pid,false))){
            Check(!PlayerSignals.Streamed(pid),"local player remains available to the AIR-300");
            using(var remote=new EventWaitHandle(false,EventResetMode.AutoReset,PlayerSignals.Close(pid,true))){
                Check(PlayerSignals.Streamed(pid),"separate Moonlight Back signal");
                Check(BlackScreenInput.Signal(PlayerSignals.Close(pid,false))&&local.WaitOne(0)&&!remote.WaitOne(0),
                    "local Back cannot close the remote player");
                Check(BlackScreenInput.Signal(PlayerSignals.Close(pid,true))&&remote.WaitOne(0)&&!local.WaitOne(0),
                    "remote Back cannot close the local player");
            }
            Check(!PlayerSignals.Streamed(pid),"Moonlight signal released at exit");
        }
        bool created;
        using(var wake=new EventWaitHandle(false,EventResetMode.AutoReset,BlackScreenInput.WakeName,out created))
        using(var remote=new PlayerBlackScreen(new Grid(),IntPtr.Zero,delegate{},true)){
            remote.Open(true);
            if(created){
                wake.Set();
                Check(!remote.ShouldDismiss()&&wake.WaitOne(0),"PC wake cannot dismiss the Moonlight black screen");
            }
            remote.Dismiss();
            Check(remote.ShouldDismiss(),"Moonlight can dismiss its own black screen");
        }
    }
    static void CheckPlayerBlackScreen(){
        var commands=new System.Collections.Generic.List<int>();
        using(var session=new MpcSession("Lunaflix.Tests."+Guid.NewGuid())){
            session.Apply(0x50000003,"|||movie.mkv|600");
            session.Apply(0x50000002,"0");
            var view=new PlayerView(session,"Black screen test");
            bool ended=false;
            session.EndReached+=delegate{ended=true;};
            session.Apply(0x50000009,"");
            Check(ended,"end-of-stream notification");
            view.ShowEpisode("Skip intro",true);
            Check(((Border)view.Root.FindName("EpisodeCard")).Visibility==Visibility.Visible,"manual action displayed");
            view.ShowEpisode(null,false);
            Check(((Border)view.Root.FindName("EpisodeCard")).Visibility==Visibility.Collapsed,"episode action dismissed");
            using(var screen=new PlayerBlackScreen(view.Root,IntPtr.Zero,commands.Add)){
                view.BlackScreenRequested+=delegate{view.Reset();screen.Open(session.Paused);};
                view.Update();
                view.Navigate(RemoteKey.Down);
                for(int i=0;i<4;i++)view.Navigate(PlayerRemote.Gamepad(8));
                view.Root.BeginAnimation(UIElement.OpacityProperty,
                    new System.Windows.Media.Animation.DoubleAnimation(0,0,TimeSpan.FromSeconds(1)));
                view.Navigate(PlayerRemote.Gamepad(0x1000));
                Check(screen.Active && commands.Count==1 && commands[0]==888,"LG OK requests Pause exactly once");
                screen.Open(false);
                session.Apply(0x50000002,"1");
                view.Update();
                Check(!screen.ShouldDismiss() && screen.Cursor==Cursors.None && screen.ForceCursor,"pause keeps display and cursor hidden");
                var size=new Size(512,216);
                screen.Measure(size);screen.Arrange(new Rect(size));screen.UpdateLayout();
                var image=new RenderTargetBitmap((int)size.Width,(int)size.Height,96,96,PixelFormats.Pbgra32);
                image.Render(screen);
                var pixels=new int[image.PixelWidth*image.PixelHeight];
                image.CopyPixels(pixels,4*image.PixelWidth,0);
                foreach(int pixel in pixels)Check(pixel==unchecked((int)0xff000000),"opaque black over the entire player, even during a fade");
                screen.Dismiss();
                Check(screen.ShouldDismiss(),"wake press");
                screen.Close();
                Check(!screen.Active && screen.Cursor==null && screen.Child.Visibility==Visibility.Visible &&
                      view.Root.Opacity==1 && view.Selected==null,"restore controls without the previous fade or selection");
                screen.Open(session.Paused);
                Check(screen.Active && !screen.ShouldDismiss(),"black screen reopens while paused");
                screen.Close();
                Check(commands.Count==1,"waking and re-blanking a paused video never toggle playback");
            }
        }
    }
    static void CheckBlackScreen(){
        Check(AirRemote.Microphone(new byte[]{2,0xcf,0}),"AIR-300 microphone report");
        Check(!AirRemote.Microphone(new byte[]{2,0,0}) && !AirRemote.Microphone(new byte[]{3,1,0}) &&
              !AirRemote.Microphone(new byte[]{2,0xe9,0}),"ignore release, power and volume as activation");
        using(var signal=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset))
        using(var screen=new BlackScreen(IntPtr.Zero,signal)){
            Check(screen.BackColor==System.Drawing.Color.Black && screen.TopMost && !screen.ShowInTaskbar &&
                  screen.FormBorderStyle==System.Windows.Forms.FormBorderStyle.None,"opaque borderless black screen");
            Check(screen.Bounds==System.Windows.Forms.Screen.FromHandle(IntPtr.Zero).Bounds,"cover the entire display");
            using(var image=new System.Drawing.Bitmap(screen.Width,screen.Height)){
                screen.DrawToBitmap(image,screen.ClientRectangle);
                foreach(int x in new[]{0,image.Width/2,image.Width-1})
                    foreach(int y in new[]{0,image.Height/2,image.Height-1})
                        Check(image.GetPixel(x,y).ToArgb()==System.Drawing.Color.Black.ToArgb(),"solid black across the screen");
            }
            foreach(int msg in new[]{0x200,0x245,0x101,0x202,0x205,0x208,0x20c}){
                var m=System.Windows.Forms.Message.Create(screen.Handle,msg,IntPtr.Zero,IntPtr.Zero);
                screen.PreFilterMessage(ref m);
                Check(!signal.WaitOne(0),"motion and button releases leave the screen black");
            }
            foreach(int msg in new[]{0x100,0x104,0x201,0x204,0x207,0x20b,0x246,0x319}){
                var m=System.Windows.Forms.Message.Create(screen.Handle,msg,IntPtr.Zero,IntPtr.Zero);
                Check(screen.PreFilterMessage(ref m)&&signal.WaitOne(0),"consume the wake press "+msg);
            }
        }
        Check(!BlackScreenInput.WakeMessage(0x100,0x40000000),"ignore held opening key");
        Check(BlackScreenInput.NewButtons(0x1000,0x1000,300)==0 && BlackScreenInput.NewButtons(0x1000,0,300)==0,"ignore held and released OK");
        Check(BlackScreenInput.NewButtons(0,0x1000,50)==0 && BlackScreenInput.NewButtons(0,0x1001,50)==1,"ignore a mirrored OK without ignoring another button");
        foreach(int key in new[]{1,2,4,8,0x1000,0x2000,0x4000,0x8000})
            Check(BlackScreenInput.NewButtons(0,key,200)==key,"Moonlight gamepad wakes the screen");
        Check(BlackScreenInput.Buttons(0,0,0)==0&&BlackScreenInput.Buttons(0,255,0)!=0&&BlackScreenInput.Buttons(0,0,255)!=0,"gamepad triggers");
    }
    sealed class TestButton : Button {
        public void Press(bool down){IsPressed=down;}
    }
    static void CheckPointers(Grid root) {
        var cursors=new System.Collections.Generic.HashSet<Cursor>();
        foreach(string state in new[]{"arrow","point","press","seek","drag","unavailable"}){
            var cursor=root.Resources["paw-"+state] as Cursor;
            Check(cursor!=null && cursors.Add(cursor),"distinct player pointer for "+state);
        }
        Check(root.Cursor==root.Resources["paw-arrow"] && Mouse.OverrideCursor==null,"cursor belongs to overlay only");
        Check(((Grid)root.FindName("Seek")).Cursor==root.Resources["paw-seek"],"seek marker");
        foreach(string id in new[]{"Toggle","Back","Advanced"})
            Check(((Button)root.FindName(id)).Cursor==root.Resources["paw-point"],"clickable pointer on "+id);
        var probe=new TestButton{Style=((Button)root.FindName("Toggle")).Style};
        root.Children.Add(probe);
        probe.Press(true);
        Check(probe.Cursor==root.Resources["paw-press"],"pressed pointer");
        probe.Press(false);
        Check(probe.Cursor==root.Resources["paw-point"],"release restores pointing paw");
        root.Children.Remove(probe);
    }
    static void Move(PlayerView view,RemoteKey key,string name){
        view.Navigate(key);
        Check(view.Selected==view.Root.FindName(name),"expected "+name+" after "+key);
        if(view.Selected is Button)Check(Selector.GetIsSelected(view.Selected),"focus indicator for "+name);
    }
    static void At(PlayerView view,string time){
        Check(view.OnTimeline,"stay on the timeline");
        Check(((TextBlock)view.Root.FindName("Elapsed")).Text==time,"elapsed time should be "+time);
        Check(((TextBlock)view.Root.FindName("HintText")).Text==time,"show the new time without confirmation");
    }
    static void CheckRepeat(){
        var repeat=new DirectionRepeat();
        repeat.Press(PlayerRemote.Keyboard(39),100);
        Check(repeat.Poll(true,true,499)==0,"a tap does not repeat");
        Check(repeat.Poll(true,true,500)==400,"held keyboard arrow starts repeating");
        Check(repeat.Poll(true,true,749)==0 && repeat.Poll(true,true,750)==650,"space out playback seeks");
        Check(repeat.Poll(true,true,4000)==3900 && repeat.Poll(true,true,4001)==0,"no catch-up burst");
        repeat.Press(PlayerRemote.Gamepad(4),4010);
        Check(repeat.Key==RemoteKey.Left && repeat.Poll(true,true,4410)==400,"reversing resets speed");
        Check(repeat.Poll(false,true,4700)==0 && repeat.Poll(true,true,5100)==0,"release stops repeating");
        repeat.Press(RemoteKey.Left,5200);
        Check(repeat.Poll(true,true,5600)==400,"fresh press starts slow");
        repeat.Press(RemoteKey.OK,5650);
        Check(repeat.Poll(true,true,6100)==0,"OK stops the hold and never repeats");
    }

    static void CheckPreviews(string decoder,string file){
        using(var session=new MpcSession("Lunaflix.Tests."+Guid.NewGuid()))
        using(var previews=new PlayerPreview(decoder,file)){
            session.Apply(0x50000003,"|||"+file+"|12");
            session.Apply(0x50000007,"3");
            var view=new PlayerView(session,"Preview test");
            view.EnablePreviews(previews);
            view.Update();
            var root=view.Root;
            var size=new Size(root.Width,root.Height);
            root.Measure(size);root.Arrange(new Rect(size));
            var thumb=(Border)root.FindName("Thumbnail");
            var hint=(Border)root.FindName("Hint");
            var frame=new DispatcherFrame();
            var timeout=new DispatcherTimer{Interval=TimeSpan.FromSeconds(5)};
            timeout.Tick+=delegate{frame.Continue=false;};
            previews.Ready+=delegate{frame.Continue=false;};
            Action<double,int> hover=delegate(double fraction,int channel){
                frame=new DispatcherFrame();
                view.PreviewAt(fraction);
                timeout.Start();
                if(frame.Continue)Dispatcher.PushFrame(frame);
                timeout.Stop();
                root.Measure(size);root.Arrange(new Rect(size));
                Check(thumb.Visibility==Visibility.Visible && thumb.Background is ImageBrush,"frame visible on hover");
                var source=(BitmapSource)((ImageBrush)thumb.Background).ImageSource;
                var rgb=new FormatConvertedBitmap(source,PixelFormats.Rgb24,null,0);
                var pixel=new byte[3];
                rgb.CopyPixels(new Int32Rect(10,10,1,1),pixel,3,0);
                Check(pixel[channel]>210 && pixel[(channel+1)%3]<45 && pixel[(channel+2)%3]<45,"correct scene");
                Check(hint.Margin.Left>=23 && hint.Margin.Left+hint.ActualWidth<=root.Width-23,"preview inside screen");
                Check(((TextBlock)root.FindName("Elapsed")).Text=="0:03" && session.Seconds==3,"hover leaves playback alone");
            };
            hover(0,0);
            view.PreviewAt(.9);
            hover(.45,2);
            hover(1,1);
            hover(0,0);
            view.Reset();
            Check(thumb.Background==null && hint.Visibility!=Visibility.Visible,"hide preview on reset");
        }
    }

    static void CheckRtxPause(){
        using(var s=new MpcSession("Lunaflix.Tests."+Guid.NewGuid())){
            const ulong state=0x50000002;
            s.Apply(0x50000003,"|||clip.mkv|300");
            Check(!s.FramePaused,"a load notification alone is not a paused frame");
            s.Apply(state,"1");s.YieldRtx(100);
            Check(s.FramePaused&&!s.Yielding&&!s.ResumeDue(2200),"manual pause stays paused");
            s.Apply(state,"0");
            Check(!s.FramePaused,"resume ends paused frame refresh");
            s.YieldRtx(3000);s.Apply(state,"1");s.YieldRtx(4100);
            Check(s.Yielding&&!s.ResumeDue(4999)&&s.ResumeDue(5000)&&!s.ResumeDue(5100),"one two-second pause");
            s.Apply(state,"0");s.YieldRtx(6000);s.Apply(state,"1");s.Post(MpcSession.PlayPause);
            Check(!s.ResumeDue(8200),"manual playback change wins");
            s.Apply(state,"0");s.YieldRtx(9000);s.Apply(state,"1");s.Apply(state,"2");
            Check(!s.FramePaused&&!s.ResumeDue(11100),"stop cancels refresh and automatic resume");
            s.Apply(state,"0");s.YieldRtx(12000);s.Apply(state,"1");s.Apply(0x50000001,"0");
            Check(!s.FramePaused&&!s.ResumeDue(14000),"no refresh or resume after unloading");
        }
    }
    static void CheckAudio(){
        const ulong now=0x50000003,audio=0x50000005,loading=0x50000001;
        const string episode="Italian (Audio 1) (Dolby Digital Plus, 48.0 kHz, 5.1 chn, 256 kbit/s)|English (Audio 2) (Dolby Digital Plus + Atmos, 48.0 kHz, 5.1 chn, 640 kbit/s)";
        Func<string,string,int> pick=(list,language)=>MpcSession.Tracks.Parse(list).PreferredAudio(language);
        Check(pick("English|Italian|German|0",null)==-1,"English selected");
        Check(pick("German|English|Italian|0","und")==-1,"German selected");
        Check(pick("Italian|English|German|0",null)==1,"first preferred track");
        Check(pick("Italian|German|English|0","ko")==1,"missing original uses file order");
        Check(pick("Italian|English|German|2","ko")==-1,"keep selected German over earlier English");
        Check(pick("German|English|Italian|0","en")==1,"known original beats fallback");
        Check(pick("English|Deutsch|Korean (Audio 3) (AAC, 48.0 kHz)|0","ko")==2,"Korean original");
        Check(MpcSession.Tracks.Parse("English|Korean|Italian|0").PreferredAudio("ko","it")==2,"show choice beats original");
        Check(MpcSession.Tracks.Parse("German|Italian|English|0").PreferredAudio("en","it")==1,"show choice moves with language");
        Check(MpcSession.Tracks.Parse("German|Korean|English|0").PreferredAudio("ko","it")==1,"temporary fallback to original");
        Check(pick("English|Korean|Korean|2","ko")==-1,"keep current original mix");
        Check(pick("English|Korean, Commentary|Korean, Stereo|0","ko")==2,"avoid commentary");
        Check(pick("Italian|English commentary|Deutsch|0",null)==2,"avoid commentary on fallback");
        Check(pick("Italian|[GER]|eng-US|0","en")==2&&pick("Italian|[GER]|eng-US|0","de")==1,"ISO aliases");
        Check(pick("Italian|deu|0",null)==1&&pick("German|KOR|0","ko")==1,"ISO track names");
        Check(pick("Italian|French, English subs|Bengali|0",null)==-1,"no incidental language matches");
        Check(pick("Track 1|Track 2|1",null)==-1&&pick("Italian|English|-1","en")==-1,"unknown audio stays untouched");
        using(var session=new MpcSession("Lunaflix.Audio."+Guid.NewGuid())){
            session.Apply(now,"|||episode1.mkv|3689");
            session.Apply(audio,"-1");
            Check(session.InitialAudio("en")==-1,"wait for audio list");
            session.Apply(audio,episode+"|0");
            Check(session.InitialAudio("en")==1,"switch episode to English");
            session.Apply(audio,episode+"|1");
            string saved=null;int changes=0;
            session.AudioChanged=code=>{saved=code;changes++;};
            session.Apply(audio,episode+"|1");
            Check(changes==0,"no preference on a refresh");
            session.Apply(now,"|||episode1.mkv|3689");
            session.Apply(audio,episode+"|0");
            Check(saved=="it"&&changes==1,"remember language after a manual change");
            Check(session.InitialAudio("en")==-1,"duplicate metadata and manual changes never reapply");
            session.Apply(loading,"3");session.Apply(loading,"1");session.Apply(loading,"2");
            session.Apply(audio,episode+"|0");
            Check(session.InitialAudio("en")==-1,"wait for the new file");
            session.Apply(now,"|||episode2.mkv|3600");
            Check(session.InitialAudio("en")==1,"select again on next episode");
            Check(changes==1,"automatic selection is not a viewer preference");
            session.Apply(loading,"1");session.Apply(now,"|||episode3.mkv|3600");
            session.SelectTrack(true,0);
            session.Apply(audio,episode+"|0");
            Check(session.InitialAudio("en")==-1,"early user selection wins");
        }
    }
    static void CheckSubtitles(){
        const ulong now=0x50000003,subtitles=0x50000004,loading=0x50000001;
        const string list="Italian [Default]|English, Forced [Forced]|English";
        var tracks=MpcSession.Tracks.Parse(list+"|1");
        Check(tracks.PreferredSubtitle("und")==null,"keep the existing default until a choice is saved");
        Check(tracks.PreferredSubtitle("off")==-1,"explicit Off wins over a forced default");
        Check(tracks.PreferredSubtitle("en")==2,"full English before forced English");
        Check(tracks.PreferredSubtitle("de")==-1,"missing preference disables subtitles for this file");
        Check(MpcSession.Tracks.Parse("English|German|-1").PreferredSubtitle("en")==0,"new order while off");
        Check(MpcSession.Tracks.Parse("German|English [Forced]").PreferredSubtitle("en")==1,"forced only, no selected index");
        Check(MpcSession.Tracks.Parse("English film.de.srt [German]|Movie.en.srt [English]|0").PreferredSubtitle("en")==1,"sidecar label");
        Check(MpcSession.Tracks.Parse("Subtitle 1|0").SubtitleLanguage(0)==null,"unlabelled is distinct from Off");
        using(var session=new MpcSession("Lunaflix.Tracks."+Guid.NewGuid())){
            int changes=0;string saved=null;
            session.SubtitleChanged=code=>{saved=code;changes++;};
            session.Apply(now,"|||episode1.mkv|3689");
            session.UpdateSubtitles("en");
            session.Apply(subtitles,list+"|2");
            session.UpdateSubtitles("en");
            session.Apply(subtitles,list+"|2");
            Check(changes==0,"first list and refresh preserve the preference");
            session.Apply(subtitles,list);
            Check(changes==1&&saved=="off","MPC-BE shortcut to disable subtitles");
            session.Apply(subtitles,list+"|2");
            Check(changes==2&&saved=="en.2.2","MPC-BE shortcut to enable full English");
            session.Apply(loading,"1");session.Apply(now,"|||episode2.mkv|3600");
            session.Apply(subtitles,"Italian|-1");
            session.UpdateSubtitles("en");
            Check(changes==2&&saved=="en.2.2","missing English leaves the preference intact");
            session.SelectTrack(false,-1);
            Check(changes==3&&saved=="off","explicit Off even when already off");
            session.Apply(subtitles,"Italian|0");
            Check(changes==4&&saved=="it","single track can be enabled");
            session.Apply(subtitles,"-2");
            Check(changes==4,"empty list on close is not a choice");
        }
    }
    static void CheckDuplicateTracks(){
        const ulong now=0x50000003,audio=0x50000005,subs=0x50000004;
        const string captions="English|English|Spanish|Spanish|English|";
        const string mixes="English, Stereo|Indonesian|English, Surround|";
        string sound=null,subtitle=null;
        int changes=0;
        using(var session=new MpcSession("Lunaflix.Tracks."+Guid.NewGuid())){
            session.AudioChanged=choice=>{sound=choice;changes++;};
            session.SubtitleChanged=choice=>{subtitle=choice;changes++;};
            session.Apply(now,"|||movie.mkv|9028");
            session.Apply(audio,mixes+"0");
            session.Apply(subs,captions+"0");
            session.InitialAudio("id","en");
            session.UpdateSubtitles("en");
            Check(changes==0,"opening a film with older language preferences is not a change");
            session.Apply(audio,mixes+"2");
            session.Apply(subs,captions+"1");
            session.Apply(subs,captions+"1");
            Check(sound=="en.2.2"&&subtitle=="en.2.3"&&changes==2,"same-language menu changes, ignoring refreshes");
            session.SelectTrack(true,2);
            session.SelectTrack(false,1);
            Check(changes==4,"an explicit click on either active track counts once");
        }
        using(var session=new MpcSession("Lunaflix.Tracks."+Guid.NewGuid())){
            session.Apply(now,"|||movie.mkv|9028");
            session.Apply(audio,mixes+"0");
            session.Apply(subs,captions+"0");
            Check(session.InitialAudio("id",sound)==2,"restore the second English mix over the original");
            Check(session.UpdateSubtitles(subtitle)==1,"restore the second of three identical English captions");
            Check(session.UpdateSubtitles(subtitle)==null,"apply the exact choice only once");
        }
        Check(MpcSession.Tracks.Parse("Spanish|English|English|English|0").PreferredSubtitle(subtitle)==2,"ignore unrelated language positions");
        Check(MpcSession.Tracks.Parse("English|English, Forced|0").PreferredSubtitle(subtitle)==0,"changed list falls back to full English");
        Check(MpcSession.Tracks.Parse("English|English, Forced|0").PreferredSubtitle("en.2.2")==1,"explicit forced captions win");
        Check(MpcSession.Tracks.Parse("Spanish|0").PreferredSubtitle(subtitle)==-1,"missing language stays off");
        Check(MpcSession.Tracks.Parse("English|English commentary|0").PreferredAudio("id",sound)==1,"explicit commentary wins");
        Check(MpcSession.Tracks.Parse("English|Indonesian|1").PreferredAudio("id",sound)==0,"missing mix falls back to language");
    }
    static void CheckAutomaticSubtitles(){
        const ulong now=0x50000003,audio=0x50000005,subtitles=0x50000004,loading=0x50000001;
        const string spoken="Korean|German|English|Italian|Track 5|";
        const string captions="Italian|English [Forced]|English|-1";
        using(var session=new MpcSession("Lunaflix.Tracks."+Guid.NewGuid())){
            int changes=0;
            session.SubtitleChanged=code=>changes++;
            session.Apply(now,"|||film.mkv|3600");
            session.Apply(subtitles,captions);
            Check(session.UpdateSubtitles("und")==null,"wait for actual audio");
            session.Apply(audio,spoken+"4");
            Check(session.UpdateSubtitles("und")==null,"unknown language leaves captions alone");
            session.Apply(audio,spoken+"2");
            Check(session.UpdateSubtitles("und")==null,"English needs no automatic subtitles");
            session.Apply(audio,spoken+"1");
            Check(session.UpdateSubtitles("und")==null,"German dub needs no automatic subtitles");
            session.Apply(audio,spoken+"0");
            Check(session.UpdateSubtitles("und")==2,"Korean audio requests full English subtitles");
            session.Captions.Selected=2; // Simulate the synchronous result of SetSubtitle.
            Check(session.UpdateSubtitles("und")==null,"apply once per change");
            session.Apply(audio,spoken+"3");
            Check(session.UpdateSubtitles("und")==null,"keep English subtitles for Italian");
            session.Apply(audio,spoken+"1");
            Check(session.UpdateSubtitles("und")==-1,"return to the earlier Off setting for German");
            session.Captions.Selected=-1;
            session.Apply(audio,spoken+"0");
            Check(session.UpdateSubtitles("und")==2,"return to English captions with Korean");
            session.Captions.Selected=2;
            Check(changes==0,"automatic changes never become a preference");
            session.Apply(subtitles,captions);
            session.Apply(audio,spoken+"3");
            Check(changes==1&&session.UpdateSubtitles("und")==null,"manual Off stops following audio");

            foreach(string choice in new[]{"off","it","und"}){
                session.Apply(loading,"1");
                session.Apply(now,"|||episode.mkv|3600");
                session.Apply(audio,spoken+"0");
                session.Apply(subtitles,choice=="und"?"Italian|0":captions);
                var index=session.UpdateSubtitles(choice);
                if(choice=="off")Check(index==-1,"remembered Off beats Korean audio");
                if(choice=="it")Check(index==0,"remembered Italian subtitles beat the automatic rule");
                if(choice=="und")Check(index==null,"no English track leaves the player default alone");
            }
        }
    }
    static void CheckQuietStartup(){
        string channel="Lunaflix.Player."+Guid.NewGuid().ToString("N");
        using(var player=new Player(channel,null,null,null,false,false,false,"und",true))
        using(var ready=EventWaitHandle.OpenExisting(PlayerSignals.Ready(channel))){
            Check(!ready.WaitOne(0),"wait for video before restoring MPC");
            Check(FindWindowEx(new IntPtr(-3),IntPtr.Zero,null,channel)!=IntPtr.Zero,"receiver available before playback");
            uint pid=(uint)Process.GetCurrentProcess().Id;
            IntPtr h=IntPtr.Zero;
            while((h=FindWindowEx(IntPtr.Zero,h,null,"Lunaflix"))!=IntPtr.Zero){
                uint owner;GetWindowThreadProcessId(h,out owner);
                Check(owner!=pid,"manual startup must not cover the library");
            }
        }
    }
    [STAThread] static int Main(string[] args) {
        try {
            if(args.Length==1 && args[0]=="--test-player")return TestPlayer();
            CheckQuietStartup();
            if(args.Length==2)CheckPreviews(args[0],args[1]);
            var clicks=new PlayerMouse.Clicks();
            Check(!clicks.Down(true,100,50,50) && !clicks.Up(),"pass the first click to MPC");
            Check(clicks.Down(true,120,50,50) && clicks.Up(),"filter only the second click on the video");
            Check(!clicks.Down(true,10000,50,50) && !clicks.Up(),"allow separate clicks");
            Check(!clicks.Down(true,10010,250,110) && !clicks.Up(),"allow a click at another position");
            Check(!clicks.Down(false,10020,250,110) && !clicks.Up(),"leave other windows and buttons alone");
            Check(!clicks.Down(true,10030,250,110) && !clicks.Up(),"do not count clicks from other windows");
            CheckRepeat();
            CheckAudio();
            CheckSubtitles();
            CheckDuplicateTracks();
            CheckAutomaticSubtitles();
            CheckRtxPause();
            CheckMoonlight();
            CheckDualControls();
            CheckBlackScreen();
            CheckPlayerBlackScreen();
            var startup=new Player.Startup();
            Check(!startup.Ready(200,false,false,0),"the player window can still show a logo");
            Check(!startup.Ready(350,true,false,0),"loading a first frame does not show movement");
            Check(!startup.Ready(400,true,false,621),"a resume seek is not proof of playback");
            Check(!startup.Ready(450,true,false,621),"a stalled renderer stays covered");
            Check(startup.Ready(500,true,false,621.05),"reveal moving video");
            Check(!startup.Ready(520,false,false,null),"unloading discards a stale sample");
            Check(!startup.Ready(550,true,true,890),"a new title has its own startup");
            Check(startup.Ready(900,true,true,890),"a paused first frame is visible");
            Check(startup.Ready(2600,true,false,null),"unavailable position cannot strand the user");
            Check(startup.Ready(10000,false,false,null),"a failed launch eventually exposes errors");
            Check(Player.EpisodeElapsed(7000,20000,false,false)==7000,"hidden prompt holds the countdown");
            Check(Player.EpisodeElapsed(7000,50,true,true)==7000,"pause holds the countdown");
            Check(Player.EpisodeElapsed(7000,50,true,false)==7050,"visible playing prompt advances");
            Check(Player.EpisodeElapsed(7000,20000,true,false)==7150,"a stall cannot consume the countdown");
            using(var session=new MpcSession("Lunaflix.Tests."+Guid.NewGuid())){
                session.Apply(0x50000003,@"A \| B|||C:\film.mkv|7300");
                session.Apply(0x50000002,"1");
                session.Apply(0x50000007,"121,25");
                Check(session.Loaded && session.Paused && session.Duration==7300,"metadata and pause");
                Check(session.FileLabel==@"C:\film.mkv" && session.Seconds==121.25,"position and path");
                session.Apply(0x50000008,"3661.500");
                session.Apply(0x50000004,@"English \| SDH|Deutsch|-1");
                session.Apply(0x50000005,"Original|Commentary|1");
                Check(session.Sound.Selected==1 && session.Captions.Selected==-1,"active tracks");
                Check(session.Captions.Names[0]=="English | SDH","track escaping");

                session.Apply(0x50000004,"English|English|-1");
                var streamed=new PlayerView(session,"Moonlight","03060c-080f1c-7fa5d8-extra",true);
                streamed.Update();
                Move(streamed,RemoteKey.Down,"Toggle");
                Move(streamed,RemoteKey.Right,"Rewind");
                Move(streamed,RemoteKey.Right,"Forward");
                Move(streamed,RemoteKey.Right,"Settings");
                streamed.Navigate(RemoteKey.OK);
                Check(streamed.Interacting&&((Button)streamed.Root.FindName("Advanced")).Visibility==Visibility.Collapsed,
                    "Moonlight keeps the audio and subtitle picker without opening a focus-stealing desktop dialog");
                Check(((StackPanel)streamed.Root.FindName("AudioList")).Children.Count==2,"Moonlight audio choices");
                var captions=(StackPanel)streamed.Root.FindName("SubtitleList");
                Check(System.Windows.Automation.AutomationProperties.GetName(captions.Children[2])=="English (2)",
                    "the second identically named subtitle is distinguishable in the picker");
                Move(streamed,RemoteKey.Down,"Settings");
                Check(!streamed.Interacting,"Moonlight can leave the bottom of the track list");
                var pointer=new PlayerView(session,"Local");
                pointer.Update();
                Move(pointer,RemoteKey.Down,"Toggle");
                foreach(string control in new[]{"Rewind","Forward","Settings"}){
                    pointer.Pointer(false);
                    Move(pointer,RemoteKey.Right,control);
                }
                pointer.Pointer(false);
                pointer.Navigate(RemoteKey.OK);
                Check(pointer.Interacting,"pointer motion during keyboard navigation keeps the audio menu reachable");
                pointer.Pointer();
                Check(pointer.Selected==null,"a click takes control immediately");
                var view=new PlayerView(session,"A | B","03060c-080f1c-7fa5d8-extra");
                var root=view.Root;
                Check(root.FindName("Volume")==null && root.FindName("Mute")==null,"soundbar controls volume");
                var digits=((System.Windows.Media.Geometry)root.Resources["Ten"]).Bounds;
                foreach(var id in new[]{"Rewind","Forward"}){
                    var icon=(Canvas)((Button)root.FindName(id)).Content;
                    Check(Math.Abs(digits.Left+digits.Width/2-icon.Width/2)<.01 &&
                          Math.Abs(digits.Top+digits.Height/2-icon.Height/2)<.01,"centered 10 on "+id);
                }
                view.Update();
                var size=new Size(root.Width,root.Height);
                root.Measure(size);root.Arrange(new Rect(size));
                CheckPointers(root);
                var progress=(SolidColorBrush)((Border)root.FindName("Played")).Background;
                Check(progress.Color==Color.FromRgb(127,165,216),"themed timeline");
                var panel=(SolidColorBrush)((Border)root.FindName("Panel")).Background;
                Check(panel.Color==Color.FromRgb(8,15,28) && panel.Opacity<1,"translucent themed surface");
                Check(((TextBlock)root.FindName("Title")).FontSize>30,"extra large TV text");
                Check(((TextBlock)root.FindName("Elapsed")).Text=="1:01:01","seek display");
                Check(((TextBlock)root.FindName("Total")).Text=="2:01:40","duration display");
                Check((string)((Button)root.FindName("Toggle")).Tag=="Play","paused action");
                Check(root.FindName("Exit")==null,"no exit fullscreen button");
                Check(PlayerRemote.Keyboard(13)==RemoteKey.OK && PlayerRemote.Gamepad(0x1000)==RemoteKey.OK,"both OK paths");
                Check(PlayerRemote.Keyboard(166)==RemoteKey.Back && PlayerRemote.Gamepad(0x2000)==RemoteKey.Back,"back");
                Check(Player.IdleDelay(false,true)<500 && Player.IdleDelay(true,false)>3000,"quick resume fade, longer pause");
                int toggles=0,returns=0;
                ((Button)root.FindName("Toggle")).Click+=delegate{toggles++;};
                ((Button)root.FindName("Back")).Click+=delegate{returns++;};
                view.Navigate(RemoteKey.OK);
                Check(toggles==1,"direct OK toggles playback");
                Move(view,PlayerRemote.Keyboard(38),"Back");
                view.Navigate(PlayerRemote.Gamepad(0x1000));
                Check(returns==1 && toggles==1,"OK returns to the library on Back");
                Move(view,PlayerRemote.Gamepad(2),"Toggle");
                var button=(Button)view.Selected;
                var mark=(Border)button.Template.FindName("Selection",button);
                Check(mark.Visibility==Visibility.Visible && mark.Height<=3 && mark.Background==progress,"subtle accent underline");
                Check(((Border)root.FindName("Hint")).Visibility!=Visibility.Visible,"no tooltip on focused Play");
                Move(view,RemoteKey.Up,"Seek");
                Move(view,PlayerRemote.Gamepad(8),"Seek");
                At(view,"1:01:11");
                view.Update(); // The player has not yet reported the new frame.
                Move(view,RemoteKey.Right,"Seek");
                At(view,"1:01:21");
                Move(view,RemoteKey.Left,"Seek");
                At(view,"1:01:11");
                session.Apply(0x50000008,"3671.500");
                view.Navigate(RemoteKey.Right,1500);At(view,"1:01:31");
                view.Navigate(RemoteKey.Right,3000);At(view,"1:02:01");
                view.Navigate(RemoteKey.Right,6000);At(view,"1:03:01");
                view.Navigate(RemoteKey.Right,60000);At(view,"1:04:01");
                view.Navigate(RemoteKey.Left);At(view,"1:03:51");
                view.Navigate(RemoteKey.Left,6000);At(view,"1:02:51");
                Move(view,RemoteKey.OK,"Seek");
                Check(toggles==2,"OK on the timeline toggles playback");
                Move(view,RemoteKey.Up,"Back");
                Move(view,RemoteKey.Down,"Toggle");
                Move(view,RemoteKey.Right,"Rewind");
                Move(view,RemoteKey.Right,"Forward");
                Move(view,RemoteKey.Right,"Settings");
                int blanks=0;
                view.BlackScreenRequested+=delegate{blanks++;};
                Move(view,PlayerRemote.Gamepad(8),"BlackScreen");
                Check(((TextBlock)root.FindName("SettingsHint")).Text=="Black screen","remote action label");
                view.Navigate(PlayerRemote.Gamepad(0x1000));
                Check(blanks==1&&toggles==2&&returns==1,"LG OK selects Black screen without toggling playback or leaving");
                Move(view,RemoteKey.Left,"Settings");
                view.Navigate(RemoteKey.OK);
                Check(view.Interacting && ((StackPanel)root.FindName("SubtitleList")).Children.Count==3,"include Off");
                Check(((StackPanel)root.FindName("AudioList")).Children.Count==2,"audio choices");
                Check(view.Selected==((StackPanel)root.FindName("AudioList")).Children[1],"start on active audio");
                Check(view.Selected.Cursor==root.Resources["paw-point"],"track buttons share the pointing paw");
                view.Navigate(RemoteKey.Right);
                Check(view.Selected==((StackPanel)root.FindName("SubtitleList")).Children[0],"active subtitle Off");
                view.Navigate(RemoteKey.Down);
                view.Navigate(RemoteKey.Down);
                Move(view,RemoteKey.Down,"Advanced");
                view.Navigate(RemoteKey.Up);
                Move(view,RemoteKey.OK,"Settings");
                Check(!view.Interacting,"close after choosing subtitles");
                view.Navigate(RemoteKey.OK);
                Move(view,RemoteKey.Back,"Settings");
                Move(view,RemoteKey.Left,"Forward");
                view.Reset();
                Check(!view.Interacting && view.Selected==null,"hidden controls forget focus");
                // Windows passes clicks through fully transparent pixels of a
                // layered window. Check the actual image after closing tracks.
                root.UpdateLayout();
                var snapshot=new RenderTargetBitmap((int)root.Width,(int)root.Height,96,96,PixelFormats.Pbgra32);
                snapshot.Render(root);
                CheckControlFades(snapshot);
                byte[] pixel=new byte[4];
                snapshot.CopyPixels(new Int32Rect((int)root.Width/2,(int)root.Height/2,1,1),pixel,4,0);
                Check(pixel[3]==1,"picture retains the overlay cursor with the minimum nonzero opacity");
                session.Apply(0x50000007,"7299");
                Move(view,RemoteKey.Right,"Seek");
                At(view,"2:01:40");
                view.Update();
                At(view,"2:01:40");
                session.Apply(0x50000008,"7300");
                Move(view,RemoteKey.Back,"Toggle");
                view.Update();
                Check(((TextBlock)root.FindName("Elapsed")).Text=="2:01:40","Back leaves the new position intact");
                session.Apply(0x50000007,"2");
                Move(view,RemoteKey.Up,"Seek");
                view.Navigate(RemoteKey.Left,9000);At(view,"0:00");
                Move(view,RemoteKey.Down,"Toggle");
                session.Apply(0x50000003,"|||stream|0");
                view.Update();
                foreach(string id in new[]{"Rewind","Forward","Seek"})
                    Check(((FrameworkElement)root.FindName(id)).Cursor==root.Resources["paw-unavailable"],"unavailable pointer on "+id);
                Move(view,RemoteKey.Right,"Settings");
                Move(view,RemoteKey.Left,"Toggle");
                Move(view,RemoteKey.Up,"Back");
                session.Apply(0x50000001,"3");
                Check(!session.Loaded && session.Duration==0 && session.Sound.Names.Length==0,"discard stale state");
                Check(MpcSession.Tracks.Parse("-1").Names.Length==0 && MpcSession.Tracks.Parse("-2").Names.Length==0,"empty tracks");
                Check(MpcSession.Tracks.Parse("English").Names.Length==1,"off with no index");
            }
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e);return 1;}
    }
}
