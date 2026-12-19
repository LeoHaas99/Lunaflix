using System;
using System.Windows;
using System.Windows.Controls;

internal static class PlayerChecks {
    static void Check(bool ok,string message){if(!ok)throw new Exception(message);}

    [STAThread] static int Main() {
        try {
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

                var view=new PlayerView(session,"A | B");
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
                Check(((TextBlock)root.FindName("Elapsed")).Text=="1:01:01","seek display");
                Check(((TextBlock)root.FindName("Total")).Text=="2:01:40","duration display");
                Check((string)((Button)root.FindName("Toggle")).Tag=="Play","paused action");
                var tracks=(Button)root.FindName("Tracks");
                tracks.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                Check(view.Interacting && ((StackPanel)root.FindName("SubtitleList")).Children.Count==3,"include Off");
                Check(((StackPanel)root.FindName("AudioList")).Children.Count==2,"audio choices");
                view.Reset();
                Check(!view.Interacting,"dismiss picker");
                session.Apply(0x50000001,"3");
                Check(!session.Loaded && session.Duration==0 && session.Sound.Names.Length==0,"discard stale state");
                Check(MpcSession.Tracks.Parse("-1").Names.Length==0 && MpcSession.Tracks.Parse("-2").Names.Length==0,"empty tracks");
                Check(MpcSession.Tracks.Parse("English").Names.Length==1,"off with no index");
            }
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e);return 1;}
    }
}
