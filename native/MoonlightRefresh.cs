using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// A film only changes the desktop about 24 times per second. Give Sunshine a
// small change every display refresh, independently of the WPF controls.
internal sealed class MoonlightRefresh : IDisposable {
    const int Size=4;
    const uint Topmost=8,Transparent=0x20,ToolWindow=0x80,Layered=0x80000,NoActivate=0x08000000;
    [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
    [StructLayout(LayoutKind.Sequential)] struct Message {
        public IntPtr window;public uint id;public IntPtr w,l;public uint time;public int x,y;public uint reserved;
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateWindowEx(uint ex,string cls,string name,uint style,int x,int y,int width,int height,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr data);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h,uint color,byte alpha,uint flags);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
    [DllImport("user32.dll")] static extern int FillRect(IntPtr dc,ref Rect r,IntPtr brush);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool PeekMessage(out Message m,IntPtr h,uint first,uint last,uint remove);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr DispatchMessage(ref Message m);
    [DllImport("gdi32.dll")] static extern IntPtr CreateSolidBrush(uint color);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    [DllImport("iphlpapi.dll")] static extern uint GetExtendedUdpTable([Out] byte[] table,ref int bytes,bool sort,int family,int tableClass,uint reserved);

    // Sunshine binds consecutive video, control and audio UDP ports only
    // during a stream. Match the owner too, without assuming a fixed base port.
    internal static bool HasStream() {
        int bytes=0;
        const int IPv4=2,OwnerPid=1;
        if(GetExtendedUdpTable(null,ref bytes,false,IPv4,OwnerPid,0)!=122 || bytes<4)return false;
        var table=new byte[bytes];
        if(GetExtendedUdpTable(table,ref bytes,false,IPv4,OwnerPid,0)!=0)return false;
        bool connected=false;
        foreach(var host in Process.GetProcessesByName("sunshine")){
            using(host)connected|=OwnsStreamPorts(table,host.Id);
        }
        return connected;
    }
    internal static bool OwnsStreamPorts(byte[] table,int pid) {
        int count=BitConverter.ToInt32(table,0);
        var ports=new HashSet<int>();
        // MIB_UDPROW_OWNER_PID = IPv4 address, network-order port, PID.
        for(int i=0,offset=4;i<count;i++,offset+=12)
            if(BitConverter.ToInt32(table,offset+8)==pid)
                ports.Add(table[offset+4]*256+table[offset+5]);
        foreach(int port in ports)if(ports.Contains(port+1)&&ports.Contains(port+2))return true;
        return false;
    }

    readonly Func<bool> connected;
    Thread worker;
    volatile bool stopping;
    int left,top;
    long nextCheck;
    internal MoonlightRefresh(Func<bool> connected){this.connected=connected;}

    // Called by the player's existing UI timer. Only the worker touches the
    // corner window, and a new one cannot start until the old one has exited.
    internal void Update(long now,bool playing,int x,int y) {
        if(!playing){Stop();return;}
        try {
            bool running=worker!=null && worker.IsAlive;
            if(running && (stopping||left!=x||top!=y)){Stop();return;}
            if(now<nextCheck)return;
            nextCheck=now+1000;
            if(!connected()){stopping=true;return;}
            if(running)return;
            left=x;top=y;stopping=false;
            worker=new Thread(Draw){IsBackground=true,Name="Moonlight refresh"};
            worker.Start();
        }catch(Exception e){Debug.WriteLine(e);stopping=true;}
    }
    internal void Stop(){
        stopping=true;
        nextCheck=0;
    }
    public void Dispose(){
        Stop();
        if(worker!=null && worker.IsAlive)worker.Join(250);
    }

    void Draw(){
        IntPtr h=IntPtr.Zero,dc=IntPtr.Zero,dark=IntPtr.Zero,light=IntPtr.Zero;
        try {
            h=CreateWindowEx(Topmost|Transparent|ToolWindow|Layered|NoActivate,"STATIC","Lunaflix Moonlight",
                0x80000004,left,top,Size,Size,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero); // WS_POPUP | SS_BLACKRECT
            if(h==IntPtr.Zero || !SetLayeredWindowAttributes(h,0,255,2) ||
               !SetWindowPos(h,new IntPtr(-1),left,top,Size,Size,0x50))return; // show without activation
            dc=GetDC(h);
            dark=CreateSolidBrush(0x010101);light=CreateSolidBrush(0x0c0c0c);
            if(dc==IntPtr.Zero || dark==IntPtr.Zero || light==IntPtr.Zero)return;
            var area=new Rect{right=Size,bottom=Size};
            bool alternate=false;
            while(!stopping){
                Message m;
                while(PeekMessage(out m,h,0,0,1))DispatchMessage(ref m);
                if(FillRect(dc,ref area,alternate?dark:light)==0 || !GdiFlush())break;
                alternate=!alternate;
                if(DwmFlush()!=0)break;
            }
        }catch(Exception e){Debug.WriteLine(e);}
        finally {
            if(dc!=IntPtr.Zero)ReleaseDC(h,dc);
            if(h!=IntPtr.Zero)DestroyWindow(h);
            if(dark!=IntPtr.Zero)DeleteObject(dark);
            if(light!=IntPtr.Zero)DeleteObject(light);
        }
    }
}
