import {dolbyCodecs} from './phone-formats.js';

const mime=(audio,level)=>'video/mp4; codecs="avc1.42C0'+level.toString(16)+(audio?', mp4a.40.2':'')+'"';
const nativeHls=video=>!!video.canPlayType('application/vnd.apple.mpegurl');
const mediaSource=(audio,level)=>!!window.MediaSource?.isTypeSupported(mime(audio,level));

function streamMime(plan,level){
 if(!plan.hdr)return mime(plan.audio,level);
 return 'video/mp4; codecs="'+[plan.videoCodec,plan.audioCodec].filter(Boolean).join(', ')+'"';
}

export function supportedStreamAudio(video){
 return Object.entries(dolbyCodecs).filter(([,codec])=>{
  const type='audio/mp4; codecs="'+codec+'"';
  return window.MediaSource?.isTypeSupported(type)||(nativeHls(video)&&video.canPlayType(type));
 }).map(([name])=>name);
}

export function canStream(video){
 return nativeHls(video)||mediaSource(true,31);
}

export function canStreamUHD(video){
 return mediaSource(true,51)||!!(nativeHls(video)&&video.canPlayType(mime(true,51)));
}

// Measure the whole trip, including PC encoding. Step down quickly if a
// fragment arrives late. Require several fast fragments before stepping up.
export function adaptiveQuality(variants,connection){
 const slow=connection?.saveData||['slow-2g','2g','3g'].includes(connection?.effectiveType);
 const fullHD=variants.findIndex(v=>v.height===1080);
 let index=slow?0:fullHD<0?variants.length-1:fullHD;
 let fast=0;
 return {
  get current(){return variants[index];},
  sample(elapsed,seconds,ahead){
   if(elapsed>seconds*.9&&ahead<12){
    index=Math.max(0,index-1);
    fast=0;
   }else if(elapsed<seconds*.5&&!connection?.saveData){
    if(++fast>=3&&ahead>=8){
     index=Math.min(variants.length-1,index+1);
     fast=0;
    }
   }else fast=0;
  },
 };
}

// Use the same timed fragments for native HLS and browsers with MediaSource.
export function canRetryManaged(video,plan){
 const level=Math.min(plan.variants.at(-1).level,40);
 return nativeHls(video)&&!!window.ManagedMediaSource?.isTypeSupported(streamMime(plan,level));
}

export function attachStream(video,plan,failed,managed=false){
 const base='/stream/'+plan.token+'/';
 // Some native HLS players fetch the opening segments before seeking. On
 // resume or a subtitle change, go straight to the requested segment when possible.
 const {duration,count,seconds,start,variants}=plan;
 const level=variants.at(-1).level;
 const type=streamMime(plan,level);
 const supported=window.MediaSource?.isTypeSupported(type);
 if(!managed&&nativeHls(video)&&((!plan.hdr&&variants.length===1&&!start)||!supported)){
  video.src=base+'index.m3u8';
  return ()=>{};
 }
 if(!managed&&!supported)throw Error('Unsupported stream format.');
 // iPhone requires remote playback to be disabled for ManagedMediaSource
 // when no alternate AirPlay source is attached.
 const source=managed?new window.ManagedMediaSource():new window.MediaSource();
 const url=URL.createObjectURL(source);
 const quality=adaptiveQuality(variants,navigator.connection);
 const ahead=plan.hdr?(level>=51?8:12):level>=51?12:20;
 let loaded=quality.current;
 let next=Math.min(count-1,Math.floor(start/seconds));
 let buffer,request,busy=false,closed=false;

 function update(action){
  return new Promise((resolve,reject)=>{
   buffer.addEventListener('updateend',resolve,{once:true});
   buffer.onerror=reject;
   action();
  });
 }
 async function read(size,name){
  request=new AbortController();
  const path=variants.length>1?size.id+'/':'';
  const response=await fetch(base+path+name,{signal:request.signal});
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
  if(closed||busy||!buffer||(managed&&source.streaming===false))return;
  busy=true;
  try{
   while(!closed&&(!managed||source.streaming!==false)&&next<count&&next*seconds<(video.readyState?video.currentTime:start)+ahead){
    const index=next;
    const size=quality.current;
    const before=performance.now();
    const bytes=await read(size,index+'.m4s');
    const elapsed=(performance.now()-before)/1000;
    if(closed||index!==next)continue;
    const time=index*seconds;
    if(buffer.buffered.length&&buffer.buffered.start(0)<time-2*ahead-4){
     await update(()=>buffer.remove(0,time-2*ahead));
    }
    if(buffer.buffered.length&&buffer.buffered.end(buffer.buffered.length-1)>time+ahead+8){
     await update(()=>buffer.remove(time+ahead,duration+1));
    }
    if(!closed&&size!==loaded){
     const init=await read(size,'init.mp4');
     if(closed||index!==next)continue;
     await update(()=>buffer.appendBuffer(init));
     loaded=size;
    }
    if(closed||index!==next)continue;
    await update(()=>buffer.appendBuffer(bytes));
    if(index===next){
     next++;
     quality.sample(elapsed,seconds,next*seconds-video.currentTime);
    }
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
   buffer=source.addSourceBuffer(type);
   const init=await read(loaded,'init.mp4');
   if(closed)return;
   await update(()=>buffer.appendBuffer(init));
   if(closed)return;
   source.duration=duration;
   if(managed)source.addEventListener('startstreaming',fill);
   video.addEventListener('seeking',seek);
   video.addEventListener('timeupdate',fill);
   void fill();
  }catch{if(!closed)failed();}
 },{once:true});
 const remoteDisabled=video.disableRemotePlayback;
 if(managed)video.disableRemotePlayback=true;
 video.src=url;
 return ()=>{
  closed=true;
  if(managed){
   source.removeEventListener('startstreaming',fill);
   video.disableRemotePlayback=remoteDisabled;
  }
  video.removeEventListener('seeking',seek);
  video.removeEventListener('timeupdate',fill);
  request?.abort();
  URL.revokeObjectURL(url);
 };
}
