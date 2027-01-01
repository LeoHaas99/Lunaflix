using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

// Let an idle Moonlight display settle after a monitor hot-plug. No playback
// may be started during the retry, and a live stream never gets a grace period
// on an unverified display.
internal sealed class DualDisplayWatch {
    internal enum Result { Retry, FinishLocal, Stop }
    long deadline;
    internal bool Retrying {get{return deadline!=0;}}
    internal void Reset(){deadline=0;}
    internal Result Failed(long now,bool sameLG,bool idle,bool playingHere){
        if(!sameLG)return Result.Stop;
        if(idle){
            if(!Retrying)deadline=now+3000;
            if(now<deadline)return Result.Retry;
        }
        return playingHere?Result.FinishLocal:Result.Stop;
    }
}

internal sealed class DualScreens : IDisposable {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Display {
        public int size;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)]public string name;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string description;
        public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string id;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string key;
    }
    [StructLayout(LayoutKind.Explicit,Size=220)]
    struct Mode {
        [FieldOffset(68)]public short size;
        [FieldOffset(72)]public uint fields;
        [FieldOffset(76)]public int x;
        [FieldOffset(80)]public int y;
        [FieldOffset(172)]public int width;
        [FieldOffset(176)]public int height;
        [FieldOffset(184)]public int rate;
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern bool EnumDisplayDevices(string name,int n,ref Display data,int flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern bool EnumDisplaySettings(string name,int n,ref Mode data);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern int ChangeDisplaySettingsEx(string name,ref Mode mode,IntPtr h,int flags,IntPtr p);

    // DISPLAYCONFIG_PATH_INFO contains 20-byte source and 48-byte target.
    [StructLayout(LayoutKind.Explicit,Size=72)]
    struct PathInfo{
        [FieldOffset(0)] public long source;
        [FieldOffset(8)] public int sourceId;
        [FieldOffset(20)] public long target;
        [FieldOffset(28)] public int targetId;
    }
    [StructLayout(LayoutKind.Sequential,Pack=4,CharSet=CharSet.Unicode)]
    struct Source{
        public int type,size;public long adapter;public int id;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string name;
    }
    [StructLayout(LayoutKind.Sequential,Pack=4)]
    struct Color{
        public int type,size;public long adapter;public int id,flags,encoding,bits;
    }
    [DllImport("user32.dll")]static extern int GetDisplayConfigBufferSizes(int flags,out int paths,out int modes);
    [DllImport("user32.dll")]static extern int QueryDisplayConfig(int flags,ref int count,[Out]PathInfo[] paths,ref int countModes,[Out]byte[] modes,IntPtr topology);
    [DllImport("user32.dll")]static extern int DisplayConfigGetDeviceInfo(ref Source source);
    [DllImport("user32.dll")]static extern int DisplayConfigGetDeviceInfo(ref Color color);
    [DllImport("user32.dll")]static extern int DisplayConfigSetDeviceInfo(ref Color color);
    [StructLayout(LayoutKind.Sequential,Pack=4,CharSet=CharSet.Unicode)]
    struct Target{
        public int type,size;public long adapter;public int id,flags,technology,edid,connector;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)]public string label;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string path;
    }
    [DllImport("user32.dll")]static extern int DisplayConfigGetDeviceInfo(ref Target target);
    static PathInfo[] ActivePaths(){
        // Another monitor can appear between sizing and reading the table.
        for(int i=0;i<3;i++){
            int count,modes;
            if(GetDisplayConfigBufferSizes(2,out count,out modes)!=0)break;
            var paths=new PathInfo[count];
            int result=QueryDisplayConfig(2,ref count,paths,ref modes,new byte[modes*64],IntPtr.Zero);
            if(result==122)continue; // ERROR_INSUFFICIENT_BUFFER
            if(result!=0)break;
            Array.Resize(ref paths,count);
            return paths;
        }
        throw new InvalidOperationException("The display layout is changing.");
    }
    static PathInfo PathFor(string name,PathInfo[] paths){
        foreach(var path in paths){
            var src=new Source{type=1,size=Marshal.SizeOf(typeof(Source)),adapter=path.source,id=path.sourceId};
            if(DisplayConfigGetDeviceInfo(ref src)!=0||src.name!=name)continue;
            if(paths.Count(p=>p.source==path.source&&p.sourceId==path.sourceId)!=1)
                throw new InvalidOperationException("Dual TV requires separate displays. Turn off display duplication.");
            return path;
        }
        throw new InvalidOperationException("Windows has no active path for this display.");
    }
    static string TargetFor(PathInfo p){
        var d=new Target{type=2,size=Marshal.SizeOf(typeof(Target)),adapter=p.target,id=p.targetId};
        if(DisplayConfigGetDeviceInfo(ref d)!=0)throw new InvalidOperationException("Cannot identify the TV.");
        return d.label+"|"+d.technology+"|"+d.path;
    }
    static bool Hdr(PathInfo path,bool enable){
        var color=new Color{type=9,size=32,adapter=path.target,id=path.targetId};
        if(DisplayConfigGetDeviceInfo(ref color)!=0||(color.flags&1)==0)return false;
        if((color.flags&2)!=0)return true;
        if(!enable)return false;
        color.type=10;color.size=24;color.flags=1;
        return DisplayConfigSetDeviceInfo(ref color)==0;
    }
    static Display[] List(){
        var list=new System.Collections.Generic.List<Display>();
        var d=new Display{size=Marshal.SizeOf(typeof(Display))};
        for(int i=0;EnumDisplayDevices(null,i,ref d,0);i++)list.Add(d);
        return list.ToArray();
    }
    internal static bool IsOurs(string id){
        return String.Equals(id,@"Root\MttVDD",StringComparison.OrdinalIgnoreCase);
    }
    static Mode Current(string name){
        var mode=new Mode{size=220};
        if(!EnumDisplaySettings(name,-1,ref mode))throw new InvalidOperationException("Display mode unavailable.");
        return mode;
    }
    static Rectangle Area(Mode m){return new Rectangle(m.x,m.y,m.width,m.height);}
    string localTarget,remoteTarget;
    internal string Primary,Virtual;
    internal Rectangle Local,Remote;
    internal int Rate;
    Process owner;
    EventWaitHandle stop;
    public void Dispose(){
        if(stop==null)return;
        stop.Set();
        try{
            if(owner!=null&&(!owner.WaitForExit(18000)||owner.ExitCode!=0))
                throw new Exception("Check the temporary display in Device Manager. Windows did not confirm cleanup.");
        }finally{
            if(owner!=null)owner.Dispose();
            stop.Dispose();stop=null;
        }
    }
    internal void CheckLocal(){
        var original=List();
        Primary=original.Single(d=>(d.flags&4)!=0).name;
        var path=PathFor(Primary,ActivePaths());
        localTarget=TargetFor(path);
        if(!localTarget.StartsWith("LG TV",StringComparison.OrdinalIgnoreCase))
            throw new Exception("Set the directly connected LG TV as the main Windows display.");
        Local=Area(Current(Primary));
        if(Local.Width!=3840||Local.Height!=2160||!Hdr(path,false))
            throw new Exception("Enable 4K and HDR on the main LG before starting Dual TV.");
    }
    internal void Open(){
        CheckLocal();
        if(List().Any(d=>IsOurs(d.id)))throw new Exception("A previous Dual TV display is still active.");
        stop=new EventWaitHandle(false,EventResetMode.ManualReset,@"Local\Lunaflix.Display.End."+Process.GetCurrentProcess().Id);
        string tool=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Lunaflix-Screen.exe");
        try{
            owner=Process.Start(new ProcessStartInfo(tool,Process.GetCurrentProcess().Id.ToString()){
                UseShellExecute=true,Verb="runas",WindowStyle=ProcessWindowStyle.Hidden});
        }catch(Win32Exception){throw new Exception("Windows did not approve the temporary display. Dual TV is off.");}
        for(int i=0;i<240;i++){
            if(owner.WaitForExit(250))throw new Exception("Windows could not start the temporary display ("+owner.ExitCode.ToString("X8")+").");
            var output=List().FirstOrDefault(d=>IsOurs(d.id));
            if(output.name==null)continue;
            if(Virtual==null){Virtual=output.name;Thread.Sleep(1200);continue;}
            Virtual=output.name;
            if((output.flags&4)!=0)throw new Exception("The virtual display must be secondary.");
            // Windows can reset the timing during an HDR transition. Check
            // the final mode after the change has settled, and retry once.
            foreach(int rate in new[]{120,120,60,60}){
                // Never move a physical monitor. Retain Windows' position
                // for an attached virtual one, or extend past the right edge.
                var mode=new Mode{size=220,width=3840,height=2160,rate=rate,fields=0x00580020};
                if((output.flags&1)==0){
                    mode.x=List().Where(d=>(d.flags&1)!=0).Select(d=>Current(d.name)).Max(m=>m.x+m.width);
                    mode.y=Local.Top;
                }else{
                    var before=Current(Virtual);mode.x=before.x;mode.y=before.y;
                }
                int result=ChangeDisplaySettingsEx(Virtual,ref mode,IntPtr.Zero,4,IntPtr.Zero);
                if(result!=0)continue;
                Thread.Sleep(800);
                if(!Hdr(PathFor(Virtual,ActivePaths()),true))continue;
                int stable=0;
                for(int attempt=0;attempt<6;attempt++){
                    Thread.Sleep(400);
                    var current=Current(Virtual);
                    Remote=Area(current);
                    if(DisplayProblem(false)==null&&current.rate==rate){
                        if(++stable>=2){Rate=current.rate;return;}
                    }else stable=0;
                }
            }
            var last=Current(Virtual);
            throw new Exception("Windows could not keep both screens in 4K HDR. Virtual screen: "+last.width+"×"+last.height+" at "+last.rate+" Hz, HDR "+Hdr(PathFor(Virtual,ActivePaths()),false)+".");
        }
        throw new Exception("Windows couldn't extend the LG to a separate 4K HDR display.");
    }
    // Windows may reuse a DISPLAY number and its coordinates for a different monitor.
    bool SameLG(Display[] list,PathInfo path){
        return list.Any(d=>d.name==Primary&&(d.flags&5)==5)&&Area(Current(Primary))==Local&&
            TargetFor(path)==localTarget;
    }
    internal bool SameLG(){return SameLG(List(),PathFor(Primary,ActivePaths()));}
    internal static bool SafeArea(Rectangle local,Rectangle previous,Rectangle actual,bool canMove){
        return actual.Width==3840&&actual.Height==2160&&!local.IntersectsWith(actual)&&(canMove||previous==actual);
    }
    internal string DisplayProblem(bool canMove){
        PathInfo output;
        return DisplayProblem(canMove,out output);
    }
    string DisplayProblem(bool canMove,out PathInfo output){
        output=default(PathInfo);
        var list=List();
        var paths=ActivePaths();
        var lg=PathFor(Primary,paths);
        if(!SameLG(list,lg))return "The connected LG is no longer the main 4K display.";
        if(owner==null||owner.HasExited||!list.Any(d=>d.name==Virtual&&IsOurs(d.id)&&(d.flags&5)==1))
            return "The Moonlight display is no longer active.";
        output=PathFor(Virtual,paths);
        string target=TargetFor(output);
        if(remoteTarget!=null&&target!=remoteTarget)return "Windows replaced the Moonlight display.";
        var area=Area(Current(Virtual));
        if(!SafeArea(Local,Remote,area,canMove))return "The Moonlight display moved or lost its separate 4K area.";
        if(!Hdr(lg,false))return "Check HDR on the connected LG.";
        if(!Hdr(output,false))return "Check HDR on the Moonlight display.";
        Remote=area;remoteTarget=target;
        return null;
    }
    // Resolve the current monitor instance on every color operation. Windows
    // can reuse DISPLAY numbers when the temporary device disappears.
    internal DualHdr.Target HdrTarget(){
        PathInfo path;
        if(remoteTarget==null||Virtual==null||Virtual==Primary||DisplayProblem(true,out path)!=null)
            throw new InvalidOperationException("Cannot verify the Moonlight display.");
        var monitor=new Display{size=Marshal.SizeOf(typeof(Display))};
        for(int i=0;EnumDisplayDevices(Virtual,i,ref monitor,1);i++){ // EDD_GET_DEVICE_INTERFACE_NAME
            if((monitor.flags&1)==0||String.IsNullOrEmpty(monitor.key)||String.IsNullOrEmpty(monitor.id)||
               !remoteTarget.EndsWith("|"+monitor.id,StringComparison.OrdinalIgnoreCase))continue;
            return new DualHdr.Target(path.target,path.sourceId,monitor.key);
        }
        throw new InvalidOperationException("Cannot identify the Moonlight color device.");
    }
}
