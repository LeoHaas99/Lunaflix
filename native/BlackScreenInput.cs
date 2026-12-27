using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// The PC's AIR-300 can close the local player. A streamed instance has
// its own Back signal, even while Windows is activating a new window.
internal static class PlayerSignals {
    internal const string DualTV=@"Local\Lunaflix.DualTV";
    internal static bool Exists(string name){
        EventWaitHandle signal;
        if(!EventWaitHandle.TryOpenExisting(name,out signal))return false;
        signal.Dispose();
        return true;
    }
    internal static string Ready(string channel){return @"Local\"+channel+".Ready";}
    internal static string BetweenEpisodes(int overlay){return @"Local\Lunaflix.Player.Next."+overlay;}
    internal static bool HoldingCover(int overlay){
        return Exists(BetweenEpisodes(overlay));
    }
    internal static string Close(uint pid,bool streamed){
        return (streamed?@"Local\Lunaflix.Moonlight.Close.":@"Local\Lunaflix.TV.Close.")+pid;
    }
    internal static bool Streamed(uint pid){
        return Exists(Close(pid,true));
    }
}

// The receiver signals only the fullscreen overlay for this MPC process.
// While either screen is black the next remote button goes to Wake instead.
internal sealed class BlackScreenInput {
    internal const int MirrorDelay=110;
    internal const string WakeName=@"Local\Lunaflix.BlackScreen.Wake";
    internal static string RequestName(uint pid){return @"Local\Lunaflix.Player.BlackScreen."+pid;}
    internal static bool Signal(string name){
        EventWaitHandle signal;
        if(!EventWaitHandle.TryOpenExisting(name,out signal))return false;
        using(signal)return signal.Set();
    }

    [StructLayout(LayoutKind.Sequential)] struct PadState {
        public uint packet;
        public ushort buttons;
        public byte leftTrigger,rightTrigger;
        public short lx,ly,rx,ry;
    }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(int slot,out PadState state);
    readonly Stopwatch opened=Stopwatch.StartNew();
    readonly int[] previous=new int[4];
    readonly Stopwatch releasing=new Stopwatch();
    bool noPads,openingPadOK;
    int waitingSlot=-1,waitingButtons;

    public BlackScreenInput(){
        // An OK/A held from opening the screen must not immediately dismiss it.
        for(int slot=0;slot<previous.Length;slot++){
            previous[slot]=ReadButtons(slot);
            if((previous[slot]&0x1000)!=0)openingPadOK=true;
        }
    }
    public bool AwaitingMirror {get{return openingPadOK && opened.ElapsedMilliseconds<MirrorDelay;}}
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
    internal static int NewButtons(int before,int now,long sinceOpen){
        // Moonlight can send the same OK as Enter and A, in either order.
        int pressed=now&~before;
        return sinceOpen<MirrorDelay?pressed&~0x1000:pressed;
    }
    public bool PadPressed(){
        if(waitingSlot>=0){
            // Let the launching app regain focus after the wake button has
            // been released, so it cannot also activate the focused control.
            return (ReadButtons(waitingSlot)&waitingButtons)==0||releasing.ElapsedMilliseconds>=400;
        }
        for(int slot=0;slot<previous.Length;slot++){
            int now=ReadButtons(slot),pressed=NewButtons(previous[slot],now,opened.ElapsedMilliseconds);
            previous[slot]=now;
            if(pressed!=0){
                waitingSlot=slot;waitingButtons=pressed;releasing.Start();return false;
            }
        }
        return false;
    }
    internal static bool WakeMessage(int message,long flags){
        switch(message){
            case 0x100: case 0x104: // key/syskey down, ignore autorepeat from the opening key
                return (flags&0x40000000)==0;
            case 0x201: case 0x204: case 0x207: case 0x20b: // left, right, middle, X
            case 0x246: // pointer down
            case 0x319: // WM_APPCOMMAND
                return true;
            default:return false; // moving the pointer and releasing buttons do nothing
        }
    }
}
