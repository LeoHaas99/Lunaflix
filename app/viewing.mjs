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

// Count a person once per title, even for multiple roles or repeated viewings.
// Prefer person IDs so namesakes stay separate and alternate spellings combine.
function peopleRanking(people,titles,minimum){
 const rows=[...people.values()].filter(p=>p.ids.size>=minimum);
 const names=new Map();
 for(const {name} of rows)names.set(name,(names.get(name)||0)+1);
 const credits=new Map();
 for(const {id,name,ids,image,roles} of rows){
  const label=id&&names.get(name)>1?name+' (TMDB '+id+')':name;
  const details={image,ids:[...ids]};
  if(roles)details.roles=Object.fromEntries(Array.from(roles,([key,names])=>[key,[...names].join(' / ')]));
  credits.set(label,details);
 }
 const ranking=Array.from(credits,([name,{ids}])=>[name,ids.reduce((sum,id)=>sum+titles.get(id).seconds,0)]);
 ranking.sort(([a,s],[b,t])=>credits.get(b).ids.length-credits.get(a).ids.length||t-s||a.localeCompare(b));
 return {ranking,credits:Object.fromEntries(credits)};
}

export function statistics(p,groups,metadata,extra,year,month,diary=[]){
 const prefix=year===0?'':String(year)+(month?'-'+String(month).padStart(2,'0'):'');
 const calendar={},titles=new Map(),types={movie:0,series:0};
 const shelf=new Map(),categories={genres:new Map(),decades:new Map()};
 const library=new Map(groups.map(g=>[g.id,g])),actors=new Map(),directors=new Map();
 const matched=new Map();
 const coverage={actors:0,directors:0};
 // Duplicate library groups for one film must not make its entire cast
 // look like repeat appearances. Movie and TV IDs use separate namespaces.
 function titleId(id,kind,tmdbId=metadata[id]?.tmdbId){
  if(!tmdbId)return id;
  const key=kind+':'+tmdbId;
  if(!matched.has(key))matched.set(key,id);
  return matched.get(key);
 }
 // Keep the title ID through aggregation. Remakes can share a name, and
 // different editions and episodes can share a single library backdrop.
 function record(id,title,kind,date,seconds,entry){
  const row=titles.get(id)||{id,kind,title,seconds:0,days:{},
   year:metadata[id]?.releaseDate?.slice(0,4)||library.get(id)?.year||entry?.year,
   tmdbId:metadata[id]?.tmdbId||entry?.tmdbId};
  row.seconds+=seconds;
  row.days[date]=(row.days[date]||0)+seconds;
  titles.set(id,row);
  calendar[date]=(calendar[date]||0)+seconds;
  types[kind]+=seconds;
 }
 function credit(map,person,id){
  const {name,image,id:personId}=typeof person==='string'?{name:person}:person;
  if(!name)return;
  const key=personId||name;
  const entry=map.get(key)||{name,id:personId,ids:new Set()};
  entry.ids.add(id);
  if(person.role){
   entry.roles??=new Map();
   if(!entry.roles.has(id))entry.roles.set(id,new Set());
   entry.roles.get(id).add(person.role);
  }
  if(image)entry.image=image;
  map.set(key,entry);
 }
 const playback=p.viewingDays||{},samples=new Map();
 for(const [date,records] of Object.entries(playback)){
  if(!date.startsWith(prefix))continue;
  for(const [groupId,r] of Object.entries(records)){
   const id=titleId(groupId,r.kind),key=date+'|'+id;
   record(id,r.title,r.kind,date,r.seconds);
   samples.set(key,{date,id,title:r.title,year:titles.get(id).year,seconds:(samples.get(key)?.seconds||0)+r.seconds});
  }
 }
 // A diary entry is a whole viewing with an approximate runtime. Prefer
 // measured samples for the first same-day viewing of the same movie.
 const summary={total:diary.length,entries:[],days:{},estimated:0,overlaps:0,unknown:0};
 for(const entry of diary){
  const {date,title,duration}=entry;
  if(!date.startsWith(prefix))continue;
  const id=titleId(entry.id,'movie',entry.tmdbId);
  const key=date+'|'+id;
  const sample=samples.get(key);
  const overlap=entry.overlapped!==false&&!!sample;
  const seconds=overlap?0:duration;
  if(overlap){summary.overlaps++;samples.delete(key);}
  else if(!duration)summary.unknown++;
  summary.estimated+=seconds;
  summary.days[date]=(summary.days[date]||0)+1;
  summary.entries.push(overlap?{...entry,id,overlap,seconds:sample.seconds}:{...entry,id,overlap});
  record(id,title,'movie',date,seconds,entry);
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
 }
 // A logged film still counts when its runtime is unknown or the file is gone.
 for(const t of titles.values()){
  const group=library.get(t.id),info=extra(group||t)||{};
  const crew=info.directors?.length?info.directors:group?.directors||[];
  if(t.kind==='movie'&&crew.length){
   coverage.directors++;
   for(const person of crew)credit(directors,person,t.id);
  }
  if(info.cast?.length){
   coverage.actors++;
   for(const person of info.cast)credit(actors,person,t.id);
  }
  if(!t.seconds)continue;
  for(const genre of info.genres||[])credit(categories.genres,genre,t.id);
  if(+t.year)credit(categories.decades,Math.floor(t.year/10)*10+'s',t.id);
 }
 const ordered=[...titles.values()].sort((a,b)=>b.seconds-a.seconds);
 const rankings={titles:ordered.filter(t=>t.seconds>0).slice(0,5).map(t=>[t.title,t.seconds])};
 const credits={};
 for(const [key,people,minimum] of [['directors',directors,1],['actors',actors,2]]){
  const result=peopleRanking(people,titles,minimum);
  rankings[key]=result.ranking;
  credits[key]=result.credits;
 }
 for(const [key,map] of Object.entries(categories)){
  const rows=Array.from(map,([name,{ids}])=>[name,Array.from(ids).reduce((sum,id)=>sum+titles.get(id).seconds,0)]);
  rankings[key]=rows.sort((a,b)=>b[1]-a[1]).slice(0,5);
  credits[key]=Object.fromEntries(rankings[key].map(([name])=>{
   const {image,ids}=map.get(name);
   return [name,{image,ids:[...ids]}];
  }));
 }
 const complete=[...shelf].filter(([,v])=>v[0]>=2&&v[0]===v[1]).map(([name,v])=>[name,v[0]]).sort((a,b)=>b[1]-a[1]);
 const dates=[...Object.keys(playback),...diary.map(row=>row.date)];
 return {types,calendar,watched,complete,count:titles.size,diary:summary,rankings,credits,coverage,titles:ordered,
  periods:[...new Set(dates.map(k=>k.slice(0,7)))].sort().reverse(),
  years:[...new Set(dates.map(k=>k.slice(0,4)))]};
}
