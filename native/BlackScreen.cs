using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Library cover. The fullscreen player draws black in its own window.
internal sealed class BlackScreen : Form, IMessageFilter {
    const int SetCursorMessage=0x20,AppCommand=0x319;
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from,uint to,bool attach);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
    [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr cursor);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer{Interval=25};
    readonly EventWaitHandle wake;
    readonly IntPtr target;
    BlackScreenInput input;
    internal BlackScreen(IntPtr origin,EventWaitHandle signal){
        target=origin;wake=signal;
        Text="Lunaflix Black Screen";
        FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual;
        AutoScaleMode=AutoScaleMode.None;
        BackColor=Color.Black;
        TopMost=true;
        Bounds=Screen.FromHandle(origin).Bounds;
        timer.Tick+=Tick;
    }
    public static void Run(IntPtr origin){
        if(origin==IntPtr.Zero||GetForegroundWindow()!=origin)return;
        try{
            bool first;
            using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,BlackScreenInput.WakeName,out first)){
                if(!first)return;
                SetThreadDpiAwarenessContext(new IntPtr(-4));
                using(var screen=new BlackScreen(origin,signal)){
                    ShowWindow(screen.Handle,0); // consume hidden launcher startup state
                    if(GetForegroundWindow()!=origin)return;
                    Application.AddMessageFilter(screen);
                    try{Application.Run(screen);}
                    finally{Application.RemoveMessageFilter(screen);}
                }
            }
        }catch(Exception error){Debug.WriteLine(error);}
    }
    protected override void OnShown(EventArgs e){
        base.OnShown(e);
        if(IsDisposed)return;
        var front=GetForegroundWindow();
        if(front==target){
            // The launcher or receiver may be on a different input queue.
            uint pid,from=GetCurrentThreadId(),to=GetWindowThreadProcessId(target,out pid);
            bool joined=from!=to&&AttachThreadInput(from,to,true);
            try{if(GetForegroundWindow()==target)SetForegroundWindow(Handle);}
            finally{if(joined)AttachThreadInput(from,to,false);}
        }
        if(GetForegroundWindow()!=Handle){Close();return;}
        SetCursor(IntPtr.Zero);
        input=new BlackScreenInput();
        timer.Start();
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        timer.Stop();
        // Return keys to the original window, unless the user switched apps.
        if(GetForegroundWindow()==Handle && IsWindow(target))SetForegroundWindow(target);
        base.OnFormClosing(e);
    }
    void Tick(object sender,EventArgs args){
        if(GetForegroundWindow()!=Handle||wake.WaitOne(0)||input.PadPressed())Close();
    }
    public bool PreFilterMessage(ref Message message){
        if(!IsHandleCreated||message.HWnd!=Handle)return false;
        if(BlackScreenInput.WakeMessage(message.Msg,message.LParam.ToInt64())){wake.Set();return true;}
        return message.Msg==0x100||message.Msg==0x104;
    }
    protected override void WndProc(ref Message message){
        if(message.Msg==SetCursorMessage){
            SetCursor(IntPtr.Zero);message.Result=new IntPtr(1);return;
        }
        if(message.Msg==AppCommand){
            wake.Set();message.Result=new IntPtr(1);return;
        }
        base.WndProc(ref message);
    }
    protected override void Dispose(bool disposing){
        if(disposing)timer.Dispose();
        base.Dispose(disposing);
    }
}
