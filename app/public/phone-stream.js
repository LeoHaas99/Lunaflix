const mime=audio=>'video/mp4; codecs="avc1.42C01F'+(audio?', mp4a.40.2':'')+'"';
const nativeHls=video=>!!video.canPlayType('application/vnd.apple.mpegurl');
const mediaSource=audio=>!!window.MediaSource?.isTypeSupported(mime(audio));

export function canStream(video){
 return nativeHls(video)||mediaSource(true);
}

// Use the same timed fragments for native HLS and browsers with MediaSource.
export function attachStream(video,plan,failed){
 const base='/stream/'+plan.token+'/';
 // Some native HLS players fetch the opening segments before seeking. On
 // resume or a PGS change, go straight to the requested segment when possible.
 if(nativeHls(video)&&(!plan.start||!mediaSource(plan.audio))){
  video.src=base+'index.m3u8';
  return ()=>{};
 }
 const source=new MediaSource();
 const url=URL.createObjectURL(source);
 const {duration,count,seconds,start,audio}=plan;
 let next=Math.min(count-1,Math.floor(start/seconds));
 let buffer,request,busy=false,closed=false;

 function update(action){
  return new Promise((resolve,reject)=>{
   buffer.addEventListener('updateend',resolve,{once:true});
   buffer.onerror=reject;
   action();
  });
 }
 async function read(name){
  request=new AbortController();
  const response=await fetch(base+name,{signal:request.signal});
  if(!response.ok)throw Error('Stream unavailable.');
  return response.arrayBuffer();
 }
 function seek(){
  const time=video.currentTime;
  for(let i=0;i<video.buffered.length;i++){
   if(video.buffered.start(i)<=time&&time<video.buffered.end(i))return;
  }
  const index=Math.min(count-1,Math.floor(time/seconds));
  if(next!==index){
   next=index;
   request?.abort();
  }
  void fill();
 }
 async function fill(){
  if(closed||busy||!buffer)return;
  busy=true;
  try{
   while(!closed&&next<count&&next*seconds<(video.readyState?video.currentTime:start)+20){
    const index=next;
    const bytes=await read(index+'.m4s');
    if(closed||index!==next)continue;
    const time=index*seconds;
    if(buffer.buffered.length&&buffer.buffered.start(0)<time-48){
     await update(()=>buffer.remove(0,time-36));
    }
    if(buffer.buffered.length&&buffer.buffered.end(buffer.buffered.length-1)>time+32){
     await update(()=>buffer.remove(time+24,duration+1));
    }
    if(closed||index!==next)continue;
    await update(()=>buffer.appendBuffer(bytes));
    if(index===next)next++;
   }
   if(!closed&&next===count&&source.readyState==='open')source.endOfStream();
  }catch(error){
   if(!closed&&error.name==='AbortError')queueMicrotask(fill);
   else if(!closed)failed();
  }finally{busy=false;}
 }
 source.addEventListener('sourceopen',async()=>{
  if(closed)return;
  try{
   buffer=source.addSourceBuffer(mime(audio));
   const init=await read('init.mp4');
   if(closed)return;
   await update(()=>buffer.appendBuffer(init));
   if(closed)return;
   source.duration=duration;
   video.addEventListener('seeking',seek);
   video.addEventListener('timeupdate',fill);
   void fill();
  }catch{if(!closed)failed();}
 },{once:true});
 video.src=url;
 return ()=>{
  closed=true;
  video.removeEventListener('seeking',seek);
  video.removeEventListener('timeupdate',fill);
  request?.abort();
  URL.revokeObjectURL(url);
 };
}
