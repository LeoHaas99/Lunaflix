using System;
using System.Runtime.InteropServices;

// WinForms normally raises FormClosing as soon as Windows *asks* about
// shutdown. Keep the session intact until Windows actually commits to it.
internal sealed class DualSession {
    [DllImport("kernel32.dll")]static extern bool SetProcessShutdownParameters(uint level,uint flags);
    internal static void CloseEarly(){
        // Let the player, server and display helper outlive our cleanup.
        if(!SetProcessShutdownParameters(0x380,0))throw new Exception("Windows could not set Dual TV shutdown order.");
    }
    internal bool Pending {get;private set;}
    internal bool Ending {get;private set;}
    internal bool Handle(int message,IntPtr confirmed,Action cleanup,out IntPtr result){
        result=IntPtr.Zero;
        if(message==0x11){ // WM_QUERYENDSESSION
            Pending=true;result=new IntPtr(1);return true;
        }
        if(message!=0x16)return false; // WM_ENDSESSION
        Pending=false;
        if(confirmed!=IntPtr.Zero&&!Ending){
            Ending=true;
            cleanup();
        }
        return true;
    }
    // The home-network shortcut and TV may start later than the server.
    // Only read-only discovery is retried, never an administrator prompt.
    internal static void WaitForDesktop(Action probe,Func<bool> canceled,Action<int> delay){
        for(int i=0;i<46;i++){
            if(canceled())throw new OperationCanceledException();
            try{probe();return;}
            catch(Exception e){
                if(i==45)throw new Exception("Could not resume Dual TV at sign-in. "+e.Message);
            }
            delay(2000);
        }
    }
}
