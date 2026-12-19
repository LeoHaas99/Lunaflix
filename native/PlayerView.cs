using System;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;

internal sealed class PlayerView {
    readonly MpcSession player;
    public readonly Grid Root;
    readonly Grid seek;
    readonly Border hint,panel,played,preview;
    readonly TextBlock hintText,elapsed;
    readonly Ellipse head;
    readonly Button toggle;
    readonly string title;
    string initialFile;
    public bool Interacting { get { return panel.Visibility==Visibility.Visible || seek.IsMouseCaptured; } }
    public event Action Activity;
    T Part<T>(string name) where T:FrameworkElement { return (T)Root.FindName(name); }

    public PlayerView(MpcSession session,string label) {
        player=session;
        title=label;
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Player.xaml"))
            Root=(Grid)XamlReader.Load(stream);
        seek=Part<Grid>("Seek");
        panel=Part<Border>("Panel"); hint=Part<Border>("Hint");
        hintText=Part<TextBlock>("HintText"); elapsed=Part<TextBlock>("Elapsed");
        played=Part<Border>("Played");preview=Part<Border>("Preview");head=Part<Ellipse>("Head");

        ButtonFor("Back",player.Back);
        toggle=ButtonFor("Toggle",delegate{player.Post(MpcSession.PlayPause);});
        ButtonFor("Rewind",delegate{Skip(-10);});
        ButtonFor("Forward",delegate{Skip(10);});
        ButtonFor("Tracks",ToggleTracks);
        ButtonFor("Settings",delegate{player.Post(MpcSession.Options);});
        ButtonFor("Exit",delegate{player.Post(MpcSession.Fullscreen);});
        BindTimeline();
        Root.PreviewMouseDown+=delegate(object sender,MouseButtonEventArgs e){
            Wake();
            if(panel.Visibility==Visibility.Visible && !panel.IsMouseOver && !Part<Button>("Tracks").IsMouseOver){
                CloseTracks();e.Handled=true;
            }
        };
        Root.MouseLeftButtonDown+=delegate{
            if(!panel.IsMouseOver)player.Post(MpcSession.PlayPause);
        };
        Root.MouseRightButtonDown+=delegate{CloseTracks();player.Post(MpcSession.PlayerMenu);};
    }
    void Wake(){if(Activity!=null)Activity();}
    static Visibility Show(bool visible){return visible?Visibility.Visible:Visibility.Collapsed;}
    static void Label(Button b,string label) {
        b.Tag=label;
        AutomationProperties.SetName(b,label);
    }
    Button ButtonFor(string name,Action action) {
        var b=Part<Button>(name);
        Label(b,(string)b.Tag);
        b.Click+=delegate{action();Wake();};
        b.MouseEnter+=delegate{
            if(name=="Back")Part<Border>("BackHint").Visibility=Visibility.Visible;
            else ShowHint((string)b.Tag,b.TranslatePoint(new Point(b.ActualWidth/2,0),Root).X);
        };
        b.MouseLeave+=delegate{
            Part<Border>("BackHint").Visibility=Visibility.Hidden;
            hint.Visibility=Visibility.Hidden;
        };
        return b;
    }
    void ShowHint(string text,double x) {
        if(panel.Visibility==Visibility.Visible)return;
        hintText.Text=text;
        hint.Visibility=Visibility.Visible;
        hint.Margin=new Thickness(0,0,0,128);
        hint.Measure(new Size(Root.Width,Root.Height));
        double width=hint.DesiredSize.Width;
        hint.Margin=new Thickness(Math.Max(24,Math.Min(Root.Width-width-24,x-width/2)),0,0,128);
    }
    static string Time(double seconds) {
        int s=(int)Math.Max(0,seconds);
        return s>=3600?string.Format("{0}:{1:00}:{2:00}",s/3600,s/60%60,s%60):
                       string.Format("{0}:{1:00}",s/60,s%60);
    }
    void Skip(int delta) {
        if(player.ReadPosition())player.Seek(player.Seconds+delta);
    }

    public void Update() {
        if(initialFile==null)initialFile=player.FileLabel;
        string name=title;
        if(initialFile!=player.FileLabel && !string.IsNullOrWhiteSpace(player.FileLabel))
            name=player.FileLabel.Substring(player.FileLabel.LastIndexOf('\\')+1);
        Part<TextBlock>("Title").Text=name;
        Part<Path>("Play").Visibility=Show(player.Paused);
        Part<Path>("Pause").Visibility=Show(!player.Paused);
        Label(toggle,player.Paused?"Play":"Pause");
        seek.IsEnabled=Part<Button>("Rewind").IsEnabled=Part<Button>("Forward").IsEnabled=player.Duration>0;
        Part<TextBlock>("Total").Text=player.Duration>0?Time(player.Duration):"--:--";
        if(!seek.IsMouseCaptured)SetProgress(player.Seconds);
        if(toggle.IsMouseOver)hintText.Text=(string)toggle.Tag;
    }
    void SetProgress(double seconds) {
        elapsed.Text=Time(seconds);
        double ratio=player.Duration>0?Math.Min(1,seconds/player.Duration):0;
        played.Width=ratio*(Root.Width-72);
        head.RenderTransform=new TranslateTransform(played.Width-head.Width/2,0);
    }
    void BindTimeline() {
        seek.MouseLeftButtonDown+=delegate(object sender,MouseButtonEventArgs e){
            e.Handled=true;
            seek.CaptureMouse();
            PreviewSeek(e);
        };
        seek.MouseMove+=delegate(object sender,MouseEventArgs e){PreviewSeek(e);};
        seek.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs e){
            if(!seek.IsMouseCaptured)return;
            player.Seek(Fraction(e)*player.Duration);
            seek.ReleaseMouseCapture();
            Wake();
        };
        seek.LostMouseCapture+=delegate{if(!seek.IsMouseOver)ClearHint();};
        seek.MouseLeave+=delegate{if(!seek.IsMouseCaptured)ClearHint();};
    }
    double Fraction(MouseEventArgs e) {
        return Math.Max(0,Math.Min(1,e.GetPosition(seek).X/seek.ActualWidth));
    }
    void PreviewSeek(MouseEventArgs e) {
        double fraction=Fraction(e);
        double seconds=fraction*player.Duration;
        if(seek.IsMouseCaptured)SetProgress(seconds);
        played.Height=Part<Border>("Rail").Height=7;
        preview.Width=fraction*seek.ActualWidth;
        ShowHint(Time(seconds),36+preview.Width);
    }
    void ClearHint() {
        hint.Visibility=Visibility.Hidden;
        preview.Width=0;
        played.Height=Part<Border>("Rail").Height=5;
    }
    public void Reset() {
        if(seek.IsMouseCaptured)seek.ReleaseMouseCapture();
        CloseTracks();
        ClearHint();
        Part<Border>("BackHint").Visibility=Visibility.Hidden;
    }
    void CloseTracks() {
        panel.Visibility=Visibility.Collapsed;
        Root.Background=null;
    }
    void ToggleTracks() {
        if(panel.Visibility==Visibility.Visible){CloseTracks();return;}
        ClearHint();
        player.RefreshTracks();
        FillTracks(true,player.Sound);
        FillTracks(false,player.Captions);
        panel.Visibility=Visibility.Visible;
        // While the menu is open a click on the picture should only dismiss it.
        Root.Background=new SolidColorBrush(Color.FromArgb(1,0,0,0));
    }
    void FillTracks(bool audio,MpcSession.Tracks tracks) {
        string kind=audio?"Audio":"Subtitle";
        var list=Part<StackPanel>(kind+"List");
        list.Children.Clear();
        Part<ScrollViewer>(kind+"Scroll").ScrollToHome();
        if(!audio)AddRow(list,"Off",tracks.Selected==-1,delegate{player.SelectTrack(false,-1);});
        for(int i=0;i<tracks.Names.Length;i++){
            int index=i;
            string name=tracks.Names[i].Trim();
            if(name=="")name=kind+" "+(index+1);
            AddRow(list,name,index==tracks.Selected,delegate{player.SelectTrack(audio,index);});
        }
        if(tracks.Names.Length==0 || tracks.Selected>=tracks.Names.Length)
            AddRow(list,audio?"Audio options…":"Subtitle options…",false,
                   delegate{player.Post(audio?MpcSession.AudioMenu:MpcSession.SubtitleMenu);});
    }
    void AddRow(StackPanel list,string text,bool selected,Action action) {
        var row=new Grid();
        // Retain codec, channel and commentary details without letting the
        // splitter's technical suffix obscure the language at a glance.
        var parts=Regex.Match(text,@"^(.+?) \(([^()]*\b(?:kHz|chn|bit)\b[^()]*)\)$");
        var lines=new StackPanel{Margin=new Thickness(28,0,0,0)};
        var name=new TextBlock {Text=parts.Success?parts.Groups[1].Value:text,TextWrapping=TextWrapping.Wrap};
        lines.Children.Add(name);
        if(parts.Success)lines.Children.Add(new TextBlock{Text=parts.Groups[2].Value,TextWrapping=TextWrapping.Wrap,
            FontSize=14,Opacity=.72,Margin=new Thickness(0,3,0,0)});
        if(selected) {
            name.FontWeight=FontWeights.SemiBold;name.Foreground=Brushes.White;
            row.Children.Add(new Path{Data=Geometry.Parse("M1,8 L7,14 18,2"),Stroke=Brushes.White,
                StrokeThickness=2.5,VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Left});
        }
        row.Children.Add(lines);
        var button=new Button{Content=row,Style=(Style)Root.FindResource("Track")};
        AutomationProperties.SetName(button,text);
        button.Click+=delegate{action();CloseTracks();Wake();};
        list.Children.Add(button);
    }
}
