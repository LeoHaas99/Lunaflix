using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// One opaque window on the originating monitor. Taking focus lets the player
// release its hotkeys and hides its controls without changing playback state.
internal sealed class BlackScreen : Form, IMessageFilter {
    const string WakeName=@"Local\Lunaflix.BlackScreen.Wake";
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
    [StructLayout(LayoutKind.Sequential)] struct PadState {
        public uint packet;
        public ushort buttons;
        public byte leftTrigger,rightTrigger;
        public short lx,ly,rx,ry;
    }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(int slot,out PadState state);

    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer{Interval=25};
    readonly EventWaitHandle wake;
    readonly int[] previous=new int[4];
    readonly Stopwatch releasing=new Stopwatch();
    readonly IntPtr target;
    bool noPads;
    int waitingSlot=-1,waitingButtons;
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
    public static bool Wake(){
        EventWaitHandle signal;
        if(!EventWaitHandle.TryOpenExisting(WakeName,out signal))return false;
        using(signal)return signal.Set();
    }
    public static void Run(IntPtr origin){
        if(origin==IntPtr.Zero||GetForegroundWindow()!=origin)return;
        try{
            bool first;
            using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,WakeName,out first)){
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
        // A held Moonlight OK/A may be what opened this window.
        for(int slot=0;slot<previous.Length;slot++)previous[slot]=ReadButtons(slot);
        timer.Start();
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        timer.Stop();
        // Return keys to the original window, unless the user switched apps.
        if(GetForegroundWindow()==Handle && IsWindow(target))SetForegroundWindow(target);
        base.OnFormClosing(e);
    }
    internal static int Buttons(ushort digital,byte left,byte right){
        return digital|(left>30?0x10000:0)|(right>30?0x20000:0);
    }
    int ReadButtons(int slot){
        if(noPads)return 0;
        try{
            PadState pad;
            if(XInputGetState(slot,out pad)==0)return Buttons(pad.buttons,pad.leftTrigger,pad.rightTrigger);
        }catch(DllNotFoundException){noPads=true;}
        return 0;
    }
    internal static int NewButtons(int before,int now){return now&~before;}
    void Tick(object sender,EventArgs args){
        if(GetForegroundWindow()!=Handle||wake.WaitOne(0)){Close();return;}
        if(waitingSlot>=0){
            // Let the launching app regain focus after the wake button has
            // been released, so it cannot also activate the focused control.
            if((ReadButtons(waitingSlot)&waitingButtons)==0||releasing.ElapsedMilliseconds>=400)Close();
            return;
        }
        for(int slot=0;slot<previous.Length;slot++){
            int now=ReadButtons(slot),pressed=NewButtons(previous[slot],now);
            previous[slot]=now;
            if(pressed!=0){
                waitingSlot=slot;waitingButtons=pressed;releasing.Start();return;
            }
        }
    }
    internal static bool WakeMessage(int message,long flags){
        switch(message){
            case 0x100: case 0x104: // key/syskey down, ignore autorepeat from the opening key
                return (flags&0x40000000)==0;
            case 0x201: case 0x204: case 0x207: case 0x20b: // left, right, middle, X
            case 0x246: // pointer down
            case AppCommand:
                return true;
            default:return false; // moving the pointer and releasing buttons do nothing
        }
    }
    public bool PreFilterMessage(ref Message message){
        if(!IsHandleCreated||message.HWnd!=Handle)return false;
        if(WakeMessage(message.Msg,message.LParam.ToInt64())){wake.Set();return true;}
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
