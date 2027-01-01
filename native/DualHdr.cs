using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// Windows keeps the installed ICC file when the temporary monitor goes away.
// Remember only its name. Never select a profile by age or by another display.
internal sealed class DualHdr {
    internal sealed class Target {
        internal readonly long Adapter;
        internal readonly int Source;
        internal readonly string MonitorKey;
        internal Target(long adapter,int source,string monitorKey){
            Adapter=adapter;Source=source;MonitorKey=monitorKey;
        }
    }
    const int CurrentUser=1,Monitor=0x6d6e7472; // WCS_PROFILE_MANAGEMENT_SCOPE_CURRENT_USER, CLASS_MONITOR
    const int Icc=0,Extended=8; // CPT_ICC, CPST_EXTENDED_DISPLAY_COLOR_MODE
    [DllImport("mscms.dll",ExactSpelling=true)]
    static extern int ColorProfileGetDisplayUserScope(long adapter,int source,out int scope);
    [DllImport("mscms.dll",ExactSpelling=true)]
    static extern int ColorProfileGetDisplayDefault(int scope,long adapter,int source,int type,int subtype,out IntPtr profile);
    [DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr memory);
    [DllImport("mscms.dll",ExactSpelling=true,CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool WcsSetUsePerUserProfiles(string device,int deviceClass,bool enabled);
    [DllImport("mscms.dll",ExactSpelling=true,CharSet=CharSet.Unicode)]
    static extern int ColorProfileAddDisplayAssociation(int scope,string profile,long adapter,int source,bool makeDefault,bool advancedColor);
    [DllImport("mscms.dll",ExactSpelling=true,CharSet=CharSet.Unicode)]
    static extern int ColorProfileSetDisplayDefaultAssociation(int scope,string profile,int type,int subtype,long adapter,int source);
    [DllImport("mscms.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool GetColorDirectory(string machine,StringBuilder directory,ref int bytes);

    static int Scope(Target display){
        int scope;
        Marshal.ThrowExceptionForHR(ColorProfileGetDisplayUserScope(display.Adapter,display.Source,out scope));
        return scope;
    }
    internal static string Read(Target display){
        IntPtr value=IntPtr.Zero;
        try{
            int hr=ColorProfileGetDisplayDefault(Scope(display),display.Adapter,display.Source,Icc,Extended,out value);
            if(hr==unchecked((int)0x80070002)||hr==unchecked((int)0x80070490)||hr==unchecked((int)0x80070483))return null; // no default
            Marshal.ThrowExceptionForHR(hr);
            return Marshal.PtrToStringUni(value);
        }finally{if(value!=IntPtr.Zero)LocalFree(value);}
    }
    static Target PersonalDisplay(Func<Target> target){
        var display=target();
        if(Scope(display)!=CurrentUser)throw new InvalidOperationException("Windows did not select per-user profiles.");
        return display;
    }
    static void Apply(Func<Target> target,string name){
        var directory=new StringBuilder(1024);
        int bytes=directory.Capacity*2;
        if(!GetColorDirectory(null,directory,ref bytes))throw new Win32Exception();
        if(!File.Exists(Path.Combine(directory.ToString(),name)))throw new FileNotFoundException();
        var display=target();
        if(Scope(display)!=CurrentUser&&!WcsSetUsePerUserProfiles(display.MonitorKey,Monitor,true))
            throw new Win32Exception();
        // Use the verified target adapter with its source ID. Revalidate
        // before each write and keep the SDR association list untouched.
        display=PersonalDisplay(target);
        int hr=ColorProfileAddDisplayAssociation(CurrentUser,name,display.Adapter,display.Source,true,true);
        if(hr!=0||!Same(Read(PersonalDisplay(target)),name)){
            // A reused monitor may already have this profile on its list.
            display=PersonalDisplay(target);
            Marshal.ThrowExceptionForHR(ColorProfileSetDisplayDefaultAssociation(CurrentUser,name,Icc,Extended,display.Adapter,display.Source));
        }
    }

    readonly string file;
    readonly Func<string> read;
    readonly Action<string> apply;
    string saved,baseline;
    internal string Status{get;private set;}
    internal DualHdr(DualScreens screens):this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Lunaflix","Dual TV","moonlight-hdr.txt"),()=>Read(screens.HdrTarget()),name=>Apply(screens.HdrTarget,name)){}
    internal DualHdr(string file,Func<string> read,Action<string> apply){
        this.file=file;this.read=read;this.apply=apply;
    }
    static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static string ProfileName(string name){
        if(String.IsNullOrWhiteSpace(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
           !(Same(Path.GetExtension(name),".icc")||Same(Path.GetExtension(name),".icm")))
            throw new InvalidDataException();
        return name;
    }
    internal void Restore(){
        try{
            if(!File.Exists(file)){
                string current=read();
                Status=String.IsNullOrEmpty(current)?"No Moonlight HDR profile saved yet.":
                    "Current Moonlight HDR profile · "+ProfileName(current)+". No calibration saved for future sessions yet.";
                return;
            }
            saved=ProfileName(File.ReadAllText(file));
            if(!Same(saved,read())){
                apply(saved);
                if(!Same(saved,read())){Status="Windows could not confirm the saved Moonlight HDR profile. Check Color profile in Display settings.";return;}
            }
            Status="Moonlight HDR profile active · "+saved;
        }catch(FileNotFoundException){
            Status="The saved Moonlight HDR profile is missing. Reinstall it or calibrate again.";
        }catch(Exception error){
            Status="Could not restore Moonlight HDR calibration ("+error.HResult.ToString("X8")+"). Check Color profile in Display settings.";
        }
    }
    internal void BeginCalibration(){
        // Opening and canceling calibration must not capture a pre-existing
        // Windows default, including after a failed restore.
        baseline=null;
        try{baseline=read();}catch(Exception error){
            Status="Could not read the Moonlight HDR profile ("+error.HResult.ToString("X8")+").";
        }
    }
    // Called only during explicit calibration, including the last sample
    // before relocking. A canceled or unsuccessful calibration keeps the file.
    internal void Capture(){
        try{
            string profile=read();
            if(String.IsNullOrEmpty(profile)){
                Status=saved==null?"No active Moonlight HDR profile found. Save your calibration on the virtual display.":
                    "No active Moonlight HDR profile found. The previously saved profile was kept.";
                return;
            }
            string name=ProfileName(profile);
            if(!Same(name,saved)){
                if(Same(name,baseline))return;
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                string temp=file+".tmp";
                File.WriteAllText(temp,name);
                if(File.Exists(file))File.Replace(temp,file,null);
                else File.Move(temp,file);
                saved=name;
                baseline=null;
            }
            Status="Moonlight HDR profile saved for future sessions · "+saved;
        }catch(Exception error){
            Status="Could not save Moonlight HDR calibration ("+error.HResult.ToString("X8")+"). Check the profile on the virtual display.";
        }
    }
}
