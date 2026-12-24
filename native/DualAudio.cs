using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

// MPC-BE and Sunshine are given explicit endpoint IDs. Steam's hidden
// streaming endpoint is only made visible for the lifetime of the two rooms.
internal sealed class DualAudio : IDisposable {
    [ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class DeviceEnumerator {}
    [ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Enumerator {
        void EnumAudioEndpoints(int flow,uint mask,out Devices devices);
        void GetDefaultAudioEndpoint(int flow,int role,out Device device);
        void GetDevice([MarshalAs(UnmanagedType.LPWStr)]string id,out Device device);
    }
    [ComImport,Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Devices {
        void GetCount(out uint count);
        void Item(uint index,out Device device);
    }
    [ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Device {
        void Activate(ref Guid id,int context,IntPtr options,[MarshalAs(UnmanagedType.IUnknown)]out object result);
        void OpenPropertyStore();
        void GetId([MarshalAs(UnmanagedType.LPWStr)]out string id);
        void GetState(out uint state);
    }
    [ComImport,Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    class PolicyClient {}
    [ComImport,Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Policy {
        void GetMixFormat();void GetDeviceFormat();void ResetDeviceFormat();void SetDeviceFormat();
        void GetProcessingPeriod();void SetProcessingPeriod();void GetShareMode();void SetShareMode();
        void GetPropertyValue();void SetPropertyValue();
        void SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)]string id,int role);
        void SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)]string id,int visible);
    }

    [ComImport,Guid("77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface SessionManager{
        void GetAudioSessionControl();void GetSimpleAudioVolume();
        void GetSessionEnumerator(out Sessions sessions);
    }
    [ComImport,Guid("e2f5bb11-0570-40ca-acdd-3aa01277dee8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Sessions{
        void GetCount(out int n);
        void GetSession(int index,[MarshalAs(UnmanagedType.IUnknown)]out object control);
    }
    [ComImport,Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Session{
        void GetState(out int state);
        void GetName();void SetName();void GetIcon();void SetIcon();void GetGrouping();void SetGrouping();
        void Register();void Unregister();void GetIdentifier();void GetInstanceIdentifier();
        void GetProcessId(out int pid);
    }
    // Guard against a decoder falling back to the other TV when its device
    // changes. Silent and paused tracks may have no active session at all.
    internal bool PlayingOn(string endpoint,int process){
        if(process<=0)return false;
        Device d;devices.GetDevice(endpoint,out d);
        object manager=null;
        Sessions sessions=null;
        try{
            Guid iid=typeof(SessionManager).GUID;
            d.Activate(ref iid,23,IntPtr.Zero,out manager);
            ((SessionManager)manager).GetSessionEnumerator(out sessions);
            int count;sessions.GetCount(out count);
            for(int i=0;i<count;i++){
                object control;sessions.GetSession(i,out control);
                try{
                    int pid,state;
                    var session=(Session)control;
                    session.GetProcessId(out pid);
                    if(pid!=process)continue;
                    session.GetState(out state);
                    if(state==1)return true;
                }finally{Marshal.ReleaseComObject(control);}
            }
            return false;
        }finally{
            if(sessions!=null)Marshal.ReleaseComObject(sessions);
            if(manager!=null)Marshal.ReleaseComObject(manager);
            Marshal.ReleaseComObject(d);
        }
    }
    const string Prefix="{0.0.0.00000000}.";
    readonly Enumerator devices=(Enumerator)new DeviceEnumerator();
    readonly Policy policy=(Policy)new PolicyClient();
    readonly string[] defaults=new string[3];
    bool exposed,opened;
    internal string Local,Remote;
    static string Id(Device d){
        try{string id;d.GetId(out id);return id;}
        finally{Marshal.ReleaseComObject(d);}
    }
    string Default(int role){
        Device d;devices.GetDefaultAudioEndpoint(0,role,out d);return Id(d);
    }
    bool Active(string id){
        Device d;devices.GetDevice(id,out d);
        try{uint state;d.GetState(out state);return state==1;}
        finally{Marshal.ReleaseComObject(d);}
    }
    static string Property(string id,string name){
        const string root=@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\";
        return (string)Registry.GetValue(root+id.Substring(Prefix.Length)+@"\Properties",name,"")??"";
    }
    internal void Find(){
        for(int i=0;i<3;i++)defaults[i]=Default(i);
        Devices all;devices.EnumAudioEndpoints(0,3,out all); // active and disabled, never unplugged
        try{
            uint count;all.GetCount(out count);
            for(uint i=0;i<count;i++){
                Device device;all.Item(i,out device);
                string id=Id(device);
                Guid guid;
                if(!id.StartsWith(Prefix)||!Guid.TryParse(id.Substring(Prefix.Length),out guid))continue;
                string name=Property(id,"{a45c254e-df1c-4efd-8020-67d146a850e0},2");
                string driver=Property(id,"{b3f8fa53-0004-438e-9003-51a46e139bfc},6");
                if(name.StartsWith("LG TV",StringComparison.OrdinalIgnoreCase)&&Active(id)){
                    if(Local!=null)throw new Exception("More than one local LG audio output is active.");
                    Local=id;
                }
                if(driver=="Steam Streaming Speakers"){
                    if(Remote!=null)throw new Exception("More than one Steam Streaming Speakers output is present.");
                    Remote=id;
                }
            }
        }finally{Marshal.ReleaseComObject(all);}
        if(Local==null)throw new Exception("Turn on the connected LG and enable its HDMI audio output.");
        if(Remote==null||Remote==Local)throw new Exception("Windows needs Steam Streaming Speakers for private Moonlight audio.");
        if(Array.IndexOf(defaults,Remote)>=0)throw new Exception("Select the LG as your Windows sound output before starting Dual TV.");
    }
    internal void Open(){
        Find();opened=true;
        if(!Active(Remote)){
            policy.SetEndpointVisibility(Remote,1);
            exposed=true;
            for(int i=0;i<40&&!Active(Remote);i++)Thread.Sleep(100);
        }
        Check();
    }
    internal void Check(){
        if(!Active(Local)||!Active(Remote))throw new Exception("A TV audio output is unavailable. Check the LG and Steam Streaming Speakers.");
        RestoreDefaults();
    }
    // Sunshine pins its loopback capture but also selects the sink as the
    // system default. Return only roles that it switched to our private sink.
    void RestoreDefaults(){
        for(int i=0;i<3;i++){
            if(defaults[i]!=null&&Default(i)==Remote&&Active(defaults[i]))
                policy.SetDefaultEndpoint(defaults[i],i);
        }
    }
    internal bool Visible {get{return Remote!=null&&Active(Remote);}}
    public void Dispose(){
        if(opened)try{RestoreDefaults();}catch(COMException){}
        if(exposed){policy.SetEndpointVisibility(Remote,0);exposed=false;}
        Marshal.ReleaseComObject(policy);Marshal.ReleaseComObject(devices);
    }
}
