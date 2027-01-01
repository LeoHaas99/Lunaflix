using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using Result=DualDisplayWatch.Result;

internal static class DualChecks {
    static void Check(bool value){if(!value)throw new Exception("Dual TV routing check failed.");}
    static bool Rejects(Action action){
        try{action();return false;}catch(Exception){return true;}
    }
    static void CheckSession(){
        var windows=new DualSession();
        int calls=0;
        Action close=()=>calls++;
        IntPtr result;
        Check(!windows.Handle(0x312,IntPtr.Zero,close,out result));
        Check(windows.Handle(0x11,IntPtr.Zero,close,out result)&&result==new IntPtr(1));
        Check(windows.Pending&&!windows.Ending&&calls==0);
        Check(windows.Handle(0x16,IntPtr.Zero,close,out result));
        Check(!windows.Pending&&!windows.Ending&&calls==0);
        Check(windows.Handle(0x11,IntPtr.Zero,close,out result));
        Check(windows.Handle(0x16,new IntPtr(1),close,out result)&&result==IntPtr.Zero);
        Check(windows.Handle(0x16,new IntPtr(1),close,out result));
        Check(windows.Ending&&calls==1);
        int attempt=0,delay=0;
        DualSession.WaitForDesktop(()=>{if(++attempt<4)throw new Exception();},()=>false,ms=>delay+=ms);
        Check(attempt==4&&delay==6000);
        Check(Rejects(()=>DualSession.WaitForDesktop(()=>attempt++,()=>true,ms=>delay+=ms)));
        Check(attempt==4);
        delay=0;
        Check(Rejects(()=>DualSession.WaitForDesktop(()=>{throw new Exception();},()=>false,ms=>delay+=ms)));
        Check(delay==90000);
    }
    static void CheckDisplayChanges(){
        var lg=new Rectangle(0,0,3840,2160);
        var remote=new Rectangle(3840,0,3840,2160);
        var moved=new Rectangle(6400,0,3840,2160);
        Check(DualScreens.SafeArea(lg,remote,remote,false));
        Check(DualScreens.SafeArea(lg,remote,moved,true));
        Check(!DualScreens.SafeArea(lg,remote,moved,false));
        Check(!DualScreens.SafeArea(lg,remote,new Rectangle(2560,0,3840,2160),true));
        Check(!DualScreens.SafeArea(lg,remote,new Rectangle(-2560,0,2560,1440),true));

        var watch=new DualDisplayWatch();
        // A monitor wakes while the LG is playing. A successful check
        // clears the deadline before the next independent interruption.
        Check(!watch.Retrying);
        Check(watch.Failed(100,true,true,true)==Result.Retry&&watch.Retrying);
        Check(watch.Failed(3099,true,true,true)==Result.Retry);
        watch.Reset();
        Check(!watch.Retrying&&watch.Failed(4000,true,true,true)==Result.Retry);
        Check(watch.Failed(7000,true,true,true)==Result.FinishLocal);
        Check(watch.Failed(7000,true,true,false)==Result.Stop);
        watch.Reset();
        Check(watch.Failed(8000,true,true,true)==Result.Retry);
        Check(watch.Failed(8001,false,true,true)==Result.Stop);
        // An active or unconfirmed stream must stop immediately.
        Check(watch.Failed(8001,true,false,true)==Result.FinishLocal);
        Check(watch.Failed(8001,true,false,false)==Result.Stop);
    }
    static void CheckPointer(){
        var lg=new Rectangle(0,0,3840,2160);
        var right=new Rectangle(3840,0,3840,2160);
        var edge=new DualPointer.Boundary(lg,right);
        // Pixel coordinates are half-open. Preserve travel along the edge,
        // including a fast diagonal move and exact corner hits.
        Check(edge.Limit(new Point(3839,2159),lg)==new Point(3839,2159));
        Check(edge.Limit(new Point(3840,0),lg)==new Point(3839,0));
        Check(edge.Limit(new Point(4200,711),lg)==new Point(3839,711));
        Check(edge.Limit(new Point(7679,2159),lg)==new Point(3839,2159));
        Check(edge.Limit(new Point(7680,123),lg)==new Point(7680,123));
        Check(edge.Limit(new Point(4000,2160),lg)==new Point(4000,2160));
        // Leave other PC monitors accessible and respect their own edges.
        var third=new Rectangle(3840,-1440,2560,1440);
        Check(edge.Limit(new Point(5200,-10),lg)==new Point(5200,-10));
        Check(edge.Limit(new Point(5200,10),third)==new Point(5200,-1));
        Check(edge.Limit(new Point(5200,10),right)==new Point(3839,10));
        var left=new DualPointer.Boundary(lg,new Rectangle(-3840,-120,3840,2160));
        Check(left.Limit(new Point(-1,400),lg)==new Point(0,400));
        Check(left.Limit(new Point(-300,-40),lg)==Point.Empty);
        Check(left.Limit(new Point(4200,711),lg)==new Point(4200,711));
        var above=new DualPointer.Boundary(lg,new Rectangle(0,-2160,3840,2160));
        var below=new DualPointer.Boundary(lg,new Rectangle(0,2160,3840,2160));
        Check(above.Limit(new Point(920,-2),lg)==new Point(920,0));
        Check(below.Limit(new Point(920,2160),lg)==new Point(920,2159));
    }
    static void CheckRtxPriority(){
        var area=System.Drawing.Rectangle.Empty;
        using(var local=new DualPlayer("local","a",area,null,true))
        using(var disabled=new DualPlayer("local","b",area,null,false))
        using(var remote=new DualPlayer("remote","c",area,null,true)){
            Check(!remote.PreferLocalRtx&&!remote.ScheduleRedraw(100,true));
            Check(!disabled.PreferLocalRtx&&!disabled.ScheduleRedraw(100,true));
            Check(local.PreferLocalRtx&&!local.ScheduleRedraw(100,false));
            Check(local.ScheduleRedraw(100,true)&&!local.ScheduleRedraw(349,true));
            Check(local.ScheduleRedraw(350,true)&&!local.ScheduleRedraw(600,false));
            Check(local.ScheduleRedraw(700,true));
        }
    }
    static void CheckHdrProfiles(){
        var file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"moonlight-hdr.txt");
        string current=null;
        int writes=0;
        Action<string> apply=name=>{writes++;current=name;};
        const string first="Wohnzimmer – Weiß 120 Hz.icc",second="New profile.ICM";
        try{
            var initial=new DualHdr(file,()=>current,apply);
            initial.Restore();
            Check(writes==0&&!File.Exists(file));
            current="Existing default.icc";
            initial.BeginCalibration();initial.Capture();
            Check(!File.Exists(file));
            current=null;
            initial.BeginCalibration();
            initial.Capture();
            Check(!File.Exists(file));
            current=first;initial.Capture();
            Check(File.ReadAllText(file)==first&&initial.Status.Contains(first)&&writes==0);

            // Model a freshly created display with no association.
            current=null;
            var next=new DualHdr(file,()=>current,apply);
            next.Restore();
            Check(writes==1&&current==first&&next.Status.Contains("active"));
            next.Restore();
            Check(writes==1);
            next.BeginCalibration();
            current=null;next.Capture();
            Check(File.ReadAllText(file)==first);
            current=second;next.Capture();
            Check(File.ReadAllText(file)==second);

            // Success from the write API alone is insufficient.
            current="Other.icc";
            var ignored=new DualHdr(file,()=>current,name=>{});
            ignored.Restore();
            Check(ignored.Status.Contains("could not confirm"));
            ignored.BeginCalibration();ignored.Capture();
            Check(File.ReadAllText(file)==second);
            var missing=new DualHdr(file,()=>null,name=>{throw new FileNotFoundException();});
            missing.Restore();Check(missing.Status.Contains("missing"));
            var failed=new DualHdr(file,()=>{throw new InvalidOperationException();},apply);
            failed.Restore();failed.Capture();
            Check(File.ReadAllText(file)==second&&writes==1);
            foreach(string invalid in new[]{@"..\elsewhere.icc",@"C:\other.icc","bad.txt",""}){
                File.WriteAllText(file,invalid);
                new DualHdr(file,()=>null,apply).Restore();
                Check(writes==1);
            }
            using(var screens=new DualScreens())Check(Rejects(()=>screens.HdrTarget()));
        }finally{File.Delete(file);}
    }
    static void Main(){
        CheckSession();
        CheckHdrProfiles();
        CheckDisplayChanges();
        CheckPointer();
        CheckRtxPriority();
        var json=new JavaScriptSerializer();
        var numbers=json.Deserialize<int[]>(DualSunshine.Bindings());
        var bindings=new Dictionary<int,int>();
        for(int i=0;i<numbers.Length;i+=2)bindings.Add(numbers[i],numbers[i+1]);
        Check(bindings.Count==254&&bindings.Values.All(v=>v>=124&&v<=135));
        Check(bindings[37]==124&&bindings[38]==125&&bindings[39]==126&&bindings[40]==127);
        Check(bindings[13]==128&&bindings[32]==128&&bindings[41]==128&&bindings[179]==128);
        Check(bindings[27]==129&&bindings[8]==129);
        Check(bindings[173]==135&&bindings[174]==135&&bindings[175]==135);

        const string lg=@"\\.\DISPLAY1",virtualScreen=@"\\.\DISPLAY11";
        string id=Guid.NewGuid().ToString("B");
        var displays=new[]{
            new {display_name=lg,device_id=Guid.NewGuid().ToString("B"),info=new {primary=true,hdr_state="Enabled",resolution=new {width=3840,height=2160}}},
            new {display_name=virtualScreen,device_id=id,info=new {primary=false,hdr_state="Enabled",resolution=new {width=3840,height=2160}}}
        };
        string data=json.Serialize(displays);
        string log="Info: Currently available display devices:\r\n"+data.Substring(0,data.Length-1)+"\r\n]\r\n";
        var sunshine=new DualSunshine();
        Check(sunshine.DisplayId(log,virtualScreen)==id);
        Check(sunshine.DisplayId(log.Substring(0,log.Length-4),virtualScreen)==null);
        Check(Rejects(()=>sunshine.DisplayId(log,lg)));
        Check(Rejects(()=>sunshine.DisplayId(log,@"\\.\DISPLAY2")));
        Check(Rejects(()=>sunshine.DisplayId(log.Replace("3840","1920"),virtualScreen)));
        Check(Rejects(()=>sunshine.DisplayId(log.Replace("Enabled","Disabled"),virtualScreen)));
        Check(DualScreens.IsOurs(@"ROOT\MTTVDD")&&!DualScreens.IsOurs(@"PCI\DISPLAY"));
        const string prefix="{0.0.0.00000000}.";
        string endpoint=prefix+id,second=prefix+Guid.NewGuid().ToString("B");
        string local=DualMpcProfile.Settings("local",lg,endpoint);
        string remote=DualMpcProfile.Settings("remote",virtualScreen,second);
        Check(DualMpcProfile.Settings("local",lg,endpoint,true).Contains("ExitAfterPlayBack=0\r\n"));
        Check(DualMpcProfile.Settings("remote",virtualScreen,second,true).Contains("ExitAfterPlayBack=0\r\n"));
        Check(local.Contains("ControlState=0\r\n")&&local.Contains("FullScreenCtrls=0\r\n")&&local.Contains("UseFlybar=0\r\n"));
        var library=new IntPtr(10);var movie=new IntPtr(20);
        Check(DualPlayer.AwaitingFocus(library,library,movie,200,1800));
        Check(DualPlayer.AwaitingFocus(IntPtr.Zero,library,movie,500,1800));
        Check(!DualPlayer.AwaitingFocus(movie,library,movie,200,1800));
        Check(!DualPlayer.AwaitingFocus(new IntPtr(30),library,movie,200,1800));
        Check(!DualPlayer.AwaitingFocus(library,library,movie,1800,1800));
        Check(local.Contains("FullScreenMonitor="+lg+"\r\n")&&local.Contains("SoundDeviceId="+endpoint));
        Check(remote.Contains("FullScreenMonitor="+virtualScreen+"\r\n")&&remote.Contains("SoundDeviceId="+second));
        Check(!remote.Contains(endpoint)&&!local.Contains(second));
        foreach(var ini in new[]{local,remote}){
            Check(ini.Contains("ExitAfterPlayBack=1\r\n"));
            Check(ini.Contains(@"[Filters\MPC Audio Renderer]")&&ini.Contains("AudioRenderer=MPC Audio Renderer"));
            Check(ini.Contains("PreventMinimize=1")&&ini.Contains("KeepHistory=0")&&ini.Contains("DualAudioOtput=0"));
        }
        Check(Rejects(()=>DualMpcProfile.Settings("other",lg,endpoint)));
        Check(Rejects(()=>DualMpcProfile.Settings("local","default",endpoint)));
        Check(Rejects(()=>DualMpcProfile.Settings("local",lg,null)));
        Check(Rejects(()=>DualMpcProfile.Settings("remote",lg,"default")));
    }
}
