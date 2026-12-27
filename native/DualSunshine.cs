using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// Do not edit the paired host, its app list or the home-network shortcut.
// Reuse its exact command line, including the bind IP, when returning to normal.
internal sealed class DualSunshine {
    static readonly string root=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string folder=Path.Combine(root,"Programs","Lunaflix TV","Sunshine");
    static readonly string exe=Path.Combine(folder,"sunshine.exe");
    static readonly string work=Path.Combine(root,"Lunaflix","Dual TV");
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    Process normal,session;
    EventWaitHandle dual;
    string arguments;
    bool stopped;
    internal bool Running {get{return session!=null&&!session.HasExited;}}
    internal static void CheckStartup(){
        var hosts=Process.GetProcessesByName("sunshine");
        try{
            if(hosts.Length!=1||!String.Equals(hosts[0].MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase)||
               (DateTime.Now-hosts[0].StartTime).TotalSeconds<3)
                throw new Exception("Waiting for the Lunaflix TV home-network shortcut.");
        }finally{foreach(var host in hosts)host.Dispose();}
    }
    internal void Find(){
        var hosts=Process.GetProcessesByName("sunshine");
        if(hosts.Length!=1||!String.Equals(hosts[0].MainModule.FileName,exe,StringComparison.OrdinalIgnoreCase))
            throw new Exception("Start the usual Lunaflix TV Sunshine host first.");
        normal=hosts[0];
        using(var process=new ManagementObject("Win32_Process.Handle='"+normal.Id+"'")){
            string command=(string)process["CommandLine"];
            string prefix="\""+exe+"\" ";
            if(!command.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)||!command.Contains(" bind_address="))
                throw new Exception("Start Sunshine using the Lunaflix TV home-network shortcut.");
            arguments=command.Substring(prefix.Length);
        }
        Idle();
    }
    static void Idle(){
        if(SunshineStream.Connected()!=false)throw new Exception("Disconnect Moonlight before starting Dual TV.");
    }
    static Process Start(string args){
        return Process.Start(new ProcessStartInfo(exe,args){
            WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true
        });
    }
    // Reserve F13–F24 on the Moonlight window before exposing the stream.
    // Unused remote buttons, including volume, are consumed by F24.
    internal static string Bindings(){
        var map=new Dictionary<int,int>{
            {37,124},{38,125},{39,126},{40,127},
            // Enter, Space, Select and Play/Pause all confirm the highlighted item.
            {13,128},{32,128},{41,128},{179,128},
            {8,129},{27,129},{166,129},{178,129},{36,130},{33,131},{34,132},
            {176,133},{177,134}
        };
        return "["+String.Join(",",Enumerable.Range(1,254).Select(i=>i+","+(map.ContainsKey(i)?map[i]:135)))+"]";
    }
    static string Log(string file){
        try{
            using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
            using(var reader=new StreamReader(stream))return reader.ReadToEnd();
        }catch(IOException){return "";}
    }
    // Sunshine's output_name is a display UUID. Windows DISPLAY numbers
    // alone are unstable across sessions and may be reused by another screen.
    internal string DisplayId(string log,string screen){
        int p=log.IndexOf("Currently available display devices:",StringComparison.Ordinal);
        if(p<0)return null;
        int begin=log.IndexOf('[',p),end=log.IndexOf("\n]",p,StringComparison.Ordinal);
        if(begin<0||end<begin)return null;
        var devices=json.Deserialize<Dictionary<string,object>[]>(log.Substring(begin,end+2-begin));
        foreach(var d in devices){
            if((string)d["display_name"]!=screen||d["info"]==null)continue;
            var info=(Dictionary<string,object>)d["info"];
            var size=(Dictionary<string,object>)info["resolution"];
            Guid guid;
            if((bool)info["primary"]||(int)size["width"]!=3840||(int)size["height"]!=2160||
               (string)info["hdr_state"]!="Enabled"||!Guid.TryParse((string)d["device_id"],out guid))break;
            return guid.ToString("B");
        }
        throw new Exception("Sunshine could not confirm the separate 4K HDR screen.");
    }
    internal void Open(DualScreens screens,string sink,Func<bool> canceled){
        Directory.CreateDirectory(work);
        string apps=Path.Combine(work,"apps.json");
        string logo=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..","public","lunaflix-logo.png"));
        var tv=new Dictionary<string,string>{{"name","Lunaflix TV"},{"image-path",logo}};
        File.WriteAllText(apps,json.Serialize(new {env=new Dictionary<string,string>(),apps=new[]{tv}}),new UTF8Encoding(false));
        var options=new[]{
            "file_apps="+apps,"audio_sink="+sink,"virtual_sink=Lunaflix-Pinned-Output",
            "install_steam_audio_drivers=disabled","stream_audio=enabled",
            "keyboard=enabled","keybindings="+Bindings(),"key_repeat_frequency=7",
            "controller=disabled","mouse=disabled","native_pen_touch=disabled","always_send_scancodes=disabled",
            "dd_configuration_option=verify_only","dd_hdr_option=disabled","dd_resolution_option=disabled",
            "dd_refresh_rate_option=disabled","system_tray=disabled","upnp=disabled","min_log_level=info"
        };
        string common=arguments+" "+String.Join(" ",options.Select(o=>"\""+o+"\""));
        if(canceled())throw new OperationCanceledException();
        Idle();
        // A delayed normal-mode LG launch can miss the one-shot cancel.
        // Only the dual host may handle disconnects while it owns Sunshine.
        dual=new EventWaitHandle(false,EventResetMode.ManualReset,PlayerSignals.DualTV);
        BlackScreenInput.Signal(@"Local\Lunaflix.Moonlight.Cancel");
        normal.Kill();stopped=true;
        if(!normal.WaitForExit(6000))throw new Exception("The existing host is busy.");
        string id=null;
        foreach(bool probe in new[]{true,false}){
            if(canceled())throw new OperationCanceledException();
            string log=Path.Combine(work,probe?"display.log":"session.log");
            if(File.Exists(log))File.Delete(log);
            session=Start(common+" \"log_path="+log+"\" "+(probe?"bind_address=127.0.0.1":"output_name="+id));
            var timer=Stopwatch.StartNew();
            while(true){
                if(canceled())throw new OperationCanceledException();
                if(timer.Elapsed.TotalSeconds>75||session.WaitForExit(200))
                    throw new Exception("The Dual TV Sunshine host did not start. Check "+Path.GetFileName(log)+".");
                string content=Log(log);
                string actual=DisplayId(content,screens.Virtual);
                if(actual==null)continue;
                if(probe){id=actual;Stop();break;}
                if(actual!=id||!content.Contains("'output_name' = "+id)||
                    !content.Contains("'audio_sink' = "+sink)||!content.Contains("'keybindings' = "+Bindings())||
                    !content.Contains("'mouse' = disabled")||!content.Contains("'controller' = disabled"))
                    throw new Exception("Sunshine did not confirm separate display, sound and remote settings.");
                if(content.Contains("Configuration UI available at")&&content.Contains("Found HEVC encoder: hevc_nvenc"))break;
            }
        }
    }
    internal void Stop(){
        if(session==null)return;
        if(!session.HasExited){
            session.Kill();
            if(!session.WaitForExit(5000))throw new Exception("The temporary Sunshine session did not close.");
        }
        session.Dispose();session=null;
    }
    internal void Restore(bool ending){
        if(dual!=null){dual.Dispose();dual=null;}
        if(!ending&&stopped&&Process.GetProcessesByName("sunshine").Length==0){
            // Let the shell own the normal host. It must not inherit Node's
            // control pipes or be tied to the temporary process lifetime.
            using(var restored=Process.Start(new ProcessStartInfo(exe,arguments){
                WorkingDirectory=folder,UseShellExecute=true,WindowStyle=ProcessWindowStyle.Hidden})){
                if(restored==null||restored.WaitForExit(1000))throw new Exception("Restart the Lunaflix TV home-network shortcut.");
            }
        }
        if(normal!=null)normal.Dispose();
    }
}
