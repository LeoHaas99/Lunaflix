using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Threading;

// The clear part of the overlay passes clicks through to MPC-BE. Leave the
// first click alone and suppress only the second click on that fullscreen
// window, including while the overlay is hidden. No MPC settings are changed.
internal sealed class PlayerMouse : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Point {public int x,y;}
    [StructLayout(LayoutKind.Sequential)] struct MouseEvent {public Point point;public uint data,flags,time;}
    delegate IntPtr MouseProc(int code,IntPtr message,IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,MouseProc callback,IntPtr module,uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr message,IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window,int flag);
    [DllImport("user32.dll")] static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    const int LeftDown=0x201,LeftUp=0x202;

    readonly IntPtr player;
    readonly Func<bool> fullscreen;
    volatile Dispatcher dispatcher;
    volatile bool stopped;
    readonly Clicks clicks=new Clicks();

    public PlayerMouse(IntPtr target,Func<bool> isFullscreen) {
        player=target;
        fullscreen=isFullscreen;
        // A blocked renderer or a busy WPF thread must never delay the mouse.
        new Thread(Listen){IsBackground=true,Name="Lunaflix fullscreen clicks"}.Start();
    }
    void Listen() {
        dispatcher=Dispatcher.CurrentDispatcher;
        if(stopped)return;
        MouseProc callback=Filter;
        var hook=SetWindowsHookEx(14,callback,GetModuleHandle(null),0); // WH_MOUSE_LL
        if(hook==IntPtr.Zero)return;
        try {Dispatcher.Run();}
        finally {UnhookWindowsHookEx(hook);GC.KeepAlive(callback);}
    }
    public void Dispose() {
        stopped=true;
        var loop=dispatcher;
        if(loop!=null)loop.BeginInvokeShutdown(DispatcherPriority.Send);
    }

    internal sealed class Clicks {
        bool first,suppressUp;
        uint lastTime;
        int lastX,lastY;
        public bool Down(bool video,uint time,int x,int y) {
            suppressUp=false;
            if(!video){first=false;return false;}
            if(first && unchecked(time-lastTime)<=GetDoubleClickTime() &&
                Math.Abs(x-lastX)*2<=GetSystemMetrics(36) && Math.Abs(y-lastY)*2<=GetSystemMetrics(37)){
                suppressUp=true;
                return true;
            }
            lastTime=time;lastX=x;lastY=y;
            first=true;
            return false;
        }
        public bool Up() {
            bool suppress=suppressUp;
            suppressUp=false;
            return suppress;
        }
    }
    IntPtr Filter(int code,IntPtr message,IntPtr data) {
        if(code==0 && !stopped){
            if(message==new IntPtr(LeftDown)){
                var click=(MouseEvent)Marshal.PtrToStructure(data,typeof(MouseEvent));
                // Exclude the overlay's own buttons, native menus, other
                // programs and any other instance of MPC-BE.
                bool video=GetAncestor(WindowFromPoint(click.point),2)==player && fullscreen();
                if(clicks.Down(video,click.time,click.point.x,click.point.y))return new IntPtr(1);
            }else if(message==new IntPtr(LeftUp) && clicks.Up())return new IntPtr(1);
        }
        return CallNextHookEx(IntPtr.Zero,code,message,data);
    }
}
