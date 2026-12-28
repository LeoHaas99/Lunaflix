import {randomUUID} from 'node:crypto';
import {inProgress} from './progress.mjs';
import {finished} from './watch-confirmations.mjs';
import {localAirDate} from './public/collection-seasons.js';
import {applyOfflineTime,restoreMovieTime} from './viewing.mjs';
import {languageCode,validTrack} from './public/audio.js';

const key='viewerProfiles.v1', main='main';
const blank=(id,name)=>({id,name,states:{},positions:{},prompts:[],moviePlays:[]});
const copy=v=>structuredClone(v);
const samePath=(a,b)=>!!a&&!!b&&a.toLowerCase()===b.toLowerCase();
const sameRecord=(a,b)=>!!a&&!!b&&a.position===b.position&&samePath(a.historyPath,b.historyPath);

// Freeze the evidence for older daily samples before a new play replaces
// the saved position. Keep the raw data and every resume point intact.
function upgradeMovieHistory(p,items){
 if(p.moviePlays)return;
 p.moviePlays=[];
 const previous=new Set(),logged=new Set();
 const positions=new Map();
 for(const file of items){
  if(file.kind!=='movie')continue;
  const point=p.positions[file.id];
  if(!point)continue;
  const id=file.groupId;
  if(!positions.has(id))positions.set(id,[]);
  positions.get(id).push(point);
  if(point.completed??finished(point))previous.add(id);
 }
 for(const [date,records] of Object.entries(p.viewingDays||{})){
  for(const [id,row] of Object.entries(records)){
   if(row.kind!=='movie')continue;
   row.completed=(positions.get(id)||[]).some(point=>{
    if(point.updated&&localAirDate(new Date(point.updated))===date)return point.completed??finished(point);
    return finished({position:row.seconds,duration:point.duration});
   });
   if(row.completed)logged.add(id);
  }
 }
 const earlier=[...previous].filter(id=>!logged.has(id));
 if(earlier.length)p.earlierMovies=earlier;
}

export class Profiles {
 constructor(get,put,items=[],metadata={}){
  this.put=put;this.data=get(key,null);this.metadata=metadata;
  if(this.data){
   for(const p of this.data.people){
    upgradeMovieHistory(p,items);
    restoreMovieTime(p);
   }
   return;
  }
  const p=blank(main,'My profile');p.states=copy(get('states',{}));
  for(const f of items)if(f.importedWatched&&p.states[f.id]?.watched===undefined)p.states[f.id]={...p.states[f.id],watched:true};
  const previous=get('watchConfirmations',[]);
  p.prompts=previous.filter(e=>e.ready).map(({id,key})=>({id,key}));
  this.data={people:[p],seeded:false,owners:{},sessions:[],serial:0};
  for(const old of previous.filter(e=>!e.ready)){const f=items.find(x=>x.id===old.id);if(f)this.data.sessions.push({id:f.id,path:f.path,profileId:main,start:old.baseline??0,rank:this.rank(),before:{position:old.baseline??0,historyPath:f.path}});}
  this.save();
 }
 save(){this.put(key,this.data);}
 // Offline plays can arrive after a newer episode. Sort by play time while
 // preserving unique, decreasing ranks for live sessions started together.
 rank(){return this.data.serial=Math.min(-Date.now(),this.data.serial-1);}
 list(){return this.data.people.map(({id,name})=>({id,name}));}
 get(id=this.data.people[0].id){const p=this.data.people.find(p=>p.id===id);if(!p)throw Error('This profile no longer exists.');return p;}
 remove(id){
  if(!this.data.people.some(p=>p.id===id))throw new RangeError('Choose an existing profile to delete.');
  if(this.data.people.length===1)throw new RangeError('Keep at least one profile.');
  const next={...this.data,people:this.data.people.filter(p=>p.id!==id),
   sessions:this.data.sessions.filter(s=>s.profileId!==id),
   owners:Object.fromEntries(Object.entries(this.data.owners).filter(([,owner])=>owner!==id))};
  // Legacy player history belongs only to the original viewer.
  if(id===main){next.seeded=true;delete next.legacyBaseline;}
  this.put(key,next);this.data=next;
 }
 name(value,except){if(typeof value!=='string'||!value.trim()||value.trim().length>40)throw Error('Enter a profile name of 1 to 40 characters.');
  const name=value.trim();if(this.data.people.some(p=>p.id!==except&&p.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw Error('A profile with this name already exists.');return name;}
 add(value){const p=blank(randomUUID(),this.name(value));this.data.people.push(p);this.save();return {id:p.id,name:p.name};}
 rename(p,value){p.name=this.name(value,p.id);this.save();}
 seed(snapshot,items,legacyPlaying=false){
  if(this.data.seeded||!items.length||!snapshot.readable)return false;
  const p=this.get(main);
  for(const f of items)if(f.importedWatched&&p.states[f.id]?.watched===undefined)p.states[f.id]={...p.states[f.id],watched:true};
  for(const [id,v] of Object.entries(snapshot.positions)){
   if(!p.positions[id]){
    p.positions[id]={position:v.position,rank:v.rank,duration:v.duration};
    const item=finished(v)&&items.find(f=>f.id===id);
    if(item?.kind==='movie')(p.earlierMovies??=[]).push(item.groupId);
   }
   this.data.owners[id]=main;
  }
  // One final snapshot for the old, single-viewer session if the upgrade landed mid-film.
  if(legacyPlaying&&snapshot.found)this.data.legacyBaseline=Object.fromEntries(Object.entries(snapshot.positions).map(([id,v])=>[id,v.position]));
  this.data.seeded=true;this.save();return true;
 }
 finishLegacy(snapshot){
  const old=this.data.legacyBaseline;if(!old||!snapshot.readable)return;
  const p=this.get(main);
  for(const [id,v] of Object.entries(snapshot.positions)){
   if(Object.hasOwn(old,id)?p.positions[id]?.position!==old[id]:!!p.positions[id])continue;
   p.positions[id]={position:v.position,rank:v.rank,duration:v.duration};this.data.owners[id]=main;
  }
  delete this.data.legacyBaseline;this.save();
 }
 view(p,cache){
  const positions={};
  for(const [id,v] of Object.entries(p.positions)){
   const duration=cache[id]?.duration||v.duration||null;
   positions[id]={position:v.position,duration,rank:v.rank,inProgress:!v.completed&&inProgress(v.position,duration)};
   if(v.completed)positions[id].completed=true;
   if(v.exitedAtStart)positions[id].exitedAtStart=true;
  }
  return {positions,message:'Saved for '+p.name+' · Updates when MPC-BE closes.',confirmations:p.prompts};
 }
 // Return only the requested copies. A native launch changes lastPlayed
 // immediately, but its resume point is only authoritative after settlement.
 downloadHistory(p,files,cache){
  const history={},active=new Set(this.data.sessions.filter(s=>s.profileId===p.id).map(s=>s.id));
  let playing=false;
  for(const {id,groupId} of files){
   if(active.has(id)){playing=true;continue;}
   const point=p.positions[id],state=p.states[id];
   const watched=state?.watched??p.states[groupId]?.watched;
   if(!point&&watched===undefined)continue;
   const entry=history[id]={};
   if(point){
    const duration=cache[id]?.duration||point.duration||null;
    Object.assign(entry,{position:point.position,duration,rank:point.rank,
     updated:point.updated||Date.parse(state?.lastPlayed)||0,completed:!!point.completed||finished({...point,duration})});
    if(point.exitedAtStart)entry.exitedAtStart=true;
   }
   if(watched!==undefined)Object.assign(entry,{watched,watchedAt:p.watchedAt?.[id]||0});
  }
  return {history,playing};
 }
 setAutoMarkEpisodes(p,enabled){
  const previous=p.autoMarkEpisodes;
  p.autoMarkEpisodes=enabled;
  try{this.save();}catch(error){p.autoMarkEpisodes=previous;throw error;}
 }
 setTrackLanguage(p,item,kind,value,track){
  if(kind!=='audio'&&kind!=='subtitle')return false;
  const language=kind==='subtitle'&&value==='off'?'off':languageCode(value);
  if(!language||!item.groupId||!this.data.people.includes(p))return false;
  if(track!==undefined&&(!validTrack(track)||language==='off'||!item.id))return false;
  // Share language across editions and episodes. Only this file can use
  // its numbered choice, and only while that language is still preferred.
  const field=kind+'Language',key=kind+'Track';
  const previous=p.states[item.id]?.[key];
  const unchanged=track?previous?.language===language&&previous.size===item.size&&
    previous.number===track.number&&previous.count===track.count:!previous;
  if(p.states[item.groupId]?.[field]===language&&unchanged)return true;
  const states={...p.states,[item.groupId]:{...p.states[item.groupId],[field]:language}};
  if(track||previous){
   states[item.id]={...states[item.id]};
   if(track)states[item.id][key]={language,number:track.number,count:track.count,size:item.size};
   else delete states[item.id][key];
  }
  this.#commitProfile(p,{...p,states});
  return true;
 }
 #removeWatchlistMovie(p,groupId,at){
  if(!groupId||!p.watchlist?.length)return;
  const tmdbId=this.metadata[groupId]?.tmdbId;
  p.watchlist=p.watchlist.filter(entry=>{
   // A late offline sync must preserve a movie saved again for a rewatch.
   if(entry.saved>at||entry.media==='tv')return true;
   return entry.groupId!==groupId&&(!tmdbId||entry.tmdbId!==tmdbId);
  });
 }
 #applyWatched(p,id,watched,items,at=Date.now()){
  if(typeof watched!=='boolean')throw Error('Choose watched or unwatched.');
  p.watchedAt??={};
  p.states[id]={...p.states[id],watched};
  const group=items.filter(x=>x.groupId===id);
  for(const f of group){
   p.states[f.id]={...p.states[f.id],watched};
   p.watchedAt[f.id]=at;
  }
  const single=items.find(x=>x.id===id);
  if(single){
   p.watchedAt[id]=at;
   if(p.states[single.groupId]){
    p.states[single.groupId]={...p.states[single.groupId]};
    delete p.states[single.groupId].watched;
   }
  }
  if(watched){
   const item=single||group[0];
   if(item?.kind==='movie')this.#removeWatchlistMovie(p,item.groupId,at);
   p.prompts=p.prompts.filter(e=>e.id!==id&&!group.some(f=>f.id===e.id));
  }
 }
 #commitProfile(p,next){
  const people=this.data.people.map(person=>person===p?next:person);
  this.put(key,{...this.data,people});
  Object.assign(p,next);
 }
 setWatched(p,id,watched,items){
  const next={...p,states:{...p.states},watchedAt:{...p.watchedAt}};
  this.#applyWatched(next,id,watched,items);
  this.#commitProfile(p,next);
 }
 removeViewing(p,key){
  this.#commitProfile(p,{...p,removedViewings:[...(p.removedViewings||[]),key]});
 }
 // Both players save the watched change together with the final position.
 #recordCompletion(p,item,at=Date.now()){
  const watched=p.states[item.id]?.watched??p.states[item.groupId]?.watched;
  const date=localAirDate(new Date(at)),{groupId:id,title,year}=item;
  if(item.kind==='movie'){
   this.#removeWatchlistMovie(p,id,at);
   const play={key:randomUUID(),id,title,year,at,date,
    duration:p.positions[item.id].duration,watched:!!watched};
   if(p.movieTime?.[id]){
    play.days=p.movieTime[id].days;
    p.movieTime={...p.movieTime};
    delete p.movieTime[id];
   }
   // Copy on write so an unsuccessful offline batch cannot leak a finish.
   p.moviePlays=[...p.moviePlays,play];
  }else if(item.kind==='series'){
   const bucket=p.viewingDays?.[date],row=bucket?.[id]||{title,kind:'series',seconds:0};
   const series={...row,finishes:[...(row.finishes||[]),at]};
   p.viewingDays={...p.viewingDays,[date]:{...bucket,[id]:series}};
  }
  if(watched)return;
  if(item.kind==='series'&&p.autoMarkEpisodes===true){
   this.#applyWatched(p,item.id,true,[item],at);
  }else if(!p.prompts.some(entry=>entry.id===item.id)){
   p.prompts.push({id:item.id,key:randomUUID()});
  }
 }
 setSeasonWatched(p,groupId,season,watched,items){
  if(typeof groupId!=='string'||!groupId||!(season===null||Number.isSafeInteger(season)&&season>=0)||typeof watched!=='boolean')
   throw new TypeError('Choose a show, a season and a watched status.');
  const ids=new Set(items.filter(f=>f.kind==='series'&&f.groupId===groupId&&(f.season??null)===season).map(f=>f.id));
  if(!ids.size)return [];
  const states={...p.states},watchedAt={...p.watchedAt},at=Date.now();
  for(const id of ids){states[id]={...states[id],watched};watchedAt[id]=at;}
  // As with an individual episode, the show's status is now derived from its episodes.
  if(states[groupId]){states[groupId]={...states[groupId]};delete states[groupId].watched;}
  const prompts=watched?p.prompts.filter(entry=>!ids.has(entry.id)):p.prompts;
  this.#commitProfile(p,{...p,states,prompts,watchedAt});
  return [...ids];
 }
 startTime(p,id,cache){
  const v=p.positions[id];
  if(!v||v.completed||finished({...v,duration:cache[id]?.duration||v.duration}))return 0;
  const rewind=p.experience?.smartResume!==false&&v.position>=120&&v.updated>0&&Date.now()-v.updated>=3*86400000;
  return rewind?v.position-12:v.position;
 }
 recordBrowserPlayback(p,item,position,duration,ended,stopped,session='browser'){
  if(!item.sample)this.sample?.(p,item,position,duration,session,ended||stopped,false);
  this.#recordPlayback(p,item,position,duration,ended,stopped,Date.now(),this.rank());
  this.save();
 }
 #recordPlayback(p,item,position,duration,ended,stopped,at,rank,movieRun){
  const previous=p.positions[item.id];
  const offlineMovie=item.kind==='movie'&&Number.isSafeInteger(movieRun)&&movieRun>0;
  const already=previous?.completed&&(!offlineMovie||previous.movieRun===movieRun);
  const completed=ended||((stopped||already)&&finished({position,duration}));
  p.positions[item.id]={position,duration,rank,completed:!!completed,updated:at};
  if(offlineMovie)p.positions[item.id].movieRun=movieRun;
  p.states[item.id]={...p.states[item.id],lastPlayed:new Date(at).toISOString()};
  if(completed&&!already)this.#recordCompletion(p,item,at);
 }
 // A retry after a lost response must neither create another prompt nor
 // reorder Continue Watching. Only publish the batch after durable storage.
 syncOffline(p,changes,items){
  const next={...p,positions:{...p.positions},states:{...p.states},prompts:[...p.prompts],watchedAt:{...p.watchedAt}};
  if(changes.some(e=>e.timing)){
   next.movieTime=copy(p.movieTime||{});
   next.viewingDays=copy(p.viewingDays||{});
  }
  const files=new Map(items.map(f=>[f.id,f]));
  const results=changes.map(({id,at,position,duration,ended,stopped,watched,movieRun,timing})=>{
   const item=files.get(id);
   if(!item||at>Date.now())return 'retry';
   // A native launch may still fail and roll back its lastPlayed stamp.
   if(this.data.sessions.some(s=>s.profileId===p.id&&s.id===id))return 'retry';
   const played=next.positions[id]?.updated||Date.parse(next.states[id]?.lastPlayed)||0;
   const latest=Math.max(played,next.watchedAt[id]||0);
   if(at<=latest)return at===latest?'duplicate':'newer';
   if(typeof watched==='boolean'){
    // An offline season selection only covers the files on this device.
    this.#applyWatched(next,id,watched,[item],at);
    next.prompts=next.prompts.filter(entry=>entry.id!==id);
   }else{
    if(timing)applyOfflineTime(next,item,timing);
    this.#recordPlayback(next,item,Math.floor(position),Math.ceil(duration),ended,stopped,at,-at,movieRun);
    if(timing)next.positions[id].timing=timing;
   }
   return 'saved';
  });
  if(results.includes('saved'))this.#commitProfile(p,next);
  return results;
 }
 started(p,item,start,before){
  this.data.sessions=this.data.sessions.filter(s=>s.id!==item.id);
  p.prompts=p.prompts.filter(e=>e.id!==item.id);
  const rank=this.rank();
  this.data.sessions.push({id:item.id,path:item.path,profileId:p.id,start,before:before?{position:before.position,historyPath:before.historyPath}:null,rank});
  this.sample?.(p,item,start,item.duration,'desktop:'+rank);
  p.states[item.id]={...p.states[item.id],lastPlayed:new Date().toISOString()};this.save();
  return rank;
 }
 nativeProgress(p,item,rank,position,duration,ended){
  const session=this.data.sessions.find(s=>s.rank===rank&&s.profileId===p.id&&s.id===item.id);
  if(!session||session.last?.ended)return;
  session.last={position,duration,ended,at:Date.now()};
  this.sample?.(p,item,position,duration,'desktop:'+rank,ended,!ended);
  if(ended)this.save();
 }
 settle(snapshot,items,cache){
  if(!snapshot.readable)return false;
  for(const s of this.data.sessions){
   const p=this.get(s.profileId),raw=snapshot.positions[s.id],item=items.find(f=>f.id===s.id);
   if(!item)continue;
   if(p.positions[s.id]?.rank<s.rank)continue;
   // A session-bound report can verify a second finish even if MPC-BE
   // reset the file, or left the same shared history record as last time.
   const reported=s.last?.ended||s.last?.position>s.start&&finished(s.last);
   const changed=samePath(raw?.historyPath,s.path)&&(!sameRecord(raw,s.before)||raw.position===s.start);
   if(!changed&&!reported)continue;
   const useReport=reported&&(s.last.ended||!changed||raw.position===0);
   const {position,duration:total}=useReport?s.last:raw;
   const duration=cache[s.id]?.duration||total||s.last?.duration||p.positions[s.id]?.duration||null;
   const at=useReport?s.last.at:Date.now();
   if(!s.last?.ended)this.sample?.(p,item,position,duration,'desktop:'+s.rank,true,false);
   p.positions[s.id]={rank:s.rank,position,duration,updated:at};
   // A player exit at 0:00 is distinct from the zero saved by an explicit reset.
   if(item.kind==='series'&&position===0)p.positions[s.id].exitedAtStart=true;
   this.data.owners[s.id]=p.id;
   if(s.last?.ended||position!==s.start&&finished({position,duration})){
    if(item.kind==='movie')p.positions[s.id].completed=true;
    this.#recordCompletion(p,item,at);
   }
  }
  this.data.sessions=[];this.save();return true;
 }
 reset(p,id){
  if(p.positions[id]){
   p.positions[id]={...p.positions[id],position:0,updated:Date.now()};
   delete p.positions[id].exitedAtStart;
   delete p.positions[id].completed;
  }
  p.prompts=p.prompts.filter(e=>e.id!==id);this.save();
 }
 acknowledge(p,key,watched,items){
  const entry=p.prompts.find(e=>e.key===key),item=items.find(i=>i.id===entry?.id);
  if(!item)throw Error('This confirmation is no longer available for this profile.');
  if(typeof watched!=='boolean')throw Error('Choose whether to mark watched.');
  p.prompts=p.prompts.filter(e=>e.key!==key);
  if(watched)this.setWatched(p,item.kind==='movie'?item.groupId:item.id,true,items);else this.save();
 }
 move(old,next,target){
  if(old===next)return;
  for(const p of this.data.people){
   for(const map of [p.states,p.positions,p.watchedAt])if(map?.[old]){map[next]=map[old];delete map[old];}
   for(const e of p.prompts)if(e.id===old)e.id=next;
   for(const k of Object.keys(p.editions||{}))if(p.editions[k]===old)p.editions[k]=next;
  }
  if(this.data.owners[old]){this.data.owners[next]=this.data.owners[old];delete this.data.owners[old];}
  for(const s of this.data.sessions)if(s.id===old){s.id=next;s.path=target;}
  this.save();
 }
}
