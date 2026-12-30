using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// Sample the marker, not movie frames or network traffic. All decisions run
// on the player's timer. Only the count of completed redraws crosses threads.
internal sealed class RefreshWatchdog {
    long lastSample=-1,lastCount,retryAt;
    int slow;
    internal double Rate {get;private set;}

    // A playback transition breaks the streak but must not bypass the cooldown.
    internal void Reset(){lastSample=-1;slow=0;}

    internal bool Sample(long now,int hz,long count){
        // Windows can report 119 for a fractional 120 Hz mode.
        if(hz!=119&&hz!=120){Reset();return false;}
        long elapsed=now-lastSample;
        if(lastSample>=0&&elapsed<1000)return false;
        // Don't charge startup, a suspended dispatcher or a new worker.
        bool valid=lastSample>=0&&elapsed<=1500&&count>=lastCount;
        long completed=count-lastCount;
        lastSample=now;lastCount=count;
        if(!valid){slow=0;return false;}
        Rate=completed*1000.0/elapsed;
        if(Rate>=100){slow=0;return false;}
        if(++slow<3||now<retryAt)return false;
        retryAt=now+30000;
        Reset();
        return true;
    }
}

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

    [StructLayout(LayoutKind.Sequential)] struct Point {public int x,y;}
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct MonitorInfo {
        public int size;public Rect screen,work;public int flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)]public string device;
    }
    [StructLayout(LayoutKind.Explicit,Size=220)] struct Mode {
        [FieldOffset(68)]public short size;
        [FieldOffset(184)]public int rate;
    }
    [DllImport("user32.dll")]static extern IntPtr MonitorFromPoint(Point p,int flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool GetMonitorInfo(IntPtr monitor,ref MonitorInfo info);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool EnumDisplaySettings(string device,int index,ref Mode mode);

    // The primary display can be at 120 Hz even after Dual TV fell back to 60.
    internal static int DisplayRate(int x,int y){
        var monitor=MonitorFromPoint(new Point{x=x,y=y},0);
        var info=new MonitorInfo{size=Marshal.SizeOf(typeof(MonitorInfo))};
        var mode=new Mode{size=220};
        if(monitor==IntPtr.Zero||!GetMonitorInfo(monitor,ref info)||!EnumDisplaySettings(info.device,-1,ref mode))return 0;
        return mode.rate;
    }
    static void LogIncident(string line){
        ThreadPool.QueueUserWorkItem(delegate{
            try{
                var folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Lunaflix");
                Directory.CreateDirectory(folder);
                File.AppendAllText(Path.Combine(folder,"moonlight-refresh.log"),line+Environment.NewLine);
            }catch(Exception e){Debug.WriteLine(e);}
        });
    }

    readonly Func<bool> connected;
    readonly Func<int,int,int> displayRate;
    readonly Func<int> flush;
    readonly Action<string> log;
    readonly RefreshWatchdog watchdog=new RefreshWatchdog();
    Thread worker;
    volatile bool stopping;
    int left,top;
    long nextCheck,completed;
    internal MoonlightRefresh(Func<bool> connected,Func<int,int,int> displayRate=null,Func<int> flush=null,Action<string> log=null){
        this.connected=connected;
        this.displayRate=displayRate??DisplayRate;
        this.flush=flush??DwmFlush;
        this.log=log??LogIncident;
    }
    internal void ResetTiming(){watchdog.Reset();}

    // Called by the player's existing UI timer. Only the worker touches the
    // corner window, and a new one cannot start until the old one has exited.
    internal void Update(long now,bool playing,int x,int y) {
        if(!playing){Stop();return;}
        try {
            bool running=worker!=null && worker.IsAlive;
            // Never block playback waiting for a slow DwmFlush. The next
            // 50 ms tick will retry once the old window has been destroyed.
            if(running && (stopping||left!=x||top!=y)){Stop();return;}
            if(now<nextCheck)return;
            nextCheck=now+1000;
            if(!connected()){stopping=true;watchdog.Reset();return;}
            if(running){
                int hz=displayRate(x,y);
                if(watchdog.Sample(now,hz,Interlocked.Read(ref completed))){
                    Stop();
                    log(String.Format(CultureInfo.InvariantCulture,
                        "{0:O} Restart requested for Moonlight refresh on {1} Hz display after 3 slow samples, last {2:F1} redraws/s.",
                        DateTime.UtcNow,hz,watchdog.Rate));
                }
                return;
            }
            watchdog.Reset();
            left=x;top=y;stopping=false;
            worker=new Thread(Draw){IsBackground=true,Name="Moonlight refresh"};
            worker.Start();
        }catch(Exception e){Debug.WriteLine(e);stopping=true;watchdog.Reset();}
    }
    internal void Stop(){
        stopping=true;
        watchdog.Reset();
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
                if(flush()!=0)break;
                Interlocked.Increment(ref completed);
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
