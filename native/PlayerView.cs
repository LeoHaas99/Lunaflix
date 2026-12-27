using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

internal sealed class PlayerView {
    readonly MpcSession player;
    public readonly Grid Root;
    readonly Grid seek;
    readonly Border hint,panel,played,preview,thumbnail;
    PlayerPreview previews;
    double hintX,frameX;
    readonly TextBlock hintText,elapsed;
    readonly Ellipse head,seekFocus;
    readonly Button toggle,settings,blackScreen,back,advanced;
    readonly Button[] row;
    readonly StackPanel[] columns;
    FrameworkElement selected;
    int column;
    readonly Stopwatch seekAge=new Stopwatch();
    double requestedPosition;
    internal FrameworkElement Selected {get{return selected;}}
    internal bool OnTimeline {get{return selected==seek;}}
    readonly string title;
    double textScale;
    string initialFile;
    public bool Interacting { get { return panel.Visibility==Visibility.Visible || seek.IsMouseCaptured ||
        (selected==null && seek.IsMouseOver && hint.Visibility==Visibility.Visible); } }
    public event Action Activity;
    public event Action BlackScreenRequested;
    T Part<T>(string name) where T:FrameworkElement { return (T)Root.FindName(name); }

    public PlayerView(MpcSession session,string label,string style=null,bool streamed=false) {
        player=session;
        title=label;
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Player.xaml"))
            Root=(Grid)XamlReader.Load(stream);
        ApplyStyle(style);
        seek=Part<Grid>("Seek");
        panel=Part<Border>("Panel"); hint=Part<Border>("Hint");
        thumbnail=Part<Border>("Thumbnail");
        hintText=Part<TextBlock>("HintText"); elapsed=Part<TextBlock>("Elapsed");
        played=Part<Border>("Played");preview=Part<Border>("Preview");head=Part<Ellipse>("Head");
        seekFocus=Part<Ellipse>("SeekFocus");

        back=ButtonFor("Back",player.Back);
        toggle=ButtonFor("Toggle",delegate{player.Post(MpcSession.PlayPause);});
        var rewind=ButtonFor("Rewind",delegate{Skip(-10);});
        var forward=ButtonFor("Forward",delegate{Skip(10);});
        settings=ButtonFor("Settings",ToggleTracks);
        blackScreen=ButtonFor("BlackScreen",delegate{if(BlackScreenRequested!=null)BlackScreenRequested();});
        row=new[]{toggle,rewind,forward,settings,blackScreen};
        columns=new[]{Part<StackPanel>("AudioList"),Part<StackPanel>("SubtitleList")};
        advanced=Part<Button>("Advanced");
        // A native settings dialog would steal keyboard focus from the LG.
        if(streamed)advanced.Visibility=Visibility.Collapsed;
        advanced.Click+=delegate{CloseTracks();player.Post(MpcSession.Options);};
        BindTimeline();
        Root.PreviewMouseDown+=delegate(object sender,MouseButtonEventArgs e){
            Pointer();
            Wake();
            if(panel.Visibility==Visibility.Visible && !panel.IsMouseOver && !settings.IsMouseOver){
                CloseTracks();e.Handled=true;
            }
        };
        Root.MouseLeftButtonDown+=delegate(object sender,MouseButtonEventArgs e){
            if(!panel.IsMouseOver && e.ClickCount==1)player.Post(MpcSession.PlayPause);
        };
        Root.MouseRightButtonDown+=delegate{CloseTracks();player.Post(MpcSession.PlayerMenu);};
    }
    public void EpisodeActions(Action accept,Action cancel){
        Part<Button>("EpisodeAction").Click+=delegate{accept();};
        Part<Button>("EpisodeCancel").Click+=delegate{cancel();};
    }
    public void ShowEpisode(string caption,bool alone){
        var card=Part<Border>("EpisodeCard");
        card.Visibility=caption==null||Interacting?Visibility.Collapsed:Visibility.Visible;
        card.Margin=new Thickness(0,0,38,alone?42:152);
        Part<Button>("EpisodeAction").Content=caption;
        Part<Grid>("TopFade").Visibility=Part<Grid>("BottomFade").Visibility=alone?Visibility.Hidden:Visibility.Visible;
    }
    void ApplyStyle(string style) {
        // Only the launcher's three video-safe RGB colors and text size cross
        // the process boundary. Older launchers use the default Forest colors.
        if(style==null || !Regex.IsMatch(style,@"\A([0-9a-fA-F]{6}-){3}(desktop|large|extra)\z"))
            style="101310-191e18-d9ecac-desktop";
        var parts=style.Split('-');
        Color tint=(Color)ColorConverter.ConvertFromString("#"+parts[0]);
        Color surface=(Color)ColorConverter.ConvertFromString("#"+parts[1]);
        Color accent=(Color)ColorConverter.ConvertFromString("#"+parts[2]);
        SetFade(Part<Grid>("TopFade"),tint,.54);
        SetFade(Part<Grid>("BottomFade"),tint,.62);
        var accentBrush=new SolidColorBrush(accent);
        Root.Resources["Accent"]=accentBrush;
        PlayerCursor.Load(Root.Resources,accentBrush);
        Root.Resources["Surface"]=new SolidColorBrush(surface){Opacity=.96};
        Root.Resources["Highlight"]=new SolidColorBrush(accent){Opacity=.19};
        textScale=parts[3]=="extra"?1.25:parts[3]=="large"?1.1:1;
        Root.Resources["TitleSize"]=Math.Round(25*textScale);
        Root.Resources["LabelSize"]=Math.Round(16*textScale);
        Root.Resources["TimeSize"]=Math.Round(18*textScale);
        Root.Resources["TrackSize"]=Math.Round(17*textScale);
        Root.Resources["HeadingSize"]=Math.Round(22*textScale);
    }
    // Dark tints have very few levels after premultiplication. Dither the
    // rounding across a small fixed tile so rows don't form visible bands.
    // Build it once per player so the texture stays still as the video plays.
    static void SetFade(Grid area,Color tint,double peak) {
        const int width=128;
        int height=(int)area.Height*2;
        bool top=area.VerticalAlignment==VerticalAlignment.Top;
        var pixels=new byte[width*height*4];
        var noise=new Random(17);
        for(int y=0;y<height;y++){
            double t=(double)y/(height-1);
            double opacity=peak*t*t*(3-2*t);
            double color=opacity*.28;
            int i=(top?height-1-y:y)*width*4;
            for(int x=0;x<width;x++){
                double d=noise.NextDouble();
                pixels[i++]=(byte)(color*tint.B+d);
                pixels[i++]=(byte)(color*tint.G+d);
                pixels[i++]=(byte)(color*tint.R+d);
                pixels[i++]=(byte)(opacity*255+d);
            }
        }
        var image=BitmapSource.Create(width,height,96,96,PixelFormats.Pbgra32,null,pixels,width*4);
        var brush=new ImageBrush(image){
            TileMode=TileMode.FlipXY,ViewportUnits=BrushMappingMode.Absolute,
            Viewport=new Rect(0,0,width/2,area.Height)
        };
        brush.Freeze();
        area.Background=brush;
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
            if(selected!=null)return;
            if(name=="Back")Part<Border>("BackHint").Visibility=Visibility.Visible;
            else ShowHint((string)b.Tag,b.TranslatePoint(new Point(b.ActualWidth/2,0),Root).X);
        };
        b.MouseLeave+=delegate{
            if(selected!=null)return;
            Part<Border>("BackHint").Visibility=Visibility.Hidden;
            ClearHint();
        };
        return b;
    }
    void ShowHint(string text,double x) {
        if(panel.Visibility==Visibility.Visible)return;
        hintText.Text=text;
        hint.Visibility=Visibility.Visible;
        hintX=x;
        if(thumbnail.Visibility==Visibility.Visible && Math.Abs(hintX-frameX)>thumbnail.Width/2)
            thumbnail.Visibility=Visibility.Collapsed;
        PositionHint();
    }
    void PositionHint() {
        hint.Margin=new Thickness(0,0,0,128);
        hint.Measure(new Size(Root.Width,Root.Height));
        double width=hint.DesiredSize.Width;
        hint.Margin=new Thickness(Math.Max(24,Math.Min(Root.Width-width-24,hintX-width/2)),0,0,128);
    }
    public void EnablePreviews(PlayerPreview source) {
        previews=source;
        source.Ready+=ShowFrame;
    }
    void RequestFrame(double seconds) {
        if(previews!=null && player.FileLabel==initialFile && panel.Visibility!=Visibility.Visible)
            previews.Request(seconds,player.Duration);
    }
    void ShowFrame(BitmapSource frame) {
        if(hint.Visibility!=Visibility.Visible || player.FileLabel!=initialFile)return;
        if(frame!=null){
            frameX=hintX;
            double scale=Math.Min(224.0/frame.PixelWidth,140.0/frame.PixelHeight);
            thumbnail.Width=Math.Round(frame.PixelWidth*scale);
            thumbnail.Height=Math.Round(frame.PixelHeight*scale);
            thumbnail.Background=new ImageBrush(frame);
        }else thumbnail.Background=null;
        thumbnail.Visibility=Show(frame!=null);
        PositionHint();
    }
    static string Time(double seconds) {
        int s=(int)Math.Max(0,seconds);
        return s>=3600?string.Format("{0}:{1:00}:{2:00}",s/3600,s/60%60,s%60):
                       string.Format("{0}:{1:00}",s/60,s%60);
    }
    void Skip(int delta) {
        if(player.ReadPosition())player.Seek(player.Seconds+delta);
    }
    double CurrentPosition() {
        // MPC can still report the previous frame while it decodes a seek.
        // Stack rapid steps on the position already sent, then let playback
        // take over once it catches up or the short grace period expires.
        if(seekAge.IsRunning && seekAge.ElapsedMilliseconds<750 &&
           Math.Abs(requestedPosition-player.Seconds)>.5)return requestedPosition;
        seekAge.Reset();
        return player.Seconds;
    }
    void StepTimeline(int direction,long heldMilliseconds) {
        if(player.Duration<=0)return;
        int step=heldMilliseconds>=6000?60:heldMilliseconds>=3000?30:heldMilliseconds>=1500?20:10;
        double current=CurrentPosition();
        double destination=Math.Max(0,Math.Min(player.Duration,current+direction*step));
        if(destination==current)return;
        requestedPosition=destination;
        seekAge.Restart();
        player.Seek(destination);
        SetProgress(destination);
        ShowSeekFocus(destination);
        RequestFrame(destination);
    }

    public void Update() {
        if(initialFile==null)initialFile=player.FileLabel;
        string name=title;
        if(initialFile!=player.FileLabel && !string.IsNullOrWhiteSpace(player.FileLabel)){
            name=player.FileLabel.Substring(player.FileLabel.LastIndexOf('\\')+1);
            if(previews!=null){previews.Dispose();previews=null;ClearHint();}
        }
        Part<TextBlock>("Title").Text=name;
        Part<Path>("Play").Visibility=Show(player.Paused);
        Part<Path>("Pause").Visibility=Show(!player.Paused);
        Label(toggle,player.Paused?"Play":"Pause");
        seek.IsEnabled=row[1].IsEnabled=row[2].IsEnabled=player.Duration>0;
        Part<TextBlock>("Total").Text=player.Duration>0?Time(player.Duration):"--:--";
        double position=CurrentPosition();
        if(!seek.IsMouseCaptured)SetProgress(position);
        if(OnTimeline)ShowSeekFocus(position);
        if(selected==null && toggle.IsMouseOver)hintText.Text=(string)toggle.Tag;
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
        seek.MouseEnter+=delegate(object sender,MouseEventArgs e){if(selected==null)PreviewSeek(e);};
        seek.MouseMove+=delegate(object sender,MouseEventArgs e){if(selected==null)PreviewSeek(e);};
        seek.MouseLeftButtonUp+=delegate(object sender,MouseButtonEventArgs e){
            if(!seek.IsMouseCaptured)return;
            player.Seek(Fraction(e)*player.Duration);
            seek.ReleaseMouseCapture();
            Wake();
        };
        seek.LostMouseCapture+=delegate{if(!seek.IsMouseOver)ClearHint();};
        seek.MouseLeave+=delegate{if(selected==null && !seek.IsMouseCaptured)ClearHint();};
    }
    double Fraction(MouseEventArgs e) {
        return seek.ActualWidth>0?Math.Max(0,Math.Min(1,e.GetPosition(seek).X/seek.ActualWidth)):0;
    }
    void PreviewSeek(MouseEventArgs e) {
        PreviewAt(Fraction(e));
    }
    internal void PreviewAt(double fraction) {
        double seconds=fraction*player.Duration;
        if(seek.IsMouseCaptured)SetProgress(seconds);
        played.Height=Part<Border>("Rail").Height=7;
        preview.Width=fraction*seek.ActualWidth;
        ShowHint(Time(seconds),36+preview.Width);
        RequestFrame(seconds);
    }
    void ClearHint() {
        if(previews!=null)previews.Clear();
        thumbnail.Background=null;
        thumbnail.Visibility=Visibility.Collapsed;
        hint.Visibility=Visibility.Hidden;
        preview.Width=0;
        played.Height=Part<Border>("Rail").Height=5;
    }
    public void Reset() {
        if(seek.IsMouseCaptured)seek.ReleaseMouseCapture();
        Select(null);
        CloseTracks();
    }
    void CloseTracks() {
        panel.Visibility=Visibility.Collapsed;
        if(selected!=null)Select(settings);
    }
    void ToggleTracks() {
        if(panel.Visibility==Visibility.Visible){CloseTracks();return;}
        ClearHint();
        player.RefreshTracks();
        FillTracks(true,player.Sound);
        FillTracks(false,player.Captions);
        panel.Visibility=Visibility.Visible;
        if(selected!=null)SelectColumn(0);
    }
    void FillTracks(bool audio,MpcSession.Tracks tracks) {
        string kind=audio?"Audio":"Subtitle";
        var list=Part<StackPanel>(kind+"List");
        list.Children.Clear();
        Part<ScrollViewer>(kind+"Scroll").ScrollToHome();
        if(!audio)AddRow(list,"Off",tracks.Selected==-1,delegate{player.SelectTrack(false,-1);});
        var seen=new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);
        for(int i=0;i<tracks.Names.Length;i++){
            int index=i;
            string name=tracks.Names[i].Trim();
            if(name=="")name=kind+" "+(index+1);
            int count;
            seen.TryGetValue(name,out count);
            seen[name]=++count;
            if(count>1)name+=" ("+count+")";
            AddRow(list,name,index==tracks.Selected,delegate{player.SelectTrack(audio,index);});
        }
        if(tracks.Names.Length==0 || tracks.Selected>=tracks.Names.Length){
            if(advanced.Visibility==Visibility.Collapsed){
                if(audio)AddRow(list,"Default audio",true,delegate{});
            }else AddRow(list,audio?"Audio options…":"Subtitle options…",false,
                   delegate{player.Post(audio?MpcSession.AudioMenu:MpcSession.SubtitleMenu);});
        }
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
            FontSize=Math.Round(14*textScale),Opacity=.72,Margin=new Thickness(0,3,0,0)});
        if(selected) {
            name.FontWeight=FontWeights.SemiBold;name.Foreground=Brushes.White;
            row.Children.Add(new Path{Data=Geometry.Parse("M1,8 L7,14 18,2"),Stroke=(Brush)Root.Resources["Accent"],
                StrokeThickness=2.5,VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Left});
        }
        row.Children.Add(lines);
        var button=new Button{Content=row,Style=(Style)Root.FindResource("Track")};
        AutomationProperties.SetName(button,text);
        button.Click+=delegate{action();CloseTracks();Wake();};
        list.Children.Add(button);
    }

    // Remote focus is drawn by the overlay. Windows focus stays in MPC so
    // media keys, the red button and native dialogs continue to work.
    public void Pointer(bool takeFocus=true) {
        if(!takeFocus||selected==null)return;
        Select(null);
        if(seek.IsMouseOver && seek.ActualWidth>0)
            PreviewAt(Math.Max(0,Math.Min(1,Mouse.GetPosition(seek).X/seek.ActualWidth)));
    }
    void Select(FrameworkElement next) {
        if(selected!=null)Selector.SetIsSelected(selected,false);
        selected=next;
        if(next==null)seekAge.Reset();
        ClearHint();
        seekFocus.Visibility=Visibility.Hidden;
        Part<Border>("BackHint").Visibility=Show(next==back);
        var hint=Part<TextBlock>("SettingsHint");
        hint.Visibility=Show(next==settings || next==blackScreen);
        if(hint.Visibility==Visibility.Visible)hint.Text=(string)((Button)next).Tag;
        if(next==null)return;
        if(next==seek){ShowSeekFocus(CurrentPosition());return;}
        Selector.SetIsSelected(next,true);
        if(panel.Visibility==Visibility.Visible){
            Root.UpdateLayout();
            next.BringIntoView();
        }
    }
    void ShowSeekFocus(double seconds) {
        double x=(Root.Width-72)*Math.Min(1,seconds/Math.Max(1,player.Duration));
        played.Height=Part<Border>("Rail").Height=6;
        seekFocus.Visibility=Visibility.Visible;
        seekFocus.RenderTransform=new TranslateTransform(x-seekFocus.Width/2,0);
        ShowHint(Time(seconds),36+x);
    }
    void SelectColumn(int index) {
        column=index;
        var items=columns[column].Children;
        int current=column==0?player.Sound.Selected:player.Captions.Selected+1;
        Select((Button)items[Math.Max(0,Math.Min(current,items.Count-1))]);
    }
    static void Activate(Button button) {
        if(button.IsEnabled)button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
    }
    void NavigateTracks(RemoteKey key) {
        if(key==RemoteKey.Back){CloseTracks();return;}
        if(selected==null){SelectColumn(key==RemoteKey.Right?1:0);return;}
        if(key==RemoteKey.OK){Activate((Button)selected);return;}
        if(key==RemoteKey.Left || key==RemoteKey.Right){
            int next=key==RemoteKey.Left?0:1;
            if(next!=column || selected==advanced)SelectColumn(next);
            return;
        }
        var items=columns[column].Children;
        if(selected==advanced){
            if(key==RemoteKey.Down)CloseTracks();
            else Select((Button)items[items.Count-1]);
            return;
        }
        int i=items.IndexOf(selected)+(key==RemoteKey.Up?-1:1);
        if(i>=items.Count&&advanced.Visibility==Visibility.Collapsed){CloseTracks();return;}
        Select(i>=items.Count?advanced:(Button)items[Math.Max(0,i)]);
    }
    public void Navigate(RemoteKey key,long heldMilliseconds=0) {
        if(key==RemoteKey.None || seek.IsMouseCaptured)return;
        if(panel.Visibility==Visibility.Visible){NavigateTracks(key);return;}
        if(key==RemoteKey.Back){
            if(selected==seek)Select(toggle);
            else player.Back();
            return;
        }
        if(key==RemoteKey.OK){
            Activate(selected as Button??toggle);
            return;
        }
        if(key==RemoteKey.Down){Select(toggle);return;}
        if(key==RemoteKey.Up){
            Select(selected==null || selected==back || selected==seek || !seek.IsEnabled?(FrameworkElement)back:seek);
            return;
        }
        int direction=key==RemoteKey.Right?1:-1;
        if(selected==null && seek.IsEnabled)Select(seek);
        if(OnTimeline){StepTimeline(direction,heldMilliseconds);return;}
        int index=Array.IndexOf(row,selected as Button);
        do {index+=direction;} while(index>=0 && index<row.Length && !row[index].IsEnabled);
        if(index>=0 && index<row.Length)Select(row[index]);
    }
}
