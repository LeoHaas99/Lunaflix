import {createHash} from 'node:crypto';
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

// TV still uses daily measured time. Movie entries come exclusively from
// confirmed finishes, even when playback spans days or changes devices.
export function viewingLog(save,now=Date.now){
 const last=new Map();
 return (p,file,position,duration,session,stop=false)=>{
  if(file.kind!=='series')return;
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

// Build the profile's complete log before applying a date range. An earlier
// watch still matters in a different month, or for another cut of a film.
export function viewingHistory(p,metadata,diary){
 const matched=new Map();
 function titleId(id,kind,tmdbId=metadata[id]?.tmdbId){
  if(!tmdbId)return id;
  const key=kind+':'+tmdbId;
  if(!matched.has(key))matched.set(key,id);
  return matched.get(key);
 }
 const removed=new Set(p.removedViewings),copies=new Map();
 // Old rows have no UUID. Give each a stable key independent of later
 // metadata matches, changes to filters, and removals of identical rows.
 function legacyKey(...parts){
  const hash=createHash('sha256').update(JSON.stringify([p.id,...parts])).digest('hex');
  const n=copies.get(hash)||0;
  copies.set(hash,n+1);
  return hash+'-'+n;
 }
 const samples=new Map();
 for(const [date,records] of Object.entries(p.viewingDays||{})){
  for(const [groupId,r] of Object.entries(records)){
   if(r.completed===false)continue;
   const id=titleId(groupId,r.kind),day=date+'|'+id;
   const sample=samples.get(day);
   if(sample)sample.seconds+=r.seconds;
   else samples.set(day,{key:legacyKey('daily',date,groupId),date,id,kind:r.kind,title:r.title,seconds:r.seconds});
  }
 }
 const plays=(p.moviePlays||[]).map(e=>({...e,id:titleId(e.id,'movie',e.tmdbId),kind:'movie'}));
 const entries=[],earliest=new Map();
 function remember(id,date){
  if(!earliest.has(id)||earliest.get(id)>date)earliest.set(id,date);
 }
 for(const entry of diary){
  const {date,title,year,uri}=entry;
  const id=titleId(entry.id,'movie',entry.tmdbId),day=date+'|'+id;
  const key=legacyKey('diary',date,title,year,uri);
  // Only old daily samples could overlap the import. A new finish is
  // always independent, including on the same day as a diary entry.
  const sample=entry.overlapped!==false&&samples.get(day);
  if(sample)samples.delete(day);
  if(removed.has(key))continue;
  entries.push({...entry,key,id,overlap:!!sample,...(sample&&{seconds:sample.seconds})});
  remember(id,date);
 }
 const playback=[...samples.values()].filter(row=>!removed.has(row.key));
 for(const e of playback)if(e.kind==='movie')remember(e.id,e.date);
 for(const e of playback)if(e.kind==='movie'&&earliest.get(e.id)<e.date)e.rewatch=true;
 for(const id of p.earlierMovies||[])remember(titleId(id,'movie'),'');
 for(const e of plays.sort((a,b)=>a.at-b.at)){
  if(removed.has(e.key))continue;
  e.rewatch=!!e.watched||earliest.get(e.id)<=e.date;
  remember(e.id,e.date);
  playback.push(e);
 }
 return {entries,playback};
}

export function statistics(p,groups,metadata,extra,year,month,diary=[]){
 const prefix=year===0?'':String(year)+(month?'-'+String(month).padStart(2,'0'):'');
 const calendar={},titles=new Map(),types={movie:0,series:0};
 const shelf=new Map(),categories={genres:new Map(),decades:new Map()};
 const library=new Map(groups.map(g=>[g.id,g])),actors=new Map(),directors=new Map();
 const coverage={actors:0,directors:0};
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
 const history=viewingHistory(p,metadata,diary);
 const summary={total:history.entries.length,entries:[],playback:[],days:{},estimated:0,overlaps:0,unknown:0};
 function include(entry,bucket){
  const {date,title,id,kind='movie'}=entry;
  if(!date.startsWith(prefix))return;
  const seconds=entry.seconds??entry.duration??0;
  if(entry.overlap)summary.overlaps++;
  if(!seconds)summary.unknown++;
  if(entry.seconds==null)summary.estimated+=seconds;
  record(id,title,kind,date,seconds,entry);
  if(bucket===summary.entries)summary.days[date]=(summary.days[date]||0)+1;
  bucket.push({...entry,year:entry.year||titles.get(id).year});
 }
 for(const entry of history.playback)include(entry,summary.playback);
 for(const entry of history.entries)include(entry,summary.entries);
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
 const dates=[...history.playback,...history.entries].map(row=>row.date);
 return {types,calendar,watched,complete,count:titles.size,diary:summary,rankings,credits,coverage,titles:ordered,
  periods:[...new Set(dates.map(k=>k.slice(0,7)))].sort().reverse(),
  years:[...new Set(dates.map(k=>k.slice(0,4)))]};
}
