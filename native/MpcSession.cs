using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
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
        // MPC-BE puts the language before the title and technical details.
        // "Italian, English commentary" must not match an English soundtrack.
        static Dictionary<string,string> LanguageNames(){
            var names=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            foreach(var culture in CultureInfo.GetCultures(CultureTypes.NeutralCultures)){
                string code=culture.TwoLetterISOLanguageName;
                if(code=="iv")continue;
                foreach(var name in new[]{code,culture.ThreeLetterISOLanguageName,culture.EnglishName,culture.NativeName,culture.DisplayName})
                    names[name]=code;
            }
            names["Englisch"]="en";names["ger"]="de";names["fre"]="fr";names["chi"]="zh";
            return names;
        }
        static readonly Lazy<Dictionary<string,string>> Languages=new Lazy<Dictionary<string,string>>(LanguageNames);
        static string LanguageName(string label){
            string name=label.TrimStart(' ','[','('),code;
            var prefix=Regex.Match(name,@"^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*").Value;
            return Languages.Value.TryGetValue(prefix,out code)||Languages.Value.TryGetValue(prefix.Split(' ')[0],out code)?code:null;
        }
        internal string Language(int index){
            return index>=0&&index<Names.Length?LanguageName(Names[index]):null;
        }
        internal string SubtitleLanguage(int index){
            if(index==-1)return "off";
            if(index<0||index>=Names.Length)return null;
            // Sidecars appear as "Movie.en.srt [English]". A word in the
            // movie title must never be mistaken for the track language.
            var sidecar=Regex.Match(Names[index],@"\.(?:srt|vtt|ssa|ass|sub|idx|sup|smi)(?:\s+\[([^\]]+)\]|$)",RegexOptions.IgnoreCase);
            return sidecar.Success?LanguageName(sidecar.Groups[1].Value):Language(index);
        }
        // "en.2.3" means the second of three English tracks in this file.
        // Count even identical labels, without relying on absolute MPC indexes.
        internal string Choice(bool audio){
            Func<int,string> language=audio?(Func<int,string>)Language:SubtitleLanguage;
            string code=language(Selected);
            if(code==null||code=="off")return code;
            int number=0,count=0;
            for(int i=0;i<Names.Length;i++){
                if(language(i)!=code)continue;
                count++;
                if(i==Selected)number=count;
            }
            return count>1?string.Format(CultureInfo.InvariantCulture,"{0}.{1}.{2}",code,number,count):code;
        }
        int ExactTrack(ref string preferred,Func<int,string> language){
            if(string.IsNullOrEmpty(preferred))return -1;
            var parts=preferred.Split('.');
            preferred=parts[0];
            int number,count;
            if(parts.Length!=3||!int.TryParse(parts[1],out number)||!int.TryParse(parts[2],out count))return -1;
            int found=-1,matches=0;
            for(int i=0;i<Names.Length;i++){
                if(language(i)==preferred&&++matches==number)found=i;
            }
            // Added/removed tracks invalidate the number, never the language.
            return matches==count?found:-1;
        }
        internal int? PreferredSubtitle(string preferred){
            if(string.IsNullOrEmpty(preferred)||preferred=="und")return null;
            if(preferred=="off")return -1;
            int exact=ExactTrack(ref preferred,SubtitleLanguage);
            if(exact>=0)return exact;
            // If this file lacks the requested language, leave captions off.
            int best=-1,priority=0;
            for(int i=0;i<Names.Length;i++){
                if(SubtitleLanguage(i)!=preferred)continue;
                int rank=Regex.IsMatch(Names[i],@"\b(forced|erzwungen)\b",RegexOptions.IgnoreCase)?1:2;
                if(rank>priority||(rank==priority&&i==Selected)){best=i;priority=rank;}
            }
            return best;
        }
        internal int PreferredAudio(string original,string preferred=null){
            if(Names.Length<2||Selected<0||Selected>=Names.Length)return -1;
            int exact=ExactTrack(ref preferred,Language);
            if(exact>=0)return exact==Selected?-1:exact;
            int best=Selected,priority=0;
            for(int i=0;i<Names.Length;i++){
                if(Regex.IsMatch(Names[i],@"\b(commentary|kommentar|audiokommentar|audio description|audiodeskription)\b",RegexOptions.IgnoreCase))continue;
                var code=Language(i);
                if(code==null)continue;
                int rank=code==preferred?3:code==original?2:code=="en"||code=="de"?1:0;
                if(rank>priority||(rank==priority&&i==Selected)){best=i;priority=rank;}
            }
            return best==Selected?-1:best;
        }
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
    bool disconnected,positionReceived,audioChosen,subtitleChosen;
    int? subtitleAudioIndex,subtitleBeforeAuto;
    public IntPtr Target { get; private set; }
    public Action<int> Direction {get;set;}
    public Action YieldRequested {get;set;}
    public Action<string> AudioChanged {get;set;}
    public Action<string> SubtitleChanged {get;set;}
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
        if(packet.command.ToUInt64()==0x50000009 && sender==Target && packet.size==0){
            Apply(0x50000009,"");
            handled=true;
            return new IntPtr(1);
        }
        if(packet.size<2 || packet.size>1048576 || packet.size%2!=0 || packet.text==IntPtr.Zero)return IntPtr.Zero;
        var command=packet.command.ToUInt64();
        if(Target==IntPtr.Zero && command==Connect)Attach(sender);
        if(sender!=Target)return IntPtr.Zero;
        Apply(command,Marshal.PtrToStringUni(packet.text,packet.size/2-1));
        handled=true;
        return new IntPtr(1);
    }
    public event Action EndReached;
    internal event Action PlaybackTransition;
    internal void Apply(ulong command,string value) {
        // A quick pause/resume or seek can fall entirely between two UI ticks.
        if(PlaybackTransition!=null && (command==Seeked||command==LoadState||
            (command==PlayMode&&value!=playMode)))PlaybackTransition();
        switch(command) {
            case 0x50000009: if(EndReached!=null)EndReached();break;
            case Disconnect: disconnected=true;CancelYield();break;
            case LoadState:
                if(value!="2"){
                    playMode=null;CancelYield();
                    Loaded=false; Duration=0; Seconds=0;
                    Sound=new Tracks(); Captions=new Tracks();audioChosen=subtitleChosen=false;
                    subtitleAudioIndex=subtitleBeforeAuto=null;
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
            case Audio:
                var before=Sound;
                Sound=Tracks.Parse(value);
                if(audioChosen&&before.Selected!=Sound.Selected&&before.Names.Length==Sound.Names.Length)ReportAudio();
                break;
            case Subtitles:
                var previous=Captions;
                Captions=Tracks.Parse(value);
                if(subtitleChosen&&previous.Selected!=Captions.Selected&&Captions.Names.Length>0&&
                   previous.Names.Length==Captions.Names.Length)ReportSubtitle();
                break;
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
    // Consume the initial audio notification once, outside the synchronous
    // WM_COPYDATA reply. Later menu refreshes must respect manual changes.
    internal int InitialAudio(string original,string preferred=null){
        if(!Loaded||audioChosen||Sound.Selected<0||Sound.Selected>=Sound.Names.Length)return -1;
        int index=Sound.PreferredAudio(original,preferred);
        if(index>=0){
            Send(SetAudio,index.ToString(CultureInfo.InvariantCulture));
            // Establish the actual baseline before observing manual switches.
            Send(GetAudio);
        }
        audioChosen=true;
        return index;
    }
    internal int? UpdateSubtitles(string preferred){
        if(!Loaded||Captions.Names.Length==0)return null;
        // Only automatic subtitles follow later audio switches. Explicit Off
        // and a viewer's own track selection both take precedence.
        if(subtitleChosen&&(!subtitleAudioIndex.HasValue||subtitleAudioIndex.Value==Sound.Selected))return null;
        int? index=Captions.PreferredSubtitle(preferred);
        if(!index.HasValue){
            subtitleAudioIndex=Sound.Selected;
            var audio=Sound.Language(Sound.Selected);
            if(audio!=null&&audio!="en"&&audio!="de"){
                int? english=Captions.PreferredSubtitle("en");
                if(english>=0&&english!=Captions.Selected){
                    if(!subtitleBeforeAuto.HasValue)subtitleBeforeAuto=Captions.Selected;
                    index=english;
                }
            }else{
                // Undo only a change made by this rule.
                index=subtitleBeforeAuto;
                subtitleBeforeAuto=null;
            }
        }
        if(index.HasValue&&index.Value!=Captions.Selected){
            subtitleChosen=false;
            Send(SetSubtitle,index.Value.ToString(CultureInfo.InvariantCulture));
            Send(GetSubtitles);
        }
        // Ignore automatic selection, including a missing-language fallback.
        subtitleChosen=true;
        return index;
    }
    void ReportAudio(){
        var choice=Sound.Choice(true);
        if(choice!=null&&AudioChanged!=null)AudioChanged(choice);
    }
    void ReportSubtitle(){
        subtitleAudioIndex=subtitleBeforeAuto=null;
        var choice=Captions.Choice(false);
        if(choice!=null&&SubtitleChanged!=null)SubtitleChanged(choice);
    }
    public void CheckTracks(){
        if(!Loaded)return;
        if(audioChosen&&Sound.Names.Length>1)Send(GetAudio);
        // A single subtitle track can still be toggled on or off.
        if(Captions.Names.Length>0)Send(GetSubtitles);
    }
    public void SelectTrack(bool audio,int index) {
        // An explicit choice counts even when the player already had it
        // selected. Suppress duplicate notifications during the round trip.
        if(audio){
            audioChosen=false;
            Send(SetAudio,index.ToString(CultureInfo.InvariantCulture));
            if(AudioChanged!=null)Send(GetAudio);
            audioChosen=true;
            if(Sound.Selected==index)ReportAudio();
            return;
        }
        subtitleChosen=false;
        Send(SetSubtitle,index.ToString(CultureInfo.InvariantCulture));
        Send(GetSubtitles);
        subtitleChosen=true;
        if(Captions.Selected==index)ReportSubtitle();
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
