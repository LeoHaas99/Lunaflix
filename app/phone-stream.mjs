import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {availableParallelism} from 'node:os';
import {videoFilter,pgsIndex} from './phone-media.mjs';

const seconds=4;
const maxBox=12*1024*1024;

// Advertise the full timeline up front. Only requested segments are encoded.
export function streamPlan({streams,duration},resume=0){
 const video=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 if(!video||!Number.isFinite(duration)||duration<=0||duration>86400)return null;
 const [num,den]=String(video.avg_frame_rate).split('/').map(Number);
 const fps=Math.round(num/den);
 const rate=[24,25,30].includes(fps)?fps:30;
 const audio=streams.some(s=>s.codec_type==='audio');
 // Container durations can include a few extra milliseconds of audio padding.
 const count=Math.max(1,Math.ceil((duration-.08)/seconds));
 const start=Number.isFinite(resume)&&resume>0&&resume<duration?resume:0;
 return {seconds,count,duration,audio,rate,start};
}

export function playlist({duration,count,start}){
 const lines=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-PLAYLIST-TYPE:VOD',
  '#EXT-X-TARGETDURATION:'+seconds,'#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-MAP:URI="init.mp4"'];
 if(start)lines.push('#EXT-X-START:TIME-OFFSET='+start.toFixed(3)+',PRECISE=YES');
 for(let i=0;i<count;i++){
  const length=i===count-1?duration-i*seconds:seconds;
  lines.push('#EXTINF:'+length.toFixed(3)+',',i+'.m4s');
 }
 return [...lines,'#EXT-X-ENDLIST',''].join('\n');
}

// FFmpeg writes ftyp + moov once, then one moof + mdat pair per keyframe.
// Pipe chunks can split a box anywhere, including inside its size field.
export async function* fragments(input){
 const header=Buffer.alloc(8);
 let box,used=0,first,init=true;
 for await(const chunk of input){
  let pos=0;
  while(pos<chunk.length){
   if(!box){
    const take=Math.min(8-used,chunk.length-pos);
    chunk.copy(header,used,pos,pos+take);
    used+=take;pos+=take;
    if(used<8)continue;
    const size=header.readUInt32BE();
    const type=header.toString('ascii',4);
    const expected=init?(first?'moov':'ftyp'):(first?'mdat':'moof');
    if(size<8||size>maxBox||type!==expected)throw Error('Unexpected stream format.');
    box=Buffer.allocUnsafe(size);
    header.copy(box);
   }
   const take=Math.min(box.length-used,chunk.length-pos);
   chunk.copy(box,used,pos,pos+take);
   used+=take;pos+=take;
   if(used===box.length){
    if(first){
     yield Buffer.concat([first,box]);
     first=undefined;init=false;
    }else first=box;
    box=undefined;used=0;
   }
  }
 }
 if(used||first)throw Error('Incomplete stream.');
}

function encoder(ffmpeg,file,{rate,audio},index,pgs){
 const start=index*seconds;
 const threads=String(Math.min(6,Math.max(1,Math.floor(availableParallelism()/2))));
 const child=spawn(ffmpeg,[
  '-v','error','-nostdin','-protocol_whitelist','file','-ss',String(start),'-i',file,
  '-map',pgs==null?'0:V:0':'[captioned]','-map','0:a:0?','-sn','-dn','-map_metadata','-1','-map_chapters','-1',
  ...videoFilter(`fps=${rate}:start_time=0,scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,pgs),
  '-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-threads',threads,
  '-profile:v','baseline','-level:v','3.1','-pix_fmt','yuv420p','-crf','22','-maxrate','5M','-bufsize','8M',
  '-g',String(rate*seconds),'-sc_threshold','0',
  ...(audio?['-af','aresample=48000:async=1:first_pts=0','-c:a','aac','-ar','48000','-ac','2','-b:a','128k']:[]),
  // Keep timestamps on the original timeline after a seek. AAC has one frame of delay.
  '-output_ts_offset',String(start+(audio?1024/48000:0)),'-avoid_negative_ts','disabled',
  '-video_track_timescale','90000','-use_editlist','0','-fragment_index',String(index+1),
  '-movflags','+default_base_moof+frag_keyframe+skip_trailer+delay_moov+frag_discont',
  '-f','mp4','pipe:1',
 ],{windowsHide:true,stdio:['ignore','pipe','ignore']});
 child.on('error',()=>child.stdout.destroy());
 return {child,parts:fragments(child.stdout),next:index,cache:new Map()};
}

function stop(session){
 const job=session.job;
 if(!job)return;
 session.job=undefined;
 clearTimeout(job.timer);
 job.child.stdout.destroy();
 job.child.kill();
}

// Read only as far as the browser requests. Backpressure on stdout pauses
// FFmpeg between requests. A distant seek starts a new encoder at that time.
async function readPart(session,index,ffmpeg){
 const {plan,file}=session;
 if(index===-1&&session.init)return session.init;
 let job=session.job;
 if(job&&index>=0&&!job.cache.has(index)&&(index<job.next||index>job.next+2)){
  // Native HLS may request segment zero alongside init even on resume.
  // Finish the shared header before changing the encoder's start point.
  if(!job.initialized)await job.reading;
  if(session.job!==job)throw Error('Stream moved.');
  stop(session);
  job=undefined;
 }
 if(!job){
  const first=index<0?Math.min(plan.count-1,Math.floor(plan.start/seconds)):index;
  job=session.job=encoder(ffmpeg,file,plan,first,session.pgs);
 }
 clearTimeout(job.timer);
 job.timer=setTimeout(()=>stop(session),60000).unref();
 while(!job.cache.has(index)){
  if(session.job!==job)throw Error('Stream moved.');
  // Simultaneous requests for init and media share the same iterator.
  job.reading??=job.parts.next().then(({done,value})=>{
   if(done)throw Error('Stream ended early.');
   if(!job.initialized){
    job.initialized=true;
    session.init=value;
    job.cache.set(-1,value);
   }else{
    job.cache.set(job.next++,value);
    job.cache.delete(job.next-5);
   }
   job.reading=undefined;
  });
  try{await job.reading;}
  catch(error){if(session.job===job)stop(session);throw error;}
 }
 return job.cache.get(index);
}

export function phoneStreams(ffmpeg){
 const sessions=new Map();
 function close(token){
  const session=sessions.get(token);
  if(session)stop(session);
  sessions.delete(token);
 }
 return {
  open(item,source,resume,subtitle){
   const pgs=pgsIndex(source,subtitle);
   const plan=streamPlan(source,resume);
   if(!plan)return null;
   if(sessions.size>=12){
    const idle=[...sessions.values()].find(s=>!s.job);
    if(!idle)return null;
    close(idle.token);
   }
   const token=randomBytes(16).toString('hex');
   sessions.set(token,{token,id:item.id,file:item.path,plan,pgs});
   return {token,...plan};
  },
  async read(token,name,items){
   const session=sessions.get(token);
   if(!session||!items.some(f=>f.id===session.id&&f.path===session.file))return null;
   if(name==='index.m3u8')return {type:'application/vnd.apple.mpegurl',body:Buffer.from(playlist(session.plan))};
   const index=name==='init.mp4'?-1:Number.parseInt(name,10);
   if(!Number.isInteger(index)||index>=session.plan.count||index< -1)return null;
   if(!session.job&&[...sessions.values()].filter(s=>s.job).length>=3)throw Error('Busy.');
   const body=await readPart(session,index,ffmpeg);
   return {type:'video/mp4',body};
  },
  close,
  shutdown(){for(const token of sessions.keys())close(token);},
 };
}
