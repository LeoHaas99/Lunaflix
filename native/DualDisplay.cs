using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

// The sole elevated component. It stages one pinned, signed display package.
// It watches the exact owner process and removes only our own device.
internal static class DualDisplay {
    [DllImport("setupapi.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool SetupCopyOEMInf(string inf,string path,int media,int style,StringBuilder destination,int size,IntPtr required,IntPtr component);
    [DllImport("setupapi.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool SetupUninstallOEMInf(string name,int flags,IntPtr reserved);
    static string Package(string file,string digest){
        string path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"vdd","MttVDD."+file);
        using(var sha=SHA256.Create())using(var input=File.OpenRead(path)){
            if(BitConverter.ToString(sha.ComputeHash(input)).Replace("-","")!=digest)throw new InvalidDataException();
        }
        return path;
    }
    [StructLayout(LayoutKind.Sequential)] struct DeviceData{
        public int size;
        public Guid type;
        public uint id;
        public IntPtr reserved;
    }
    [DllImport("setupapi.dll",SetLastError=true)]
    static extern IntPtr SetupDiCreateDeviceInfoList(ref Guid type,IntPtr owner);
    [DllImport("setupapi.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool SetupDiCreateDeviceInfo(IntPtr set,string name,ref Guid type,string description,IntPtr owner,uint flags,ref DeviceData data);
    [DllImport("setupapi.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool SetupDiSetDeviceRegistryProperty(IntPtr set,ref DeviceData data,uint key,byte[] bytes,int length);
    [DllImport("setupapi.dll",SetLastError=true)]
    static extern bool SetupDiCallClassInstaller(uint action,IntPtr set,ref DeviceData data);
    [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

    [DllImport("newdev.dll",SetLastError=true)]
    static extern bool DiInstallDevice(IntPtr owner,IntPtr set,ref DeviceData data,IntPtr driver,uint flags,out bool reboot);
    static int RootDisplay(Process owner){
        var type=new Guid("4d36e968-e325-11ce-bfc1-08002be10318");
        var set=SetupDiCreateDeviceInfoList(ref type,IntPtr.Zero);
        if(set==new IntPtr(-1))return Marshal.GetLastWin32Error();
        var data=new DeviceData{size=Marshal.SizeOf(typeof(DeviceData))};
        bool registered=false,removed=false;
        try{
            if(!SetupDiCreateDeviceInfo(set,@"ROOT\LUNAFLIXDUAL\0000",ref type,"Lunaflix temporary display",IntPtr.Zero,0,ref data))
                return Marshal.GetLastWin32Error();
            var id=Encoding.Unicode.GetBytes("Root\\MttVDD\0\0");
            if(!SetupDiSetDeviceRegistryProperty(set,ref data,1,id,id.Length)||
               !SetupDiCallClassInstaller(0x19,set,ref data))return Marshal.GetLastWin32Error();
            registered=true;
            bool reboot;
            if(!DiInstallDevice(IntPtr.Zero,set,ref data,IntPtr.Zero,0,out reboot))return Marshal.GetLastWin32Error();
            if(reboot)return 3010;
            using(var stop=EventWaitHandle.OpenExisting(@"Local\Lunaflix.Display.End."+owner.Id)){
                while(!owner.WaitForExit(300)&&!stop.WaitOne(0)){}
            }
        }finally{
            if(registered)removed=SetupDiCallClassInstaller(5,set,ref data);
            SetupDiDestroyDeviceInfoList(set);
        }
        return removed?0:23;
    }
    [DllImport("kernel32.dll")]static extern bool SetProcessShutdownParameters(uint level,uint flags);
    static int Main(string[] args){
        try{
            int pid;
            if(args.Length!=1||!int.TryParse(args[0],out pid))return 10;
            using(var owner=Process.GetProcessById(pid)){
                if(owner.ProcessName!="Lunaflix-Dual"||owner.HasExited)return 11;
                // Stay available for the owner's synchronous sign-out cleanup.
                if(!SetProcessShutdownParameters(0x180,0))return 12;
                string inf=Package("inf","2CB2BBF71A3174BC37E5E12BE245EB8B767B6B3AAC0AB2B36DA55CCC61F943B9");
                Package("dll","B0E39E6EA01171F1DCA7B047D09100400F40883CE6A4FE1B37EB80AC095D7828");
                Package("cat","EE3501E3120210E16CF198B57CAC55B23F4AD41A58F597199D99C47D6A5F5AC8");
                var published=new StringBuilder(1024);
                bool staged=SetupCopyOEMInf(inf,null,1,8,published,published.Capacity,IntPtr.Zero,IntPtr.Zero);
                int error=Marshal.GetLastWin32Error();
                if(!staged&&error!=80)return error;
                int result;
                try{
                    result=RootDisplay(owner);
                }
                finally{
                    string name=Path.GetFileName(published.ToString());
                    if(staged&&Regex.IsMatch(name,@"^oem[0-9]+\.inf$",RegexOptions.IgnoreCase)){
                        for(int i=0;i<20;i++){
                            Thread.Sleep(500);
                            if(SetupUninstallOEMInf(name,0,IntPtr.Zero))break;
                            if(i==19)result=22;
                        }
                    }
                }
                return result;
            }
        }catch(Exception e){return e.HResult;}
    }
}
