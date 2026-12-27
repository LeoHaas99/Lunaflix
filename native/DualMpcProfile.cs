using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// MPC-BE checks for an adjacent UTF-16 INI before the shared registry.
// Each room gets the installed player, a private profile and a fixed WASAPI
// endpoint. Nothing is written to the user's normal player settings/history.
internal static class DualMpcProfile {
    static readonly string[] sections={"Settings","Video","Audio","OSD","Theme","Mouse","Playlist",
        "InternalFilters","FiltersPriority",@"Filters\MPC Audio Renderer"};
    static Dictionary<string,string> Current(string section){
        var values=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        using(var key=Registry.CurrentUser.OpenSubKey(@"Software\MPC-BE\"+section)){
            if(key==null)return values;
            foreach(string name in key.GetValueNames()){
                if(String.IsNullOrEmpty(name)||name.IndexOfAny(new[]{'\r','\n','=','[',']'})>=0)continue;
                var raw=key.GetValue(name);
                if(!(raw is int)&&!(raw is string))continue;
                var value=Convert.ToString(raw,CultureInfo.InvariantCulture);
                if(value.IndexOfAny(new[]{'\r','\n','\0'})<0)values[name]=value;
            }
        }
        return values;
    }
    internal static string Settings(string room,string display,string endpoint,bool episode=false){
        if(room!="local"&&room!="remote")throw new ArgumentException("Invalid TV.");
        if(!Regex.IsMatch(display??"",@"^\\\\\.\\DISPLAY\d+$",RegexOptions.IgnoreCase))
            throw new Exception("Choose a specific Windows display.");
        Guid id;
        const string prefix="{0.0.0.00000000}.";
        if(endpoint==null||!endpoint.StartsWith(prefix)||!Guid.TryParseExact(endpoint.Substring(prefix.Length),"B",out id))
            throw new Exception("Choose a specific Windows audio output.");
        var ini=new StringBuilder();
        foreach(string section in sections){
            var values=Current(section);
            switch(section){
                case "Settings":
                    // The connected LG uses the Lunaflix overlay. Never race
                    // MPC's edge-triggered controls when the mouse moves.
                    if(room=="local"){
                        values["ControlState"]="0"; // also hide the bars before fullscreen
                        values["FullScreenCtrls"]="0";
                        values["UseFlybar"]="0";
                    }
                    values["MultipleInstances"]="1";
                    values["FullScreenMonitor"]=display;
                    values["FullScreenMonitorID"]="";
                    values["RememberWindowPos"]="0";
                    values["PreventMinimize"]="1";
                    values["ExitFullscreenAtFocusLost"]="0";
                    values["PauseMinimizedVideo"]="0";
                    values["KeepHistory"]="0";
                    values["RememberFilePos"]="0";
                    values["UseGlobalMedia"]="0";
                    // Automatic exit suppresses the player's end-of-file event.
                    values["ExitAfterPlayBack"]=episode?"0":"1";
                    values["ExitFullscreenAtTheEnd"]="0";
                    values["SearchInDirAfterPlayBack"]="0";
                    values["SearchInDirAfterPlayBackLooped"]="0";
                    values["TrayIcon"]="0";
                    break;
                case "Playlist":values["RememberMainPlaylist"]="0";break;
                case "Video":
                    values["ExclusiveFullscreen"]="0";
                    values["MPCVRFullscreenControl"]="0";
                    break;
                case "Audio":
                    values["AudioRenderer"]="MPC Audio Renderer";
                    values["AudioRenderer2"]="";
                    values["DualAudioOtput"]="0"; // MPC-BE 1.9.1's spelling
                    values["DualAudioOutput"]="0";
                    break;
                case @"Filters\MPC Audio Renderer":
                    values["SoundDeviceId"]=endpoint;
                    values["SoundDeviceName"]="";
                    values["DeviceMode"]="0"; // shared WASAPI for Sunshine loopback
                    break;
            }
            ini.AppendLine("["+section+"]");
            foreach(var item in values)ini.AppendLine(item.Key+"="+item.Value);
        }
        return ini.ToString();
    }
    internal static string Prepare(string source,string room,string display,string device,bool episode){
        if(room!="local"&&room!="remote")throw new ArgumentException("Invalid TV.");
        if(String.IsNullOrEmpty(source)||!Path.IsPathRooted(source)||!File.Exists(source)||
           !String.Equals(Path.GetFileName(source),"mpc-be64.exe",StringComparison.OrdinalIgnoreCase))
            throw new Exception("Set the installed MPC-BE x64 player in Lunaflix settings.");
        var folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Lunaflix","Dual TV",room);
        string parent=Path.GetDirectoryName(source);
        if(Path.GetFullPath(parent).Equals(folder,StringComparison.OrdinalIgnoreCase))
            throw new Exception("Choose the original MPC-BE installation.");
        Directory.CreateDirectory(folder);
        var profile=Settings(room,display,device,episode);
        foreach(string name in new[]{"mpc-be64.exe","libmfxsw64.dll","MpcVideoRenderer64.ax",
            @"Filters\MpcVideoRenderer64.ax",@"Filters\MpcImageSource64.ax",@"Filters\MpcScriptSource64.ax"}){
            string from=Path.Combine(parent,name),to=Path.Combine(folder,name);
            if(!File.Exists(from))continue;
            Directory.CreateDirectory(Path.GetDirectoryName(to));
            if(!File.Exists(to)||File.GetLastWriteTimeUtc(from)!=File.GetLastWriteTimeUtc(to)||
               new FileInfo(from).Length!=new FileInfo(to).Length)File.Copy(from,to,true);
        }
        File.WriteAllText(Path.Combine(folder,"mpc-be64.ini"),profile,Encoding.Unicode);
        return Path.Combine(folder,"mpc-be64.exe");
    }
}
