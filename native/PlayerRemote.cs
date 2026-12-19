using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

internal enum RemoteKey { None=0, OK=13, Back=27, Left=37, Up=38, Right=39, Down=40 }

// Use the same clock for keyboard-style remotes and gamepads. Separate taps
// always start over, even if the previous key-up was between display ticks.
internal sealed class DirectionRepeat {
    public RemoteKey Key {get;private set;}
    long started,next;
    public void Press(RemoteKey key,long now) {
        Key=key>=RemoteKey.Left?key:RemoteKey.None;
        started=now;
        next=now+400;
    }
    public long Poll(bool down,bool timeline,long now) {
        if(!down)Key=RemoteKey.None;
        if(Key==RemoteKey.None || now<next)return 0;
        // Allow time to decode the new frame. Never queue a burst of seeks
        // to catch up after a slow frame or a busy player.
        next=now+(timeline && (Key==RemoteKey.Left || Key==RemoteKey.Right)?250:135);
        return now-started;
    }
}

// The player retains focus. Register only navigation keys, and only during
// foreground fullscreen playback. Native dialogs continue to own their keys.
internal sealed class PlayerRemote : IDisposable {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h,int id,uint modifiers,int key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h,int id);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    delegate void WindowEvent(IntPtr hook,uint ev,IntPtr h,int obj,int child,uint thread,uint ms);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min,uint max,IntPtr module,WindowEvent callback,uint process,uint thread,uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [StructLayout(LayoutKind.Sequential)] struct PadState {
        public uint packet;
        public ushort buttons;
        public byte leftTrigger,rightTrigger;
        public short lx,ly,rx,ry;
    }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(int slot,out PadState state);

    readonly IntPtr handle,target,hook;
    readonly WindowEvent onFocus;
    readonly Action<RemoteKey,long> send;
    readonly DirectionRepeat repeat=new DirectionRepeat();
    static readonly int[] Keys={13,37,38,39,40,27,8,166};
    readonly List<int> registered=new List<int>();
    readonly long[] nextCheck=new long[4];
    EventWaitHandle enter;
    bool bound,initial,noGamepad;
    RemoteKey held,lastKey;
    long lastAt,retryAt;
    bool lastPad;
    const int Base=0x4100;

    public PlayerRemote(IntPtr window,IntPtr player,Action<RemoteKey,long> action) {
        handle=window;target=player;send=action;
        onFocus=delegate(IntPtr token,uint ev,IntPtr h,int obj,int child,uint thread,uint ms){
            // Release on a foreground switch or a native menu opening, without
            // waiting for the next display tick.
            if(bound && (GetForegroundWindow()!=target || ((ev==4 || ev==6) && h==target)))Release();
        };
        hook=SetWinEventHook(3,7,IntPtr.Zero,onFocus,0,0,0);
    }
    public void Bind(long now) {
        if(bound && (registered.Count==Keys.Length || now<retryAt))return;
        if(GetForegroundWindow()!=target)return;
        if(!bound){
            bound=true;initial=true;
            Array.Clear(nextCheck,0,nextCheck.Length);
        }
        // When MPC reuses its window the previous overlay can still be
        // releasing its keys. Retry just those registrations that failed.
        retryAt=now+500;
        foreach(int vk in Keys){
            if(registered.Contains(vk))continue;
            if(!RegisterHotKey(handle,Base+vk,0x4000u,vk))continue; // MOD_NOREPEAT
            registered.Add(vk);
            if(vk==13){
                // AIR-300 also generates a raw Enter report in TV-Return.
                uint pid;GetWindowThreadProcessId(target,out pid);
                enter=new EventWaitHandle(true,EventResetMode.ManualReset,@"Local\Lunaflix.Player.Enter."+pid);
            }
        }
    }
    public void Release() {
        bound=false;
        foreach(int vk in registered)UnregisterHotKey(handle,Base+vk);
        registered.Clear();
        if(enter!=null){enter.Dispose();enter=null;}
        ResetInput();
    }
    public void ResetInput(){
        initial=true;
        held=lastKey=RemoteKey.None;
        repeat.Press(RemoteKey.None,0);
    }
    public void Dispose() {
        Release();
        if(hook!=IntPtr.Zero)UnhookWinEvent(hook);
    }

    internal static RemoteKey Keyboard(int vk) {
        switch(vk){
            case 8: case 27: case 166:return RemoteKey.Back;
            case 13: case 37: case 38: case 39: case 40:return (RemoteKey)vk;
            default:return RemoteKey.None;
        }
    }
    public void Hotkey(int id,long now) {
        int vk=id-Base;
        if(bound && registered.Contains(vk))Dispatch(Keyboard(vk),false,now);
    }
    internal static RemoteKey Gamepad(int buttons) {
        if((buttons&0x2000)!=0)return RemoteKey.Back;
        if((buttons&0x1000)!=0)return RemoteKey.OK;
        if((buttons&1)!=0)return RemoteKey.Up;
        if((buttons&2)!=0)return RemoteKey.Down;
        if((buttons&4)!=0)return RemoteKey.Left;
        if((buttons&8)!=0)return RemoteKey.Right;
        return RemoteKey.None;
    }
    RemoteKey ReadPad(long now) {
        if(noGamepad)return RemoteKey.None;
        var key=RemoteKey.None;
        try {
            for(int slot=0;slot<4;slot++) {
                if(now<nextCheck[slot])continue;
                PadState state;
                if(XInputGetState(slot,out state)!=0){nextCheck[slot]=now+1500;continue;}
                key=Gamepad(state.buttons);
                if(key!=RemoteKey.None)break;
            }
        }catch(DllNotFoundException){noGamepad=true;}
        return key;
    }
    public void Poll(long now,bool timeline) {
        if(!bound)return;
        // Ignore a held A button that launched the movie.
        var key=ReadPad(now);
        if(!initial && key!=held && key!=RemoteKey.None)Dispatch(key,true,now);
        held=key;
        initial=false;
        var arrow=repeat.Key;
        if(arrow==RemoteKey.None)return;
        // Check only the active navigation key while the player owns it.
        bool down=key==arrow || (registered.Contains((int)arrow) && GetAsyncKeyState((int)arrow)<0);
        long duration=repeat.Poll(down,timeline,now);
        if(duration>0)send(arrow,duration);
    }
    void Dispatch(RemoteKey key,bool pad,long now) {
        // Some streaming clients mirror a single press over both channels.
        if(key==lastKey && pad!=lastPad && now-lastAt<BlackScreenInput.MirrorDelay)return;
        lastPad=pad;lastKey=key;lastAt=now;
        repeat.Press(key,now);
        send(key,0);
    }
}
