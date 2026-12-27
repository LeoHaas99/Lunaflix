using System;
using System.Threading;

// One watcher per LG launch, independent of playback, focus and the AIR-300
// listener. A new Sunshine launch supersedes the previous client.
internal static class MoonlightWatch {
    const string Name=@"Local\Lunaflix.Moonlight";
    const int PollMs=500;

    internal static bool Disconnected(Func<bool?> connected,Func<int,bool> canceled,Func<bool> dualActive){
        // A delayed watcher must neither adopt the dual stream nor clean up
        // a previous session after ownership has passed to the dual host.
        if(dualActive())return false;
        bool seen=false;
        int missing=0;
        for(int elapsed=0;seen || elapsed<30000;elapsed+=PollMs){
            bool? live=connected();
            if(live==true)seen=true;
            if(seen && live==false){
                // Require three full seconds between the first and last
                // negative samples. A reconnect or read failure resets this.
                if(missing*PollMs>=3000)return !dualActive();
                missing++;
            }else missing=0;
            if(canceled(PollMs))break;
        }
        return false;
    }

    internal static void Run(bool lg){
        using(var cancel=new EventWaitHandle(false,EventResetMode.AutoReset,Name+".Cancel")){
            cancel.Set();
            if(!lg)return;
            using(var mutex=new Mutex(false,Name+".Watch")){
                try{if(!mutex.WaitOne(3000))return;}catch(AbandonedMutexException){}
                try{
                    cancel.Reset();
                    if(Disconnected(SunshineStream.Connected,cancel.WaitOne,()=>PlayerSignals.Exists(PlayerSignals.DualTV))
                       && !cancel.WaitOne(0))
                        AirRemote.CloseAfterStream(cancel);
                }finally{mutex.ReleaseMutex();}
            }
        }
    }
}
