import {continueFor} from './public/continue.js';
import {localAirDate} from './public/collection-seasons.js';

export const defaults={autoplay:false,spoilers:false,smartResume:true,dim:true};
export function experience(p){
 return {...defaults,...p.experience,hidden:p.dismissed||{},editions:p.editions||{},watchlist:p.watchlist||[]};
}
export function preferences(profiles,p,arg,files){
 const file=files.find(f=>f.id===arg.id);
 if(Object.hasOwn(defaults,arg.option)&&typeof arg.enabled==='boolean'){
  p.experience={...p.experience,[arg.option]:arg.enabled};
 }else if(arg.option==='edition'&&file?.kind==='movie'){
  p.editions??={};
  if(arg.enabled===true)p.editions[file.groupId]=file.id;
  else delete p.editions[file.groupId];
 }else if(arg.option==='dismiss'&&file){
  p.dismissed??={};
  const group={kind:file.kind,files:files.filter(f=>f.groupId===file.groupId)};
  const point=continueFor(group,profiles.view(p,arg.durations||{}).positions);
  if(arg.enabled===true&&point)p.dismissed[file.groupId]=point.rank;
  else delete p.dismissed[file.groupId];
 }else throw Error('Choose an available preference.');
 profiles.save();
 return experience(p);
}

// Only count movement consistent with elapsed wall time. A scrub or a long
// pause between reports cannot turn a few seconds into hours watched.
export function viewingLog(save,now=Date.now){
 const last=new Map();
 return (p,file,position,duration,session,stop=false)=>{
  const time=now(),key=[p.id,file.id,session].join('|'),prior=last.get(key);
  if(stop)last.delete(key);else last.set(key,{time,position});
  if(last.size>500)last.delete(last.keys().next().value);
  if(!prior||time-prior.time>45000)return;
  const delta=position-prior.position,elapsed=(time-prior.time)/1000;
  if(delta<=0||delta>elapsed*2+2)return;
  const seconds=Math.min(delta,Math.round(elapsed));
  if(!seconds)return;
  const day=localAirDate(new Date(time));
  p.viewingDays??={};
  const bucket=p.viewingDays[day]??={};
  const record=bucket[file.groupId]??={seconds:0,kind:file.kind,title:file.title};
  record.seconds+=seconds;
  save();
 };
}

export function statistics(p,groups,metadata,extra,year,month,diary=[]){
 const prefix=String(year)+(month?'-'+String(month).padStart(2,'0'):'');
 const calendar={},titles=new Map(),types={movie:0,series:0};
 const shelf=new Map(),ranks={directors:new Map(),actors:new Map(),genres:new Map(),decades:new Map()};
 // Keep the title ID through aggregation. Remakes can share a name, and
 // different editions and episodes can share a single library backdrop.
 function record(id,title,kind,date,seconds){
  const row=titles.get(id)||{id,kind,title,seconds:0,days:{}};
  row.seconds+=seconds;
  row.days[date]=(row.days[date]||0)+seconds;
  titles.set(id,row);
  calendar[date]=(calendar[date]||0)+seconds;
  types[kind]+=seconds;
 }
 function credit(map,name,id,image){
  if(!name)return;
  const entry=map.get(name)||{ids:new Set()};
  entry.ids.add(id);
  if(image)entry.image=image;
  map.set(name,entry);
 }
 const playback=p.viewingDays||{},samples=new Map();
 for(const [date,records] of Object.entries(playback)){
  if(!date.startsWith(prefix))continue;
  for(const [id,r] of Object.entries(records)){
   record(id,r.title,r.kind,date,r.seconds);
   samples.set(date+'|'+id,{date,id,title:r.title,seconds:r.seconds});
  }
 }
 // A diary entry is a whole viewing with an approximate runtime. Prefer
 // measured samples for the first same-day viewing of the same movie.
 const summary={total:diary.length,entries:[],days:{},estimated:0,overlaps:0,unknown:0};
 for(const entry of diary){
  const {date,id,title,duration}=entry;
  if(!date.startsWith(prefix))continue;
  const key=date+'|'+id;
  const sample=samples.get(key);
  const overlap=entry.overlapped!==false&&!!sample;
  const seconds=overlap?0:duration;
  if(overlap){summary.overlaps++;samples.delete(key);}
  else if(!duration)summary.unknown++;
  summary.estimated+=seconds;
  summary.days[date]=(summary.days[date]||0)+1;
  summary.entries.push(overlap?{...entry,overlap,seconds:sample.seconds}:{...entry,overlap});
  record(id,title,'movie',date,seconds);
  if(!entry.groupId&&entry.year&&seconds)credit(ranks.decades,Math.floor(+entry.year/10)*10+'s',id);
 }
 // Unmatched samples are one row per title and day, not completed plays.
 summary.playback=[...samples.values()];
 let watched=0;
 for(const g of groups){
  const seen=p.states[g.id]?.watched??g.files.every(f=>p.states[f.id]?.watched);
  if(seen)watched++;
  for(const name of g.directors||[]){
   const counts=shelf.get(name)||[0,0];
   counts[0]++;if(seen)counts[1]++;shelf.set(name,counts);
  }
  if(!titles.get(g.id)?.seconds)continue;
  const info=extra(g)||{},year=Number(metadata[g.id]?.releaseDate?.slice(0,4)||g.year);
  for(const director of g.directors||[])credit(ranks.directors,director,g.id);
  for(const actor of info.cast||[])credit(ranks.actors,actor.name,g.id,actor.image);
  for(const genre of info.genres||[])credit(ranks.genres,genre,g.id);
  if(year)credit(ranks.decades,Math.floor(year/10)*10+'s',g.id);
 }
 const ordered=[...titles.values()].sort((a,b)=>b.seconds-a.seconds);
 const rankings={titles:ordered.filter(t=>t.seconds>0).slice(0,5).map(t=>[t.title,t.seconds])};
 const credits={};
 for(const [key,map] of Object.entries(ranks)){
  const rows=Array.from(map,([name,{ids}])=>[name,Array.from(ids).reduce((sum,id)=>sum+titles.get(id).seconds,0)]);
  rankings[key]=rows.sort((a,b)=>b[1]-a[1]).slice(0,5);
  // Only send credits for the visible rankings, never the entire cast cache.
  credits[key]=Object.fromEntries(rankings[key].map(([name])=>{
   const {image,ids}=map.get(name);
   return [name,{image,ids:[...ids]}];
  }));
 }
 const complete=[...shelf].filter(([,v])=>v[0]>=2&&v[0]===v[1]).map(([name,v])=>[name,v[0]]).sort((a,b)=>b[1]-a[1]);
 return {types,calendar,watched,complete,count:titles.size,diary:summary,rankings,credits,titles:ordered,
  years:[...new Set([...Object.keys(playback),...diary.map(row=>row.date)].map(k=>k.slice(0,4)))]};
}
