import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,stat} from 'node:fs/promises';
import {availableParallelism} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {isSubtitle} from './public/subtitles.js';

const run=promisify(execFile);
const limit=5*1024*1024;
const textCodecs=new Set(['subrip','ass','ssa','webvtt','mov_text','text']);
const languages=new Intl.DisplayNames('en',{type:'language',fallback:'none'});
const trackId=value=>createHash('sha256').update(value).digest('hex').slice(0,24);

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
    'format=duration:stream=index,codec_type,codec_name,profile,pix_fmt,width,height,level,channels,avg_frame_rate:stream_tags=language,title:stream_disposition=attached_pic,forced,hearing_impaired',
    '-of','json',file,
   ],{windowsHide:true,timeout:10000}).then(({stdout})=>JSON.parse(stdout)).catch(()=>({})):{};
   current={key,info};
  }
  const {streams=[],format}=await current.info;
  return {key,streams,duration:Number(format?.duration)};
 };
}

const isPGS=s=>s.codec_type==='subtitle'&&s.codec_name==='hdmv_pgs_subtitle'&&Number.isSafeInteger(s.index)&&s.index>=0;

// A phone can only choose an opaque track ID from this exact media file.
export function pgsIndex({key,streams},id){
 if(id==null)return;
 const stream=streams.find(s=>isPGS(s)&&trackId(key+'|'+s.index)===id);
 if(!stream)throw Error('PGS track unavailable.');
 return stream.index;
}

export function videoFilter(filter,pgs){
 if(pgs==null)return ['-vf',filter];
 // PGS may use a different canvas size from the movie (e.g. 1080p on UHD).
 return ['-filter_complex',`[0:V:0]${filter},format=yuv420p[main];[0:${pgs}][main]scale2ref=w=iw:h=ih[sub][base];[base][sub]overlay=eof_action=pass[captioned]`];
}

export function videoOptions(streams,hevc,pgs){
 const v=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 const a=streams.find(s=>s.codec_type==='audio');
 const copyH264=pgs==null&&v?.codec_name==='h264'&&v.pix_fmt==='yuv420p'&&v.width<=1920&&v.height<=1080&&v.level>0&&v.level<=42;
 const copyHEVC=pgs==null&&hevc&&v?.codec_name==='hevc'&&['yuv420p','yuv420p10le'].includes(v.pix_fmt)&&v.width<=3840&&v.height<=2160;
 const video=copyHEVC?['-c:v','copy','-tag:v','hvc1']:copyH264?['-c:v','copy']:[
  ...videoFilter("scale=-2:'trunc(min(720,ih)/2)*2'",pgs),
  '-c:v','libx264','-preset','ultrafast','-crf','23','-pix_fmt','yuv420p',
  '-threads',String(Math.min(6,Math.max(1,Math.floor(availableParallelism()/2)))),
 ];
 const audio=a?.codec_name==='aac'&&a.profile==='LC'&&a.channels===2?['-c:a','copy']:['-c:a','aac','-ac','2','-b:a','128k'];
 return {copyHEVC,args:[...video,...audio]};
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
  const pgs=ffmpeg&&isPGS(stream);
  if(!pgs&&!textCodecs.has(stream.codec_name)){hasImages=true;continue;}
  const info=trackLabel(stream.tags?.language,stream.tags?.title,'Track '+(stream.index+1));
  if(stream.disposition?.forced&&!/forced/i.test(info.label))info.label+=' · Forced';
  if(stream.disposition?.hearing_impaired&&!/sdh/i.test(info.label))info.label+=' · SDH';
  if(pgs)info.label+=' · PGS';
  tracks.push({id:trackId(key+'|'+stream.index),...info,file,index:stream.index,pgs:pgs||undefined});
 }
 const seen=new Map();
 for(const track of tracks){
  const count=(seen.get(track.label)||0)+1;
  seen.set(track.label,count);
  if(count>1)track.label+=' ('+count+')';
 }
 return {tracks,hasImages};
}

// Only paths and stream indices discovered on the server reach FFmpeg.
export async function sendSubtitle(res,{file,format,index},ffmpeg){
 res.setHeader('Content-Type','text/vtt; charset=utf-8');
 if(format){
  const info=await lstat(file);
  if(!info.isFile()||info.size>limit)throw Error('Subtitle unavailable.');
  if(format==='srt'||format==='vtt'){
   const bytes=await readFile(file);
   let text;
   try{text=new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':'utf-8',{fatal:true}).decode(bytes);}
   catch{text=new TextDecoder('windows-1252').decode(bytes);}
   text=text.replace(/\r\n?/g,'\n').trim();
   if(format==='vtt'&&/^WEBVTT(?:\s|$)/.test(text))return res.end(text+'\n');
   if(format!=='srt'||!text.includes('-->'))throw Error('Invalid subtitles.');
   const cues=text.replace(/^(\d{2,}:\d\d:\d\d)[,.](\d{3})\s*-->\s*(\d{2,}:\d\d:\d\d)[,.](\d{3}).*$/gm,'$1.$2 --> $3.$4');
   return res.end('WEBVTT\n\n'+cues+'\n\n');
  }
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
