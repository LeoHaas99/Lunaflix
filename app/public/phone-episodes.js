import {glyph} from './avatar-presets.js';
import {continueFor} from './continue.js';

const $=id=>document.getElementById(id);
const count=(n,label)=>n+' '+label+(n===1?'':'s');
const number=file=>file.episode==null?'':'Episode '+file.episode;
const watched=(file,history)=>history.states?.[file.id]?.watched??history.states?.[file.groupId]?.watched;

export function seasonSummary(files,history,conversion){
 const entry=continueFor({kind:'series',files},history.positions);
 const available=files.filter(f=>f.playable||conversion);
 const seen=files.filter(f=>watched(f,history)).length;
 const first=available.find(f=>!watched(f,history)&&!history.positions?.[f.id]?.completed);
 const target=available.includes(entry?.file)?entry.file:first||available[0];
 if(!target)return {seen};
 const resume=history.positions?.[target.id]?.inProgress;
 const next=(entry?.nextUp&&target===entry.file)||(first&&first!==available[0]);
 const action=resume?'Resume':next?'Up next':watched(target,history)?'Replay':'Play';
 const code=target.episode==null?target.episodeTitle:
  target.season==null?number(target):'S'+target.season+' E'+target.episode;
 return {seen,target,action,caption:[action,code].filter(Boolean).join(' · ')};
}

function node(tag,cls){
 const el=document.createElement(tag);
 el.className=cls;
 return el;
}

function episodeRow(file,play,conversion){
 const button=node('button','episode');
 const thumb=node('span','episode-thumb');
 const icon=node('span','episode-play');
 const bar=node('progress','episode-bar');
 const copy=node('span','episode-copy');
 const meta=node('span','episode-meta');
 const title=node('strong','episode-title');
 const state=node('small','episode-state');
 const named=file.episodeTitle?.trim();
 title.textContent=named||number(file)||'Other episode';
 button.disabled=!file.playable&&!conversion;
 thumb.setAttribute('aria-hidden','true');
 icon.append(glyph('play'));
 if(!button.disabled)thumb.append(icon,bar);
 copy.append(meta,title,state);
 button.append(thumb,copy);
 button.onclick=()=>play(file);
 return {file,button,thumb,update(history,summary,duration){
  const saved=history.positions?.[file.id];
  const runtime=saved?.duration||duration;
  const current=file===summary.target;
  const resume=saved?.inProgress;
  const seen=watched(file,history);
  button.classList.toggle('current',current);
  meta.textContent=[named&&number(file),runtime>0&&Math.max(1,Math.round(runtime/60))+' min'].filter(Boolean).join(' · ');
  bar.hidden=!(resume&&runtime>saved.position);
  if(!bar.hidden){bar.max=runtime;bar.value=saved.position;}
  const remaining=resume&&(runtime>saved.position?Math.ceil((runtime-saved.position)/60)+' min left':Math.floor(saved.position/60)+' min in');
  state.textContent=button.disabled?'Format unavailable':resume?'Resume · '+remaining:
   seen?'Watched':current&&summary.action==='Up next'?'Up next':'';
  state.classList.toggle('highlight',!!resume||state.textContent==='Up next');
  if(seen&&!resume&&!button.disabled)state.prepend(glyph('check'));
  const action=button.disabled?'':resume?'Resume':seen?'Replay':'Play';
  button.setAttribute('aria-label',[action,meta.textContent,title.textContent,remaining||(!action&&state.textContent)].filter(Boolean).join(', '));
 }};
}

export function episodeList(play){
 const list=$('files'),season=$('season'),primary=$('play-show');
 let rows=[],history,files,conversion,summary,observer;

 function update(latest){
  if(!rows.length)return;
  history=latest;
  summary=seasonSummary(files,history,conversion);
  $('season-progress').textContent=summary.seen?summary.seen+' of '+files.length+' watched':count(files.length,'episode');
  primary.hidden=!summary.target;
  if(summary.target){
   const caption=node('span','');
   caption.textContent=summary.caption;
   primary.replaceChildren(glyph('play'),caption);
   primary.onclick=()=>play(summary.target);
  }
  for(const row of rows)row.update(history,summary,row.duration);
 }

 async function preview(row){
  const request=row.request=new AbortController();
  try{
   const response=await fetch('/episode-preview/'+row.file.id,{signal:request.signal});
   if(!response.ok||request.signal.aborted)return;
   row.duration=Number(response.headers.get('X-Duration-Seconds'));
   row.update(history,summary,row.duration);
   if(response.status===204)return;
   const bytes=await response.blob();
   if(request.signal.aborted)return;
   const image=new Image();
   image.alt='';
   const url=URL.createObjectURL(bytes);
   image.onload=image.onerror=()=>URL.revokeObjectURL(url);
   image.src=url;
   row.thumb.prepend(image);
  }catch{
   // Playback remains available when a preview is skipped or the drive is offline.
  }finally{
   if(!request.signal.aborted)observer.unobserve(row.button);
  }
 }
 function clear(){
  observer?.disconnect();
  observer=null;
  for(const row of rows)row.request?.abort();
  rows=[];
  primary.hidden=true;
  primary.onclick=null;
 }
 return {
  clear,update,
  banner(all){
   const {seriesYear,backdrop,poster}=all[0];
   const seasons=new Set(all.map(f=>f.season).filter(s=>s>0)).size;
   const art=$('show-art');
   art.hidden=!(backdrop||poster);
   art.onerror=()=>{art.hidden=true;};
   if(!art.hidden)art.src=backdrop||poster;
   $('show-meta').textContent=[seriesYear,seasons&&count(seasons,'season'),count(all.length,'episode')].filter(Boolean).join(' · ');
  },
  render(items,latest,canConvert){
   clear();
   files=items;
   conversion=canConvert;
   season.hidden=season.options.length<2;
   $('season-name').textContent=season.hidden?season.selectedOptions[0].text:'';
   rows=files.map(file=>episodeRow(file,play,conversion));
   update(latest);
   list.replaceChildren(...rows.map(r=>r.button));
   list.scrollTop=0;
   if(!conversion||!('IntersectionObserver' in window))return;
   const byButton=new Map(rows.map(row=>[row.button,row]));
   observer=new IntersectionObserver((entries,owner)=>{
    if(owner!==observer)return;
    for(const entry of entries){
     const row=byButton.get(entry.target);
     if(entry.isIntersecting)void preview(row);
     else row.request?.abort();
    }
   },{root:list,rootMargin:'80px 0px'});
   for(const row of rows)observer.observe(row.button);
  },
  focus(file){
   const button=rows.find(r=>r.file===file)?.button;
   button?.focus({preventScroll:true});
   button?.scrollIntoView({block:'nearest'});
  },
 };
}
