using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

// Stay in the player's existing non-activating window. Only the controls
// animate, so the black background cannot inherit their fade or idle timeout.
internal sealed class PlayerBlackScreen : Border, IDisposable {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    delegate IntPtr KeyProc(int code,IntPtr message,IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,KeyProc callback,IntPtr module,uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr message,IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);

    readonly IntPtr player;
    readonly Action<int> command;
    readonly Grid controls;
    readonly KeyProc keyboard;
    IntPtr hook;
    EventWaitHandle wake;
    BlackScreenInput input;
    bool openingOK;
    readonly bool dual;
    public bool Active {get{return input!=null;}}

    public PlayerBlackScreen(Grid controls,IntPtr player,Action<int> command,bool dualMode=false){
        dual=dualMode;
        this.controls=controls;
        this.player=player;
        this.command=command;
        keyboard=Key;
        Child=new Viewbox{Child=controls,Stretch=Stretch.Fill};
        Background=Brushes.Transparent;
        PreviewMouseDown+=delegate(object sender,MouseButtonEventArgs e){
            if(Active){e.Handled=true;if(!dual||player!=IntPtr.Zero)Dismiss();}
        };
    }
    public void Open(bool paused){
        if(Active)return;
        if(!paused)command(MpcSession.Pause);
        input=new BlackScreenInput();
        Background=Brushes.Black;
        Child.Visibility=Visibility.Hidden;
        controls.BeginAnimation(UIElement.OpacityProperty,null);
        Cursor=Cursors.None;
        ForceCursor=true;
        wake=new EventWaitHandle(false,EventResetMode.AutoReset,player==IntPtr.Zero?null:BlackScreenInput.WakeName);
        if(player!=IntPtr.Zero && GetForegroundWindow()==player){
            openingOK=GetAsyncKeyState(13)<0;
            hook=SetWindowsHookEx(13,keyboard,GetModuleHandle(null),0);
        }
        Mouse.UpdateCursor();
    }
    // MPC keeps keyboard focus. Consume the wake press only while black and
    // only over this player. Dual TV passes the reserved Moonlight keys through.
    IntPtr Key(int code,IntPtr message,IntPtr data){
        if(code==0 && Active && GetForegroundWindow()==player){
            if(dual){
                int vk=Marshal.ReadInt32(data);
                if(vk>=124&&vk<=135)return CallNextHookEx(hook,code,message,data);
            }
            if(message==new IntPtr(0x100)||message==new IntPtr(0x104)){
                if(!input.AwaitingMirror && (!openingOK || GetAsyncKeyState(13)>=0))Dismiss();
                return new IntPtr(1);
            }
            openingOK=false;
        }
        return CallNextHookEx(hook,code,message,data);
    }
    public void Dismiss(){if(wake!=null)wake.Set();}
    public bool ShouldDismiss(){return Active && (wake.WaitOne(0)||((!dual||player!=IntPtr.Zero)&&input.PadPressed()));}
    public void Close(){
        if(!Active)return;
        input=null;
        if(hook!=IntPtr.Zero){UnhookWindowsHookEx(hook);hook=IntPtr.Zero;}
        wake.Dispose();wake=null;
        Background=Brushes.Transparent;
        Child.Visibility=Visibility.Visible;
        ForceCursor=false;
        Cursor=null;
        Mouse.UpdateCursor();
    }
    public void Dispose(){Close();}
}
