import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {sidecarText} from './phone-media.mjs';

const run=promisify(execFile);
const textLimit=5*1024*1024,imageLimit=128*1024*1024;

// A refresh can skip even the extraction when the movie and its sidecars
// are unchanged. Paths and stream indices never appear in the response.
async function revision(tracks){
 const hash=createHash('sha256').update('offline-subtitles-1');
 for(const {id,label,language,file,format} of tracks){
  hash.update(JSON.stringify([id,label,language]));
  if(format){
   const {size,mtimeMs}=await lstat(file);
   hash.update(size+'|'+mtimeMs);
  }
 }
 return '"'+hash.digest('hex')+'"';
}

// Demux the movie once, even for discs with dozens of languages. Only the
// selected subtitle streams leave the demuxer. Never touch the prepared MP4.
async function extract(embedded,convert){
 if(!embedded.length)return;
 const outputs=embedded.flatMap(({index,overlay,id})=>[
  '-map','0:'+index,'-c:s',overlay?'copy':'webvtt','-fs',String(overlay?imageLimit:textLimit),
  '-f',overlay?'matroska':'webvtt',id+(overlay?'.mks':'.vtt')
 ]);
 await convert(['-i',embedded[0].file,...outputs]);
}

async function textTrack(track,folder,convert){
 const name=track.id+'.vtt';
 if(track.format){
  const text=await sidecarText(track);
  if(text)return {bytes:Buffer.from(text)};
  await convert(['-f','ass','-i',track.file,'-map','0:0','-c:s','webvtt','-fs',String(textLimit),'-f','webvtt',name]);
 }
 const file=path.join(folder,name);
 if((await stat(file)).size>=textLimit)throw Error('Oversized subtitles.');
 const bytes=await readFile(file);
 if(bytes.toString('utf8',0,6)!=='WEBVTT')throw Error('Invalid subtitles.');
 if(bytes.includes('-->'))return {bytes};
}

// Decode only the image subtitles (PGS or VobSub), retaining the movie's
// timeline and transparent clear frames. Matroska cues have millisecond
// timestamps. FFmpeg also emits repeats one microsecond before a change.
async function imageTrack({id},folder,convert){
 const input=id+'.mks',output=id+'.png',index=id+'.txt';
 if((await stat(path.join(folder,input))).size>=imageLimit)throw Error('Oversized subtitles.');
 await convert(['-copyts','-i',input,'-filter_complex',
  "[0:s:0]settb=AVTB,select='not(mod(pts,1000))',scale=w='min(iw,1280)':h=-2:flags=bilinear,format=rgba[art]",
  '-map','[art]','-fps_mode','passthrough','-enc_time_base','1:1000','-threads','2',
  '-c:v','png','-compression_level','4','-stats_mux_pre',index,'-stats_mux_pre_fmt','{pts} {size}',
  '-fs',String(imageLimit),'-f','image2pipe',output]);
 const file=path.join(folder,output),{size}=await stat(file);
 if(!size)return;
 const times=await readFile(path.join(folder,index),'utf8');
 const frames=times.trim().split(/\r?\n/).map(line=>line.split(' ').map(Number));
 if(size>=imageLimit||frames.reduce((n,[,length])=>n+length,0)!==size)throw Error('Incomplete subtitle images.');
 return {file,size,frames};
}

// A length-prefixed JSON index followed by concatenated WebVTT and PNG
// bytes lets the phone slice just the current image out of a stored Blob.
export async function sendOfflineSubtitles(res,tracks,ffmpeg){
 const controller=new AbortController(),{signal}=controller;
 const stop=()=>controller.abort();
 res.once('close',stop);
 const etag=await revision(tracks);
 if(res.req.headers['if-none-match']===etag)return res.writeHead(304,{ETag:etag}).end();
 try{
  return await withSubtitleParts(tracks,ffmpeg,signal,async({index,parts,prefix,header,length,missing})=>{
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':4+header.length+length,
    'X-Subtitle-Count':index.length,...(missing?{'X-Subtitle-Incomplete':'1'}:{ETag:etag})});
   await pipeline(async function*(){
    yield prefix;
    yield header;
    for(const part of parts){
     if(part.bytes)yield part.bytes;
     else yield* createReadStream(part.file,{signal});
    }
   },res);
  });
 }finally{res.off('close',stop);}
}

// Use the same timeline, decoder and framing on the cable and on Wi-Fi.
export async function usbSubtitles(tracks,ffmpeg,signal){
 const text=tracks.filter(t=>!t.overlay);
 if(!text.length)return;
 return withSubtitleParts(text.slice(0,32),ffmpeg,signal,({index,prefix,header,parts,length,missing})=>{
  if(!index.length||length>32*1024*1024)return {incomplete:missing||length>0};
  return {data:Buffer.concat([prefix,header,...parts.map(p=>p.bytes)]),count:index.length,
   incomplete:missing||text.length>32};
 });
}

async function withSubtitleParts(tracks,ffmpeg,signal,emit){
 const folder=await mkdtemp(path.join(tmpdir(),'lunaflix-subtitles-'));
 const convert=args=>run(ffmpeg,['-nostdin','-v','error','-protocol_whitelist','file',...args],
  {cwd:folder,windowsHide:true,timeout:600000,signal});
 try{
  const index=[],parts=[];
  let length=0,missing=false;
  try{await extract(tracks.filter(t=>!t.format),convert);}
  catch{
   // A cancelled or failed demux can leave truncated but valid-looking
   // WebVTT files. Only independent sidecars are safe to publish then.
   tracks=tracks.filter(t=>t.format);
   missing=true;
  }
  for(const track of tracks){
   signal.throwIfAborted();
   const {id,label,language,overlay}=track;
   try{
    const part=await (overlay?imageTrack:textTrack)(track,folder,convert);
    if(!part)continue; // Empty embedded tracks contain no cues.
    const size=part.bytes?.length??part.size;
    index.push({id,label,language,overlay,size,frames:part.frames});
    length+=size;
    parts.push(part);
   }catch{missing=true;}
  }
  signal.throwIfAborted();
  const header=Buffer.from(JSON.stringify(index)),prefix=Buffer.alloc(4);
  prefix.writeUInt32BE(header.length);
  return await emit({index,parts,prefix,header,length,missing});
 }finally{
  await rm(folder,{recursive:true,force:true,maxRetries:3});
 }
}
