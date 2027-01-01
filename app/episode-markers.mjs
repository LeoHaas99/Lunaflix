import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {stat} from 'node:fs/promises';
import {lastEpisode,nextEpisode} from './public/continue.js';
import {seasonLayout} from './episode-guide.mjs';

const execute=promisify(execFile),day=86400000;
const seconds=ms=>Number.isFinite(ms)?Math.round(ms/1000):0;
const tail=(start,total)=>start>total*.7&&start>total-480&&start<total-4;
const opening=(start,end,total)=>start>=0&&end-start>=4&&end-start<=210&&end<total*.5;
export function chapterMarks(chapters,total){
 const result={};
 for(const c of chapters){
  const title=c.tags?.title||'',start=Math.floor(+c.start_time),end=Math.ceil(+c.end_time);
  if(opening(start,end,total)&&/\b(intro|opening|op|vorspann|main titles?|title sequence|theme)\b/i.test(title))result.intro=[start,end];
  if(tail(start,total)&&/\b(end\s*credits?|closing|credits|abspann|ending|outro|ed|end titles)\b/i.test(title)&&!/post|after|mid.credit/i.test(title)){
   result.credit=start;
   result.final=c===chapters.at(-1)&&Math.abs(end-total)<=2;
  }
 }
 return result;
}
// Only the last credit block can launch the next episode. Keep earlier blocks
// and any intervening scenes intact, even if the last block is very short.
export function combineMarks(total,chapters,remote,visual,audio={}){
 const result={};
 const openingMark=remote?.intro?.[0];
 const a=seconds(openingMark?.start_ms),b=seconds(openingMark?.end_ms);
 result.intro=chapters.intro||(opening(a,b,total)?[a,b]:audio.intro);
 const blocks=Array.isArray(remote?.credits)?remote.credits:[];
 const last=blocks.at(-1),start=seconds(last?.start_ms);
 const possible=[visual?.start,audio.credit].filter(t=>tail(t,total));
 if(visual?.sceneAfter||chapters.credit&&!chapters.final)return result;
 if(last&&(!tail(start,total)||last.end_ms!==null&&Math.abs(seconds(last.end_ms)-total)>=2))return result;
 const candidate=tail(start,total)?start:chapters.credit||possible[0];
 if(!candidate||remote?.preview?.some?.(clip=>seconds(clip.end_ms)>candidate))return result;
 result.credit=candidate;
 // Never trust a duration guess, a dark scene or an audio match alone.
 const agrees=t=>t&&Math.abs(t-candidate)<=6;
 const remoteFinal=last&&agrees(start)&&(last.end_ms===null||Math.abs(seconds(last.end_ms)-total)<2);
 result.safe=!!(!visual?.sceneAfter&&(!blocks.length||remoteFinal)&&
  ((chapters.final&&agrees(chapters.credit)&&(remoteFinal||possible.some(agrees)))||
   (remoteFinal&&agrees(visual?.start))));
 return result;
}

async function run(exe,args){
 const {stdout}=await execute(exe,['-v','error','-protocol_whitelist','file',...args],
  {windowsHide:true,timeout:24000,encoding:'buffer',maxBuffer:24*1024*1024});
 return stdout;
}
// Measure text-like horizontal runs in successive dark frames. No frames or
// audio leave memory. A return to full-frame imagery vetoes early autoplay.
export function visualMarks(bytes,total){
 const size=240*136;
 let first=null,hits=0,start,sceneAfter=false,normal=0;
 for(let i=0;i+size<=bytes.length;i+=size){
  let dark=0,lines=0;
  for(let y=i;y<i+size;y+=240){
   let runs=0;
   for(let j=y;j<y+240;j++){
    if(bytes[j]<36)dark++;
    if(j>y&&bytes[j]>82&&bytes[j-1]<=82)runs++;
   }
   if(runs>=4)lines++;
  }
  const time=total-(bytes.length-i)/size;
  if(dark/size>.88&&lines>=3){
   if(first===null)first=time;
   normal=0;
   if(++hits>=6&&!start)start=Math.ceil(first);
  }else if(dark/size<.8&&++normal>=2){
   if(start)sceneAfter=true;
   first=null;hits=0;
  }
 }
 return {start,sceneAfter};
}

// A coarse acoustic fingerprint of changes in energy in three frequency
// ranges every quarter second. Match long repeated passages in adjacent files.
export function fingerprint(pcm){
 const out=[];
 let prev;
 for(let i=0;i+2000<=pcm.length;i+=2000){
  let low=0,mid=0,high=0,x=0,y=0;
  for(let j=i;j<i+2000;j+=2){
   const sample=pcm.readInt16LE(j);
   low+=Math.abs(sample+x+y);mid+=Math.abs(sample-y);high+=Math.abs(sample-2*x+y);
   y=x;x=sample;
  }
  const s=[low,mid,high];
  if(prev)out.push(low<30000?-1:s.reduce((bits,v,n)=>bits|((v>prev[n]?1:0)<<n),0));
  prev=s;
 }
 return out;
}
export function repeated(a,b){
 let best=0,match;
 const span=64;
 for(let offset=span-b.length;offset<=a.length-span;offset++){
  let score=0;
  const hit=i=>a[i]>=0&&a[i]===b[i-offset]?1:0;
  const start=Math.max(0,offset);
  let first;
  for(let i=start;i<Math.min(a.length,b.length+offset);i++){
   score+=hit(i);
   if(i-start>=span)score-=hit(i-span);
   if(i-start+1>=span&&score>=50){
    if(first===undefined){
     first=i-span+1;
     while(first<i&&!hit(first))first++;
    }
    if(hit(i)&&i-first>best){
     best=i-first;match=[Math.ceil(first/4),Math.floor(i/4)];
    }
   }else first=undefined;
  }
 }
 if(best<60)return null;
 // Constant tones and unchanging background noise are poor boundaries.
 return new Set(a.slice(match[0]*4,match[1]*4)).size>=3?match:null;
}

export function markerService({get,put,provider,ffmpeg='ffmpeg',art,items,guide}){
 const probe=path.join(path.dirname(ffmpeg),'ffprobe'+path.extname(ffmpeg));
 let pending=Promise.resolve();
 async function analyse(file,neighbor,ready){
  const info=await stat(file.path),key='segments.v1.'+file.id;
  const stamp=[info.size,info.mtimeMs,neighbor?.id,neighbor?.size,neighbor?.mtimeMs].join('-'),cached=get(key);
  if(cached?.stamp===stamp){
   ready(cached.total,cached.chapters);
   return cached;
  }
  const data=JSON.parse(await run(probe,['-show_entries','format=duration:chapter=start_time,end_time:chapter_tags=title','-of','json',file.path]));
  const total=+data.format.duration;
  if(!Number.isFinite(total)||total<180)return null;
  const chapters=chapterMarks(data.chapters||[],total);
  ready(total,chapters);
  const common=['-nostdin','-threads','1'];
  const end=Math.min(120,Math.floor(total/3));
  const visual=await run(ffmpeg,[...common,'-sseof',String(-end),'-skip_frame','nokey','-i',file.path,
   '-map','0:V:0','-an','-sn','-dn','-filter_threads','1','-vf','fps=1,scale=240:136:flags=area,format=gray','-f','rawvideo','pipe:1'])
   .then(bytes=>visualMarks(bytes,total)).catch(()=>null);
  const audio={};
  if(neighbor){
   for(const closing of [false,true]){
    if(closing?chapters.credit:chapters.intro)continue;
    const length=closing?end:Math.min(300,Math.floor(total/2));
    const sample=f=>run(ffmpeg,[...common,...(closing?['-sseof',String(-length)]:[]),'-i',f.path,'-t',String(length),
     '-map','0:a:0','-vn','-sn','-dn','-ac','1','-ar','4000','-f','s16le','pipe:1']).then(fingerprint);
    try{
     const match=repeated(await sample(file),await sample(neighbor));
     if(!match)continue;
     if(closing)audio.credit=Math.ceil(total-end+match[0]);
     else if(opening(...match,total))audio.intro=match;
    }catch{/* Some editions lack a decodable audio track. */}
   }
  }
  const record={stamp,total,chapters,visual,audio};
  put(key,record);return record;
 }
 return async function plan(file,emit){
  if(file.kind!=='series'||!file.season||!file.episode)return;
  const files=items().filter(f=>f.groupId===file.groupId);
  let next=nextEpisode(files,file);
  if(next?.season!==file.season&&next){
   // A later season on disk alone cannot prove we reached the finale.
   const known=Object.keys(await guide(file)).map(Number);
   if(!known.length||Math.max(...known)!==lastEpisode(file))next=null;
  }
  emit({next});
  const neighbor=files.filter(f=>f.season===file.season&&f.episode!==file.episode&&f.episode>0)
   .sort((a,b)=>Math.abs(a.episode-file.episode)-Math.abs(b.episode-file.episode))[0];
  // Offer a known intro before slower frame and audio checks finish.
  // Wait for all available evidence before allowing an automatic transition.
  let lookup;
  const task=pending.then(()=>analyse(file,neighbor,(total,chapters)=>{
   if(chapters.intro)emit({next,intro:chapters.intro});
   lookup=online(file,total).then(result=>{
    const {intro}=combineMarks(total,chapters,result);
    if(intro&&!chapters.intro)emit({next,intro});
    return result;
   }).catch(()=>null);
  }));
  pending=task.catch(()=>null);
  const local=await task;
  if(!local)return;
  const {total,chapters,visual,audio}=local;
  emit({next,...combineMarks(total,chapters,await lookup,visual,audio)});
 };
 async function online(file,total){
  const id=art.metadata[file.groupId]?.tmdbId;
  if(!id||file.episodeEnd||get('onlineSegments',true)===false)return;
  const slots=seasonLayout(get,file.groupId,file.season,id),slot=slots?.[file.episode-1];
  // Split and combined edits have different timelines from the broadcast.
  if(slots&&(!slot||slot.episodeEnd||slots.some(s=>s!==slot&&s.episode===slot.episode&&s.season===slot.season)))return;
  const season=slot?.season??file.season,episode=slot?.episode??file.episode;
  const query=new URLSearchParams({tmdb_id:id,season,episode,duration_ms:Math.round(total*1000)});
  return provider.cached('intro',query.toString(),30*day,async()=>{
   const res=await provider.send('intro','https://api.theintrodb.org/v4/media?'+query);
   if(res.status===404||res.status===204)return null;
   if(!res.ok)throw Error('Timestamp lookup unavailable');
   const data=await res.json();
   if(data.type!=='tv'||(data.episode!=null&&Number(data.episode)!==episode)||(data.season!=null&&Number(data.season)!==season))return null;
   return data.intro?.length||data.credits?.length?{intro:data.intro,credits:data.credits,preview:data.preview}:null;
  },7*day);
 }
}
