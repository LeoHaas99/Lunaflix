import path from 'node:path';
import {stat} from 'node:fs/promises';
import {id} from './library.mjs';
import {mediaProbe} from './phone-media.mjs';

function releaseSource(text){
 const disc=/\b(?:blu[ .-]?ray|bd(?:rip|remux|25|50|66|100)|br[ .-]?rip)\b/i.test(text);
 if(disc)return /\b(?:bd)?remux\b/i.test(text)?'Blu-ray Remux':'Blu-ray';
 if(/\bweb[ .-]?dl\b/i.test(text))return 'WEB-DL';
 if(/\bweb[ .-]?rip\b/i.test(text))return 'WEBRip';
 if(/\bweb\b/i.test(text)&&/\b(?:\d{3,4}p|4k|hevc|h26[45]|x26[45])\b/i.test(text))return 'WEB';
 if(/\bremux\b/i.test(text))return 'Remux';
 if(/\bhdtv\b/i.test(text))return 'HDTV';
 if(/\bdvd(?:rip)?\b/i.test(text))return 'DVD';
 return '';
}

function resolution(video,text){
 // Scope films often have the black bars cropped away.
 const {width:w,height:h}=video;
 if(w>=7000||h>=4000)return '8K';
 if(w>=3600||h>=2100)return '4K';
 if(w>=1850||h>=1050)return '1080p';
 if(w>=1250||h>=700)return '720p';
 if(h)return h+'p';
 return text.match(/\b(8k|4k|2160p|1080p|720p|576p|480p)\b/i)?.[1].toLowerCase().replace(/2160p|4k/,'4K').replace('8k','8K');
}

function dynamicRange(video,text){
 const side=video.side_data_list||[];
 const dv=side.some(s=>/dovi|dolby vision/i.test(s.side_data_type))||/(\b(?:dovi|dolby[ .-]?vision)\b|\bdv\b)/i.test(text);
 const plus=side.some(s=>/2094-40|HDR10\+/i.test(s.side_data_type))||/\bhdr10(?:\+|plus)/i.test(text);
 if(dv)return plus?'Dolby Vision + HDR10+':'Dolby Vision';
 if(plus)return 'HDR10+';
 if(video.color_transfer==='arib-std-b67')return 'HLG';
 if(video.color_transfer==='smpte2084'||/\bhdr10\b/i.test(text))return 'HDR10';
 if(/\bhdr\b/i.test(text))return 'HDR';
 if(/\bhlg\b/i.test(text))return 'HLG';
}

// Playback needs evidence from the same video track. An edition name,
// a "4K HDR" filename or a high-resolution cover is not enough.
export function nativeUhdHdr({streams=[]}){
 const tracks=streams.filter(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 const video=tracks.find(s=>s.disposition?.default)||tracks[0];
 return !!video&&['4K','8K'].includes(resolution(video,''))&&!!dynamicRange(video,'');
}

const codecs={truehd:'TrueHD',eac3:'DD+',ac3:'DD',dts:'DTS',aac:'AAC',flac:'FLAC',opus:'Opus',mp3:'MP3',alac:'ALAC',vorbis:'Vorbis'};
function audioFormat(audio,text){
 const info=[audio.profile,audio.tags?.title].join(' ');
 let codec=codecs[audio.codec_name];
 if(audio.codec_name?.startsWith('pcm_'))codec='PCM';
 if(audio.codec_name==='dts')codec=info.match(/DTS(?:-HD (?:MA|HRA)|:X)/i)?.[0]||codec;
 if(!audio.codec_name){
  if(/\btrue[ .-]?hd/i.test(text))codec='TrueHD';
  else if(/\b(?:ddp|dd\+|e[ .-]?ac[ .-]?3|dolby digital plus)/i.test(text))codec='DD+';
  else if(/\b(?:dd(?=\d|\b)|ac[ .-]?3|dolby digital)/i.test(text))codec='DD';
  else if(/\bdts[ .-]?hd[ .-]?ma/i.test(text))codec='DTS-HD MA';
  else codec=text.match(/\b(dts|aac|flac|opus|mp3)/i)?.[1].toUpperCase();
 }
 const atmos=/\batmos\b/i.test(info)||(!audio.codec_name||['truehd','eac3'].includes(audio.codec_name))&&/\batmos\b/i.test(text);
 const channels=audio.channel_layout?.match(/^\d+\.\d+(?:\.\d+)?/)?.[0]||
  ({1:'Mono',2:'Stereo',6:'5.1',8:'7.1'})[audio.channels]||
  (!audio.channels&&text.match(/(?:^|[ .-]|ddp?|aac|ac3)([257]\.[01])\b/i)?.[1]);
 return [codec,atmos&&'Atmos',channels].filter(Boolean).join(' ');
}

export function movieLabel({streams=[],title},names=[]){
 const video=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic)||{};
 const tracks=streams.filter(s=>s.codec_type==='audio');
 const audio=tracks.find(s=>s.disposition?.default)||tracks[0]||{};
 const hints=[...names,title,video.tags?.title].filter(Boolean).map(s=>s.replaceAll('_',' '));
 const text=hints.join(' ');
 return [resolution(video,text),dynamicRange(video,text),hints.map(releaseSource).find(Boolean),audioFormat(audio,text)].filter(Boolean).join(' · ');
}

export function automaticEdition(edition,label){
 if(!label||edition?.endsWith(' '+label))return edition;
 if(!edition||/^\[Version \d+\]$/i.test(edition))return label;
 const cut=edition.replace(/(?:^| )(4K|1080p|720p)$/i,(m,res)=>label.startsWith(res)?'':m);
 return [cut,label].filter(Boolean).join(' · ');
}

export class MovieFormats {
 constructor(get,put,ffmpeg,onInspect){
  this.onInspect=onInspect;
  this.cache=get('movieFormats',{});
  this.revision=0;
  this.save=()=>{put('movieFormats',this.cache);this.revision++;};
  this.probe=mediaProbe(ffmpeg||'ffmpeg');
  this.pending=new Map();
 }
 current(file){
  const entry=this.cache[file.id];
  return entry?.size===file.size&&(file.mtimeMs==null||entry.mtimeMs===file.mtimeMs)?entry:null;
 }
 move(old,next){
  if(this.cache[old])this.cache[next]=this.cache[old];
  else delete this.cache[next];
  delete this.cache[old];
  this.save();
 }
 async inspect(target,source){
  const key=id(target),previous=this.cache[key];
  const {size,mtimeMs}=await stat(target);
  const details=await this.probe(target);
  if(!source&&previous!==this.cache[key])return;
  const same=previous?.size===size&&previous.mtimeMs===mtimeMs;
  // Retain filename evidence for a retry if ffprobe is unavailable during import.
  const hints=source?[path.basename(source),path.basename(path.dirname(source))]:same?previous.hints:undefined;
  const label=movieLabel(details,[...(hints||[]),path.basename(target)]);
  const probed=details.streams.some(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  if(probed)this.onInspect?.({id:key,size,mtimeMs},details);
  this.cache[key]={size,mtimeMs,label,probed,hints:probed?undefined:hints};
  this.save();
 }
 async backfill(items){
  const movies=items.filter(f=>f.kind==='movie'&&!this.current(f)?.probed);
  const counts=Map.groupBy(movies,f=>f.groupId);
  for(const file of movies.sort((a,b)=>counts.get(b.groupId).length-counts.get(a.groupId).length))
   this.pending.set(file.id,file);
  if(this.running)return;
  this.running=true;
  try{
   for(const [key,file] of this.pending){
    this.pending.delete(key);
    if(!this.current(file)?.probed)await this.inspect(file.path).catch(()=>{});
   }
  }finally{this.running=false;}
 }
}
