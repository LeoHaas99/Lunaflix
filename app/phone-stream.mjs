import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {availableParallelism} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {videoFilter,overlayIndex,renditions,scaleVideo} from './phone-media.mjs';
import {hdrSource,hdrSize,hdrVideo,hdrStreamAudio} from './phone-hdr.mjs';
import {hdrQuality,rtxQuality} from './public/phone-formats.js';
import {rtxSize,startRtx} from './phone-rtx.mjs';

// Allow for a UHD fragment plus a burst from the encoder buffer.
const maxBox=20*1024*1024;

// Advertise the full timeline up front. Only requested segments are encoded.
export function streamPlan(source,resume=0,quality='auto',uhd=true,supportedAudio){
 const {streams,duration}=source;
 const video=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 if(!video||!Number.isFinite(duration)||duration<=0||duration>86400)return null;
 const [num,den]=String(video.avg_frame_rate).split('/').map(Number);
 const fps=Math.round(num/den);
 const hdr=hdrQuality(quality);
 // Shorter HEVC fragments reduce startup latency and keep the per-packet
 // TrueHD sample table small enough for FFmpeg's non-seekable MP4 output.
 const seconds=hdr?2:4;
 const rate=([24,25,30].includes(fps)||hdr&&[48,50,60].includes(fps))?fps:30;
 const audio=streams.some(s=>s.codec_type==='audio');
 // Container durations can include a few extra milliseconds of audio padding.
 const count=Math.max(1,Math.ceil((duration-.08)/seconds));
 const start=Number.isFinite(resume)&&resume>0&&resume<duration?resume:0;
 if(hdr){
  const mode=rtxQuality(quality)?'rtx':hdrSource(streams);
  const size=mode==='rtx'?rtxSize(streams,quality):mode&&hdrSize(streams,quality);
  if(!size)return null;
  const high=size.width>1920||size.height>1080;
  const variant={...size,id:high?'2160':'1080',level:high?51:41,mbps:high?32:12};
  return {seconds,count,duration,audio,rate,start,variants:[variant],hdr:mode,
   videoCodec:high?'hvc1.2.4.L153.B0':'hvc1.2.4.L123.B0',...hdrStreamAudio(source,supportedAudio)};
 }
 const variants=renditions(video,quality,uhd);
 return {seconds,count,duration,audio,rate,start,variants};
}

// The native HLS player picks a rendition based on measured download speed.
// Offer Full HD first so that an unknown connection needn't start at 4K.
export function masterPlaylist({variants,audio,hdr,videoCodec,audioCodec,rate}){
 const lines=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS'];
 const initial=variants.find(v=>v.id==='1080')||variants.at(-1);
 for(const v of [initial,...variants.filter(v=>v!==initial)]){
  const codecs=hdr?[videoCodec,audioCodec].filter(Boolean).join(','):'avc1.42C0'+v.level.toString(16)+(audio?',mp4a.40.2':'');
  const audioRate=({mlpa:18,'ec-3':1.5,'ac-3':.64})[audioCodec]??.2;
  const bandwidth=Math.ceil((v.mbps*1.2+audioRate)*1e6);
  const range=hdr?',VIDEO-RANGE=PQ,RESOLUTION='+v.width+'x'+v.height+',FRAME-RATE='+rate:'';
  lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},CODECS="${codecs}"`+range,v.id+'/index.m3u8');
 }
 return lines.join('\n')+'\n';
}

export function playlist({duration,count,start,seconds}){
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

function encoder(ffmpeg,file,plan,index,overlay,size,audioIndex,hdr,rtx){
 const {rate,audio,copyAudio,audioCodec,seconds}=plan;
 const start=index*seconds;
 const threads=String(Math.min(6,Math.max(1,Math.floor(availableParallelism()/2))));
 const video=hdr?[...hdr.video,'-tag:v','hvc1']:[
  ...videoFilter(`fps=${rate}:start_time=0,${scaleVideo(size)}`,overlay),
  '-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-threads',threads,
  '-profile:v','baseline','-level:v',(size.level/10).toFixed(1),'-pix_fmt','yuv420p','-crf','22',
  '-maxrate',size.mbps+'M','-bufsize',size.buffer+'M',
  '-g',String(rate*seconds),'-sc_threshold','0',
 ];
 const sound=copyAudio?['-c:a','copy',...(audioCodec==='mlpa'?['-strict','-2']:[])]:
  ['-af','aresample=48000:async=1:first_pts=0','-c:a','aac','-ar','48000','-ac','2','-b:a','128k'];
 const output=[
  '-map','0:a:'+audioIndex+'?','-sn','-dn','-map_metadata','-1','-map_chapters','-1',...(audio?sound:[]),
  // Keep timestamps on the original timeline after a seek. AAC has one frame of delay.
  '-output_ts_offset',String(start+(audio&&!copyAudio?1024/48000:0)),'-avoid_negative_ts','disabled',
  '-video_track_timescale','90000','-use_editlist','0','-fragment_index',String(index+1),
  '-movflags','+default_base_moof+frag_keyframe+skip_trailer+delay_moov+frag_discont'+(plan.hdr?'+write_colr':''),
  '-f','mp4','pipe:1',
 ];
 if(plan.hdr==='rtx'){
  const child=startRtx(ffmpeg,rtx,file,{size,rate,overlay,start,stream:plan},output);
  return {child,parts:fragments(child.stdout),next:index,cache:new Map()};
 }
 const child=spawn(ffmpeg,[
  '-v','error','-nostdin','-protocol_whitelist','file',...(hdr?.input||[]),'-ss',String(start),'-i',file,
  // Drop audio packets before the seek point when copying the bitstream.
  ...(copyAudio&&start?['-ss','0']:[]),
  '-map',overlay==null?'0:V:0':'[captioned]',...video,...output,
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
async function readPart(session,index,ffmpeg,hdr){
 const {plan,file}=session;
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
  const first=index<0?Math.min(plan.count-1,Math.floor(plan.start/plan.seconds)):index;
  job=session.job=encoder(ffmpeg,file,plan,first,session.overlay,session.size,session.audioIndex,hdr,session.rtx);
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
    job.cache.delete(job.next-(session.size.height>1080?3:5));
   }
   job.reading=undefined;
  });
  try{await job.reading;}
  catch(error){if(session.job===job)stop(session);throw error;}
 }
 return job.cache.get(index);
}

export function phoneStreams(ffmpeg,rtx){
 const sessions=new Map();
 function close(token){
  const session=sessions.get(token);
  if(session)for(const variant of session.variants)stop(variant);
  sessions.delete(token);
 }
 return {
  open(item,source,resume,subtitle,quality,uhd,supportedAudio){
   if(rtxQuality(quality)&&!rtx)return null;
   const overlay=overlayIndex(source,subtitle);
   const plan=streamPlan(source,resume,quality,uhd,supportedAudio);
   if(!plan)return null;
   if(sessions.size>=12){
    const idle=[...sessions.values()].find(s=>s.variants.every(v=>!v.job));
    if(!idle)return null;
    close(idle.token);
   }
   const token=randomBytes(16).toString('hex');
   const variants=plan.variants.map(size=>({size,file:item.path,plan,overlay,rtx,audioIndex:source.audioIndex??0}));
   sessions.set(token,{token,id:item.id,file:item.path,plan,variants});
   return {token,...plan};
  },
  async read(token,name,items){
   const session=sessions.get(token);
   if(!session||!items.some(f=>f.id===session.id&&f.path===session.file))return null;
   const part=/^(?:(\d+)\/)?(index\.m3u8|init\.mp4|\d{1,6}\.m4s)$/.exec(name);
   if(!part)return null;
   const {variants,plan}=session;
   const variant=part[1]?variants.find(v=>v.size.id===part[1]):variants.find(v=>v.size.id==='1080')||variants.at(-1);
   if(!variant)return null;
   if(part[2]==='index.m3u8'){
    const text=!part[1]&&(plan.hdr||variants.length>1)?masterPlaylist(plan):playlist(plan);
    return {type:'application/vnd.apple.mpegurl',body:Buffer.from(text)};
   }
   const index=part[2]==='init.mp4'?-1:Number.parseInt(part[2],10);
   if(!Number.isInteger(index)||index>=session.plan.count||index< -1)return null;
   // Native HLS often asks for the header and the next fragment together.
   // Let the numbered request start the encoder at the correct timestamp.
   if(index===-1&&!variant.init&&!variant.job&&variants.some(v=>v.job)){
    await delay(20);
    if(!sessions.has(token))return null;
   }
   if(index===-1&&variant.init)return {type:'video/mp4',body:variant.init};
   let encoding;
   if(plan.hdr&&plan.hdr!=='rtx'){
    const {file,size,overlay}=variant;
    variant.encoding??=hdrVideo(ffmpeg,file,plan.hdr,{size,overlay,
     stream:{rate:plan.rate,seconds:plan.seconds,mbps:size.mbps,level:(size.level/10).toFixed(1)}});
    encoding=await variant.encoding;
    if(!sessions.has(token))return null;
   }
   // Switching quality must not leave idle encoders running at every size.
   for(const other of variants){
    if(other!==variant&&other.job&&!other.job.reading)stop(other);
   }
   if(!variant.job&&[...sessions.values()].flatMap(s=>s.variants).filter(v=>v.job).length>=3)throw Error('Busy.');
   const body=await readPart(variant,index,ffmpeg,encoding);
   return {type:'video/mp4',body};
  },
  close,
  shutdown(){for(const token of sessions.keys())close(token);},
 };
}
