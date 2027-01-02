import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {availableParallelism} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {isSubtitle} from './public/subtitles.js';
import {preferredAudio} from './public/audio.js';

const run=promisify(execFile);
const limit=5*1024*1024;
const textCodecs=new Set(['subrip','ass','ssa','webvtt','mov_text','text']);
const languages=new Intl.DisplayNames('en',{type:'language',fallback:'none'});
const trackId=value=>createHash('sha256').update(value).digest('hex').slice(0,24);

// Ignore black frames at scene cuts and vary the offset past opening credits.
async function episodeFrame(ffmpeg,item,signal){
 const offset=240+parseInt(item.id.slice(0,2),16)%90;
 const frameAt=seconds=>run(ffmpeg,[
  '-nostdin','-hide_banner','-nostats','-protocol_whitelist','file',
  '-ss',String(seconds),'-noaccurate_seek','-probesize','512k','-analyzeduration','500000',
  '-threads','1','-t','10','-i',item.path,'-map','0:V:0','-an','-sn','-dn','-frames:v','1',
  '-vf','setpts=PTS-STARTPTS,scale=320:180:force_original_aspect_ratio=increase:out_range=full,crop=320:180,'+
   'blackframe=amount=0:threshold=12,metadata=mode=select:key=lavfi.blackframe.pblack:value=92:function=less',
  '-threads','1','-c:v','mjpeg','-color_range','pc','-q:v','5','-f','image2pipe','pipe:1',
 ],{encoding:'buffer',windowsHide:true,signal,timeout:7000,maxBuffer:256*1024});
 const {stdout,stderr}=await frameAt(offset);
 const time=/Duration: (\d+):(\d+):(\d+)/.exec(stderr.toString());
 const duration=time?Number(time[1])*3600+Number(time[2])*60+Number(time[3]):0;
 if(duration>0&&duration<offset*2){
  const early=await frameAt(Math.floor(duration*.15));
  return {image:early.stdout,duration};
 }
 return {image:stdout,duration};
}

// Only playback fills this cache. Browsers look up a frame using the last
// scan's file identity, without even asking the OS to stat the episode.
export function episodePreviews(ffmpeg,frame=episodeFrame){
 const cache=new Map();
 const keyFor=({path,size,mtimeMs})=>[path,size,mtimeMs].join('|');
 let tail=Promise.resolve(),pending=0;
 const read=(item,signal)=>{
  if(pending>=16)return Promise.resolve(null);
  pending++;
  const job=tail.then(async()=>{
   signal.throwIfAborted();
   const {size,mtimeMs}=await stat(item.path);
   const key=keyFor({path:item.path,size,mtimeMs});
   const preview=cache.get(key)??await frame(ffmpeg,item,signal);
   cache.delete(key);
   cache.set(key,preview);
   if(cache.size>128)cache.delete(cache.keys().next().value);
   return preview;
  }).finally(()=>pending--);
  tail=job.catch(()=>{});
  return job;
 };
 read.cached=item=>cache.get(keyFor(item));
 const requested=new Set();
 read.capture=item=>{
  const key=keyFor(item);
  if(item.kind!=='series'||cache.has(key)||requested.has(key))return;
  requested.add(key);
  read(item,AbortSignal.timeout(15000)).catch(()=>{}).finally(()=>requested.delete(key));
 };
 return read;
}

// Playback and subtitle discovery share the same probe, including while it runs.
export function mediaProbe(ffmpeg){
 const ffprobe=ffmpeg&&path.join(path.dirname(ffmpeg),'ffprobe'+path.extname(ffmpeg));
 let current;
 return async file=>{
  const details=await stat(file);
  const key=[file,details.size,details.mtimeMs].join('|');
  if(current?.key!==key){
   const info=ffprobe?run(ffprobe,[
    '-v','error','-protocol_whitelist','file','-show_entries',
    'format=duration:format_tags=title:stream=index,codec_type,codec_name,bit_rate,profile,pix_fmt,width,height,sample_aspect_ratio,level,channels,channel_layout,color_transfer,color_primaries,color_space,avg_frame_rate:stream_tags=language,title:stream_disposition=attached_pic,forced,hearing_impaired,default,original,comment,visual_impaired:stream_side_data=side_data_type,dv_profile,dv_bl_signal_compatibility_id,rpu_present_flag,bl_present_flag',
    '-of','json',file,
   ],{windowsHide:true,timeout:10000}).then(({stdout})=>JSON.parse(stdout)).catch(()=>({})):{};
   current={key,info};
  }
  const {streams=[],format}=await current.info;
  return {key,streams,title:format?.tags?.title,duration:Number(format?.duration),size:details.size};
 };
}

function imageFormat(stream){
 if(stream.codec_type!=='subtitle'||!Number.isSafeInteger(stream.index)||stream.index<0)return;
 if(stream.codec_name==='hdmv_pgs_subtitle')return 'PGS';
 if(stream.codec_name==='dvd_subtitle')return 'VobSub';
}

// A phone can only choose an opaque track ID from this exact media file.
export function overlayIndex({key,streams},id){
 if(id==null)return;
 const stream=streams.find(s=>imageFormat(s)&&trackId(key+'|'+s.index)===id);
 if(!stream)throw Error('Image subtitle track unavailable.');
 return stream.index;
}

export function videoFilter(filter,overlay){
 if(overlay==null)return ['-vf',filter];
 // Subtitle images may use a different canvas size from the movie.
 return ['-filter_complex',`[0:V:0]${filter},format=yuv420p[main];[0:${overlay}][main]scale2ref=w=iw:h=ih[sub][base];[base][sub]overlay=eof_action=pass[captioned]`];
}

// Keep the encoder limits, the HLS manifest and the browser's codec in sync.
const sizes=[
 {id:'480', width:854, height:480, level:31,mbps:2,buffer:3},
 {id:'720', width:1280,height:720, level:31,mbps:5,buffer:8},
 {id:'1080',width:1920,height:1080,level:40,mbps:9,buffer:14},
 {id:'2160',width:3840,height:2160,level:51,mbps:24,buffer:32},
];

export function phoneQuality(value='auto'){
 if(!['480','720','1080','original','auto'].includes(value))throw Error('Invalid phone quality.');
 return value;
}

export function fits(video,size){
 return video?.width>0&&video.height>0&&video.width<=size.width&&video.height<=size.height;
}

export function renditions(video,quality='auto',uhd=true){
 phoneQuality(quality);
 const target=quality==='original'||quality==='auto'?(uhd?'2160':'1080'):quality;
 const available=[];
 for(const size of sizes){
  available.push(size);
  if(fits(video,size)||size.id===target)break;
 }
 return quality==='auto'?available:available.slice(-1);
}

export function scaleVideo({width,height}){
 return `scale='min(${width},iw)':'min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
}

export function audioIndex(streams,originalLanguage,preference,choice){
 const tracks=streams.filter(s=>s.codec_type==='audio').map(({tags,disposition:d})=>({
  language:tags?.language,label:tags?.title,enabled:d?.default,original:d?.original,special:d?.comment||d?.visual_impaired
 }));
 return preferredAudio(tracks,originalLanguage,preference,choice);
}

export function videoOptions(streams,hevc,overlay,quality='auto',audioIndex=0){
 const v=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 const a=streams.filter(s=>s.codec_type==='audio')[audioIndex];
 // A single fallback MP4 cannot adapt. Prefer Full HD unless Original was requested.
 const size=renditions(v,quality==='auto'?'1080':quality)[0];
 const copy=overlay==null&&fits(v,size);
 const copyH264=copy&&v.codec_name==='h264'&&v.pix_fmt==='yuv420p'&&v.level>0&&v.level<=42;
 const copyHEVC=copy&&hevc&&v.codec_name==='hevc'&&['yuv420p','yuv420p10le'].includes(v.pix_fmt);
 const video=copyHEVC?['-c:v','copy','-tag:v','hvc1']:copyH264?['-c:v','copy']:[
  ...videoFilter(scaleVideo(size),overlay),
  '-c:v','libx264','-preset','ultrafast','-crf','23','-pix_fmt','yuv420p',
  '-maxrate',size.mbps+'M','-bufsize',size.buffer+'M',
  '-threads',String(Math.min(6,Math.max(1,Math.floor(availableParallelism()/2)))),
 ];
 const copyAudio=a?.codec_name==='aac'&&a.profile==='LC'&&a.channels===2;
 const audio=copyAudio?['-c:a','copy']:['-c:a','aac','-ac','2','-b:a','128k'];
 return {copyHEVC,args:[...video,...audio],
  videoRate:copyHEVC||copyH264?Number(v.bit_rate)||null:size.mbps*1e6,
  audioRate:!a?0:copyAudio&&Number(a.bit_rate)||128000};
}

// Budget for the selected tracks and a little MP4 overhead. A variable-rate
// encode may finish smaller. Remuxes without a video bitrate use file size.
export function downloadSizes({streams,duration,size,audioIndex}){
 const estimates={};
 for(const quality of ['480','720','1080']){
  const {videoRate,audioRate}=videoOptions(streams,false,null,quality,audioIndex);
  estimates[quality]=!videoRate?size:duration>0?Math.ceil(duration*(videoRate+audioRate)/8*1.01):null;
 }
 return estimates;
}

export function preparationProgress(line,duration){
 const match=/^out_time_us=(\d+)$/.exec(line);
 if(!match)return;
 const elapsed=Number(match[1])/1e6;
 // FFmpeg still has to finish the MP4 index after the final frame.
 return {seconds:Math.floor(elapsed),percent:duration>0?Math.min(99,Math.floor(elapsed/duration*100)):undefined};
}

// Keep only a fingerprint of the last successful conversion. Include both
// the source/options key and the output stat so a partial file can't match.
function preparedFingerprint({size,mtimeMs},key){
 return createHash('sha256').update(JSON.stringify([key,size,mtimeMs])).digest('hex');
}

export async function rememberPrepared(file,key){
 await writeFile(file+'.key',preparedFingerprint(await stat(file),key));
}

export async function preparedCopy(file){
 try{
  const saved=await readFile(file+'.key','utf8');
  const info=await stat(file);
  return {size:info.size,matches:key=>saved===preparedFingerprint(info,key)};
 }catch{return null;}
}

export async function matchesPrepared(file,key){
 return (await preparedCopy(file))?.matches(key)??false;
}

function trackLabel(code,description,fallback){
 const language=/^[a-z]{2,3}$/i.test(code||'')?Intl.getCanonicalLocales(code)[0]:'und';
 const name=languages.of(language);
 const detail=description?.trim().slice(0,100);
 const label=name&&detail&&!detail.toLowerCase().includes(name.toLowerCase())?name+' · '+detail:detail||name||fallback;
 return {language,label};
}

export async function subtitleTracks(file,{key,streams},ffmpeg){
 const tracks=[];
 const dir=path.dirname(file);
 const base=path.parse(file).name;
 const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
 for(const entry of entries){
  if(!entry.isFile()||!isSubtitle(entry.name))continue;
  const {name,ext}=path.parse(entry.name);
  if(name.toLowerCase()!==base.toLowerCase()&&!name.toLowerCase().startsWith(base.toLowerCase()+'.'))continue;
  const format=ext.slice(1).toLowerCase();
  if(!ffmpeg&&['ass','ssa'].includes(format))continue;
  const [code,...tags]=name.slice(base.length+1).split('.');
  const detail=/^[a-z]{2,3}$/i.test(code)?tags:[code,...tags];
  const info=trackLabel(code,detail.join(' '),format.toUpperCase());
  tracks.push({id:trackId('file:'+entry.name),...info,file:path.join(dir,entry.name),format});
 }
 let hasImages=false;
 for(const stream of streams){
  if(stream.codec_type!=='subtitle')continue;
  const image=ffmpeg&&imageFormat(stream);
  if(!image&&!textCodecs.has(stream.codec_name)){hasImages=true;continue;}
  const info=trackLabel(stream.tags?.language,stream.tags?.title,'Track '+(stream.index+1));
  if(stream.disposition?.forced&&!/forced/i.test(info.label))info.label+=' · Forced';
  if(stream.disposition?.hearing_impaired&&!/sdh/i.test(info.label))info.label+=' · SDH';
  if(image)info.label+=' · '+image;
  tracks.push({id:trackId(key+'|'+stream.index),...info,file,index:stream.index,overlay:image?true:undefined});
 }
 const seen=new Map();
 for(const track of tracks){
  const count=(seen.get(track.label)||0)+1;
  seen.set(track.label,count);
  if(count>1)track.label+=' ('+count+')';
 }
 return {tracks,hasImages};
}

// Use identical decoding and timing for streamed and saved sidecars.
export async function sidecarText({file,format}){
 const info=await lstat(file);
 if(!info.isFile()||info.size>limit)throw Error('Subtitle unavailable.');
 if(format==='srt'||format==='vtt'){
  const bytes=await readFile(file);
  let text;
  try{text=new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':'utf-8',{fatal:true}).decode(bytes);}
  catch{text=new TextDecoder('windows-1252').decode(bytes);}
  text=text.replace(/\r\n?/g,'\n').trim();
  if(format==='vtt'&&/^WEBVTT(?:\s|$)/.test(text))return text+'\n';
  if(format!=='srt'||!text.includes('-->'))throw Error('Invalid subtitles.');
  const cues=text.replace(/^(\d{2,}:\d\d:\d\d)[,.](\d{3})\s*-->\s*(\d{2,}:\d\d:\d\d)[,.](\d{3}).*$/gm,'$1.$2 --> $3.$4');
  return 'WEBVTT\n\n'+cues+'\n\n';
 }
}

// Only paths and stream indices discovered on the server reach FFmpeg.
export async function sendSubtitle(res,track,ffmpeg){
 const {file,format,index}=track;
 res.setHeader('Content-Type','text/vtt; charset=utf-8');
 if(format){
  const text=await sidecarText(track);
  if(text)return res.end(text);
 }
 // Forward cues as they arrive instead of waiting for the whole movie to be read.
 const job=run(ffmpeg,[
  '-v','error','-nostdin','-protocol_whitelist','file',...(format?['-f','ass']:[]),
  '-i',file,'-map','0:'+(index??0),'-c:s','webvtt','-flush_packets','1','-f','webvtt','pipe:1',
 ],{windowsHide:true,timeout:300000,maxBuffer:limit});
 const stop=()=>job.child.kill();
 res.once('close',stop);
 try{
  job.child.stdout.pipe(res,{end:false});
  const {stdout}=await job;
  if(!stdout.startsWith('WEBVTT')||!stdout.includes('-->'))throw Error('No subtitle cues.');
  res.end();
 }finally{res.off('close',stop);}
}
