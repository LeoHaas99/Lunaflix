using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

// Only the file opened by the launcher is eligible for previews. Never open
// paths from window messages. Decoding is independent of the MPC renderer.
internal sealed class PlayerPreview : IDisposable {
    readonly string ffmpeg,file;
    readonly DispatcherTimer timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(75)};
    readonly Dictionary<int,BitmapSource> cache=new Dictionary<int,BitmapSource>();
    readonly Queue<int> order=new Queue<int>();
    readonly Stopwatch motion=new Stopwatch();
    CancellationTokenSource decoding;
    int requested=-1,generation,nearby;
    bool disposed;
    public event Action<BitmapSource> Ready;

    public PlayerPreview(string executable,string media) {
        ffmpeg=executable;
        file=media;
        timer.Tick+=DecodeLatest;
    }
    public void Request(double seconds,int duration) {
        if(disposed || duration<=0)return;
        int next=(int)Math.Max(0,Math.Min(seconds,duration-1));
        if(requested==next)return;
        requested=next;
        nearby=Math.Max(1,duration/60);
        motion.Restart();
        BitmapSource frame;
        if(cache.TryGetValue(next,out frame)){
            timer.Stop();
            if(Ready!=null)Ready(frame);
        }else if(decoding==null && !timer.IsEnabled)timer.Start();
    }
    public void Clear() {
        requested=-1;
        generation++;
        timer.Stop();
        if(decoding!=null)decoding.Cancel();
    }
    public void Dispose() {
        disposed=true;
        Clear();
        Ready=null;
        cache.Clear();
        order.Clear();
    }
    // One worker and one replaceable destination, even during rapid dragging.
    async void DecodeLatest(object sender,EventArgs args) {
        timer.Stop();
        if(requested<0 || decoding!=null)return;
        int second=requested,run=generation;
        var job=new CancellationTokenSource(3500);
        decoding=job;
        BitmapSource frame=null;
        try {frame=await Task.Run(()=>Extract(ffmpeg,file,second,job.Token));}
        catch(Exception e){Debug.WriteLine(e.Message);} // The time hint still works.
        bool cancelled=job.IsCancellationRequested;
        decoding=null;
        job.Dispose();
        if(disposed || requested<0)return;
        if(frame!=null && !cancelled){
            if(cache.Count>=32)cache.Remove(order.Dequeue());
            cache[second]=frame;
            order.Enqueue(second);
        }
        if(requested==second && run==generation){
            if(Ready!=null)Ready(cancelled?null:frame);
        }else if(!cache.ContainsKey(requested)){
            // While the pointer is moving, show completed samples close to
            // it. Once it stops, only the exact requested second may win.
            if(!cancelled && run==generation && frame!=null && motion.ElapsedMilliseconds<50 &&
               Math.Abs(requested-second)<=nearby && Ready!=null)Ready(frame);
            timer.Start();
        }
    }

    internal static BitmapSource Extract(string executable,string media,int second,CancellationToken cancel) {
        if(!Path.IsPathRooted(executable) || !Path.IsPathRooted(media) || media.Contains("\""))return null;
        var start=new ProcessStartInfo {
            FileName=executable,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,
            Arguments="-nostdin -loglevel quiet -protocol_whitelist file -ss "+second.ToString(CultureInfo.InvariantCulture)+
                " -probesize 2M -analyzeduration 500000 -threads 2 -i \""+media+"\""+
                " -map 0:V:0 -an -sn -dn -frames:v 1 -filter_threads 1"+
                " -vf scale=384:216:force_original_aspect_ratio=decrease:force_divisible_by=2:out_range=full"+
                " -threads 1 -c:v mjpeg -q:v 4 -f image2pipe pipe:1"
        };
        cancel.ThrowIfCancellationRequested();
        using(var child=Process.Start(start))
        using(cancel.Register(delegate{try{if(!child.HasExited)child.Kill();}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}}))
        using(var reader=new BinaryReader(child.StandardOutput.BaseStream)){
            byte[] jpeg=reader.ReadBytes(512*1024);
            if(jpeg.Length==512*1024){child.Kill();return null;}
            if(jpeg.Length==0 || cancel.IsCancellationRequested)return null;
            using(var stream=new MemoryStream(jpeg)){
                var frame=BitmapFrame.Create(stream,BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.OnLoad);
                frame.Freeze();
                return frame;
            }
        }
    }
}
