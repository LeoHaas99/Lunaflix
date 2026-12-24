using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal sealed class DualPlayer : IDisposable {
    const string Api="libmpv-2.dll";
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern IntPtr mpv_create();
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern int mpv_initialize(IntPtr player);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern void mpv_terminate_destroy(IntPtr player);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern int mpv_set_option_string(IntPtr player,string name,string value);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern IntPtr mpv_get_property_string(IntPtr player,string name);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern IntPtr mpv_wait_event(IntPtr player,double timeout);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern int mpv_command(IntPtr player,IntPtr[] args);
    [DllImport(Api,CallingConvention=CallingConvention.Cdecl)]static extern void mpv_free(IntPtr p);
    IntPtr handle;
    readonly Action<object> send;
    readonly Stopwatch clock=Stopwatch.StartNew();
    long nextSave;
    internal readonly string Room,Ticket;
    internal double Position,Duration;
    internal bool Playing {get{return Duration>0&&Get("pause")=="no";}}
    internal DualPlayer(string room,string ticket,Action<object> output){
        Room=room;Ticket=ticket;send=output;
    }
    internal static string Output(string id){
        const string prefix="{0.0.0.00000000}.";
        Guid guid;
        if(id==null||!id.StartsWith(prefix)||!Guid.TryParseExact(id.Substring(prefix.Length),"B",out guid))
            throw new Exception("Choose a specific Windows audio output.");
        return "wasapi/"+guid.ToString("B");
    }
    void Set(string name,string value){
        if(mpv_set_option_string(handle,name,value)<0)throw new Exception("Unsupported player option: "+name);
    }
    internal string Get(string name){
        if(handle==IntPtr.Zero)return null;
        IntPtr value=mpv_get_property_string(handle,name);
        if(value==IntPtr.Zero)return null;
        try{return Marshal.PtrToStringAnsi(value);}finally{mpv_free(value);}
    }
    void Command(params string[] args){
        var values=new IntPtr[args.Length+1];
        try{
            for(int i=0;i<args.Length;i++){
                var bytes=Encoding.UTF8.GetBytes(args[i]+"\0");
                values[i]=Marshal.AllocHGlobal(bytes.Length);
                Marshal.Copy(bytes,0,values[i],bytes.Length);
            }
            if(mpv_command(handle,values)<0)throw new Exception("The player could not "+args[0]+".");
        }finally{foreach(IntPtr value in values)if(value!=IntPtr.Zero)Marshal.FreeHGlobal(value);}
    }
    internal void Initialize(IntPtr window,string device,int start){
        string output=Output(device);
        handle=mpv_create();
        if(handle==IntPtr.Zero)throw new Exception("Could not open the Dual TV player.");
        // No per-user input.conf, IPC listener, OS media transport, scripts,
        // auto-selected speaker or shared resume file.
        Set("config","no");Set("load-scripts","no");Set("input-default-bindings","no");
        Set("input-vo-keyboard","no");Set("osc","no");Set("save-position-on-quit","no");
        Set("wid",window.ToInt64().ToString(CultureInfo.InvariantCulture));
        Set("vo","gpu-next");Set("gpu-api","d3d11");Set("gpu-context","d3d11");
        Set("target-colorspace-hint","yes");Set("hwdec","d3d11va");
        Set("audio-device",output);Set("ao","wasapi");Set("audio-exclusive","no");
        Set("audio-fallback-to-null","no");Set("keep-open","yes");
        Set("osd-font-size","32");Set("osd-duration","2300");
        Set("start",start.ToString(CultureInfo.InvariantCulture));
        if(mpv_initialize(handle)<0||Get("audio-device")!=output)throw new Exception("Could not reserve the selected audio device.");
    }
    internal void Load(string path){
        if(!Path.IsPathRooted(path)||!File.Exists(path))throw new Exception("Video unavailable.");
        Command("loadfile",path);
    }
    internal void Button(string key){
        if(handle==IntPtr.Zero)return;
        switch(key){
            case "Enter": Command("cycle","pause");Command("show-text",Get("pause")=="yes"?"Paused":"Playing");break;
            case "ArrowLeft":case "ArrowRight":
                Command("seek",key=="ArrowLeft"?"-10":"10","relative+exact");
                Command("show-progress");break;
            case "ArrowUp":Command("cycle","audio");Command("show-text","Audio  "+Get("aid")+"   "+Get("current-tracks/audio/lang"));break;
            case "ArrowDown":Command("cycle","sub");Command("show-text","Subtitles  "+Get("sid")+"   "+Get("current-tracks/sub/lang"));break;
            case "Pause":Command("set","pause","yes");break;
        }
    }
    static double Number(string value){
        double n;return double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out n)&&n>=0&&!double.IsInfinity(n)?n:0;
    }
    bool Sample(){
        double duration=Number(Get("duration"));
        if(duration>0)Duration=duration;
        string value=Get("time-pos");
        if(value!=null)Position=Number(value);
        return Duration>0&&value!=null;
    }
    void Report(string kind,bool ended){
        send(new {@event=kind,room=Room,ticket=Ticket,position=ended?Duration:Position,duration=Duration,ended});
    }
    internal bool Poll(){
        // A failed load has an END_FILE event without a duration. keep-open
        // leaves a successful end paused on the final frame for us to save.
        for(int i=0;i<64;i++){
            int id=Marshal.ReadInt32(mpv_wait_event(handle,0));
            if(id==0)break;
            if(id==7||id==1)throw new Exception("Playback ended unexpectedly. Check this TV’s video and sound output.");
        }
        if(!Sample()){
            if(clock.ElapsedMilliseconds>18000)throw new Exception("The player could not read this movie.");
            return false;
        }
        if(Get("eof-reached")=="yes")return true;
        if(clock.ElapsedMilliseconds>=nextSave){
            if(nextSave==0)Command("show-text","OK  Pause    ← →  Seek    ↑  Audio    ↓  Subtitles    Back  Close","4500");
            Report("progress",false);
            nextSave=clock.ElapsedMilliseconds+5000;
        }
        return false;
    }
    internal void Finish(bool ended){
        if(handle!=IntPtr.Zero)Sample();
        Report("closed",ended);
    }
    public void Dispose(){
        if(handle!=IntPtr.Zero){mpv_terminate_destroy(handle);handle=IntPtr.Zero;}
    }
}
