using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// Only reject moves onto the verified Moonlight display. A rectangular
// ClipCursor lock would also cut off real monitors in some desktop layouts.
internal sealed class DualPointer : IDisposable {
    delegate IntPtr MouseProc(int code,IntPtr message,IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,MouseProc callback,IntPtr module,uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr message,IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);

    internal sealed class Boundary {
        internal readonly Rectangle Local,Remote;
        internal Boundary(Rectangle local,Rectangle remote){Local=local;Remote=remote;}

        // Slide along the edge of the screen the mouse came from. If Windows
        // already put the pointer on Moonlight, bring it back to the LG.
        internal Point Limit(Point next,Rectangle source){
            if(!Remote.Contains(next))return next;
            if(source.IsEmpty||source.IntersectsWith(Remote))source=Local;
            return new Point(Math.Max(source.Left,Math.Min(next.X,source.Right-1)),
                             Math.Max(source.Top,Math.Min(next.Y,source.Bottom-1)));
        }
    }

    volatile Boundary boundary;
    WindowsFormsSynchronizationContext pump;
    Thread thread;

    internal void Update(Rectangle local,Rectangle remote){
        if(thread==null){
            // Player startup and shutdown can block the host UI for seconds.
            // The mouse callback must always have its own responsive queue.
            var ready=new TaskCompletionSource<WindowsFormsSynchronizationContext>();
            thread=new Thread(()=>Listen(ready)){IsBackground=true,Name="Dual TV pointer"};
            thread.Start();
            // A late worker must not install a hook after startup was canceled.
            if(!ready.Task.Wait(3000))ready.TrySetResult(null);
            pump=ready.Task.Result;
            if(pump==null)throw new Exception("Windows could not keep the mouse off the Moonlight display.");
        }
        var area=boundary;
        if(area==null||area.Local!=local||area.Remote!=remote)boundary=area=new Boundary(local,remote);
        // A layout change or an application can reposition the cursor without
        // sending a mouse move. Check again during normal display verification.
        Point current;
        if(GetCursorPos(out current)&&remote.Contains(current)){
            var safe=area.Limit(current,local);
            SetCursorPos(safe.X,safe.Y);
        }
    }
    internal void Suspend(){boundary=null;}
    void Listen(TaskCompletionSource<WindowsFormsSynchronizationContext> ready){
        MouseProc callback=Filter;
        IntPtr hook=IntPtr.Zero;
        try{
            using(var context=new WindowsFormsSynchronizationContext()){
                hook=SetWindowsHookEx(14,callback,GetModuleHandle(null),0); // WH_MOUSE_LL
                if(hook!=IntPtr.Zero&&ready.TrySetResult(context))Application.Run();
            }
        }catch(Exception error){System.Diagnostics.Debug.WriteLine(error);}
        finally{
            if(hook!=IntPtr.Zero)UnhookWindowsHookEx(hook);
            GC.KeepAlive(callback);
            ready.TrySetResult(null);
        }
    }
    IntPtr Filter(int code,IntPtr message,IntPtr data){
        var area=boundary;
        if(code==0&&message==new IntPtr(0x200)&&area!=null){ // WM_MOUSEMOVE
            var next=new Point(Marshal.ReadInt32(data),Marshal.ReadInt32(data,4));
            if(area.Remote.Contains(next)){
                Point current;
                if(GetCursorPos(out current)){
                    var source=area.Local.Contains(current)?area.Local:Screen.FromPoint(current).Bounds;
                    var safe=area.Limit(next,source);
                    if(current!=safe&&area==boundary)SetCursorPos(safe.X,safe.Y);
                }
                if(area==boundary)return new IntPtr(1);
            }
        }
        return CallNextHookEx(IntPtr.Zero,code,message,data);
    }
    public void Dispose(){
        Suspend();
        if(pump==null)return;
        pump.Post(_=>Application.ExitThread(),null);
        pump=null;
        thread.Join(500);
    }
}
