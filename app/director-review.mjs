import {component} from './importer.mjs';

const order=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const nameKey=s=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
const cleanName=s=>typeof s==='string'?s.normalize('NFC').trim().replace(/\s+/g,' '):'';
function folderFor(name){
 const folder=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').replace(/[. ]+$/,'').trim();
 try{component(folder);return folder;}catch{return null;}
}
const personKey=p=>Number.isSafeInteger(p.id)&&p.id>0?'person:'+p.id:'name:'+nameKey(p.name);
const filmId=meta=>meta?.media!=='tv'&&Number.isSafeInteger(meta?.tmdbId)&&meta.tmdbId>0?meta.tmdbId:null;
export const matchedId=(meta,record)=>meta?.media==='tv'?null:filmId(meta)??(record?.importMatch?record.tmdbId:null);
export function importDirectorRecord(choice,match){
 if(!match||!choice||choice.tmdbId!==match.tmdbId||match.directors.length<2)throw Error('Review the matched film and its directors again.');
 if(!Array.isArray(choice.selected)||choice.selected.some(k=>!match.directors.some(d=>d.key===k)))throw Error('Choose only credited directors for this film.');
 return {tmdbId:match.tmdbId,people:match.directors.filter(d=>choice.selected.includes(d.key)),importMatch:true};
}
function creditChoices(credits,peopleByName=new Map()){
 const out=new Map();
 for(const p of credits){
  const name=cleanName(p.name);if(!name)continue;
  const ids=peopleByName.get(nameKey(name)),id=p.id||(ids?.size===1?[...ids][0]:null);
  if(!id&&ids?.size>1)continue;
  const key=personKey({id,name});if(out.has(key))continue;
  out.set(key,{key,name,folder:folderFor(id&&ids?.size>1?name+' (TMDB '+id+')':name)});
 }
 return [...out.values()];
}
function candidates(files,artwork,ignored){
 const skip=new Set(ignored),out=new Map();
 for(const f of files){
  if(f.kind!=='movie'||typeof f.relative!=='string'||!f.relative||/[\\/]/.test(f.relative)||skip.has(f.groupId)||out.has(f.groupId))continue;
  const match=artwork[f.groupId],id=match?.media==='tv'?null:match?.tmdbId;
  out.set(f.groupId,{id:f.groupId,title:f.title,year:f.year,tmdbId:Number.isSafeInteger(id)&&id>0?id:null});
 }
 return [...out.values()];
}
export function groupDirectorMovies(movies,people,legacy){
 const peopleByName=new Map(),groups=new Map(),pending=new Map(),matched=new Set();
 for(const p of Object.values(people).flat()){
  const name=cleanName(p.name);if(!p.id||!name)continue;const key=nameKey(name);
  if(!peopleByName.has(key))peopleByName.set(key,new Set());peopleByName.get(key).add(p.id);
 }
 const credits=movies.map(movie=>{
  const id=movie.tmdbId;if(!id)return [];
  matched.add(id);
  if(!Array.isArray(people[id]))pending.set(id,pending.get(id)||movie.id);
  return creditChoices(people[id]??(legacy[id]||[]).map(name=>({name})),peopleByName);
 });
 movies.forEach((movie,i)=>{
  for(const {key,name,folder} of credits[i]){
   if(!groups.has(key))groups.set(key,{key,name,folder,rows:new Map()});
   groups.get(key).rows.set(movie.id,{...movie,directors:credits[i]});
  }
 });
 const ready=[];
 for(const {key,name,folder,rows} of groups.values()){
  const movies=[...rows.values()],count=new Set(movies.map(m=>m.tmdbId)).size;
  movies.sort((a,b)=>order.compare(a.title,b.title)||Number(a.year||0)-Number(b.year||0)||a.id.localeCompare(b.id));
  ready.push({key,name,folder,count,movies});
 }
 ready.sort((a,b)=>order.compare(a.name,b.name)||a.key.localeCompare(b.key));
 return {groups:ready,eligible:movies.length,unmatched:movies.filter(m=>!m.tmdbId).length,matched:matched.size,pending:[...pending.values()]};
}
export function creditedDirectors(result){
 if(!Array.isArray(result?.crew))throw Error('TMDB returned incomplete credits. Please retry.');
 const seen=new Set(),people=[];
 for(const c of result.crew){if(c?.job!=='Director')continue;const name=cleanName(c.name);if(!name)continue;
  const id=Number.isSafeInteger(c.id)&&c.id>0?c.id:null,key=id||nameKey(name);
  if(!seen.has(key)){seen.add(key);people.push({id,name});}
 }
 return people;
}
export class DirectorShelfError extends Error {}
export class DirectorReview {
 constructor(get,put,art){this.get=get;this.put=put;this.art=art;this.inflight=new Map();this.revision=0;}
 async lookup(id,retryEmpty=false){
  const cached=this.get('directorPeople',{})[id];if(Array.isArray(cached)&&(cached.length||!retryEmpty))return cached;
  if(this.inflight.has(id))return this.inflight.get(id);
  const work=this.art.api('movie/'+id+'/credits').then(result=>{
   const people=creditedDirectors(result);
   // Other lookups can finish while this request is in flight. Merge into the latest records.
   this.put('directorPeople',{...this.get('directorPeople',{}),[id]:people});
   this.put('directorCache',{...this.get('directorCache',{}),[id]:people.map(p=>p.name)});
   this.revision++;
   return people;
  }).finally(()=>this.inflight.delete(id));
  this.inflight.set(id,work);return work;
 }
 catalogue(files,withKeys=false){
  const people=this.get('directorPeople',{}),legacy=this.get('directorCache',{}),records=this.get('movieDirectorLinks',{}),byName=new Map();
  for(const p of Object.values(people).flat()){
   if(!p.id||!p.name)continue;const key=nameKey(p.name);if(!byName.has(key))byName.set(key,new Set());byName.get(key).add(p.id);
  }
  const result={},byFilm=new Map();
  for(const {kind,groupId} of files){
   if(kind!=='movie'||Object.hasOwn(result,groupId))continue;
   const id=matchedId(this.art.metadata[groupId],records[groupId]);if(!id)continue;
   const cast=people[id]??legacy[id]?.map(name=>({name}));if(!cast)continue;
   if(!byFilm.has(id))byFilm.set(id,creditChoices(cast,byName).map(d=>({name:d.name,shelf:d.folder||d.name,...(withKeys?{key:d.key}:{})})));
   result[groupId]=byFilm.get(id);
  }
  return result;
 }
 async personForShelf(shelf,files){
  if(typeof shelf!=='string'||!shelf.trim()||shelf.length>320)throw new DirectorShelfError('Choose a director shelf.');
  const matches=d=>nameKey(d.shelf)===nameKey(shelf);
  const find=credits=>{
   const found=new Map();
   for(const d of Object.values(credits).flat())if(matches(d)&&d.key.startsWith('person:'))found.set(d.key,{id:Number(d.key.slice(7)),name:d.name});
   return found.size===1?[...found.values()][0]:null;
  };
  const credits=this.catalogue(files,true),known=find(credits);if(known)return known;
  // Older installations can have names or just a physical folder. Confirm the person
  // against an owned movie before looking up a filmography by ID.
  const records=this.get('movieDirectorLinks',{}),people=this.get('directorPeople',{}),tried=new Set();
  for(const f of files){
   if(f.kind!=='movie'||(!credits[f.groupId]?.some(matches)&&nameKey(f.collection||'')!==nameKey(shelf)))continue;
   const id=matchedId(this.art.metadata[f.groupId],records[f.groupId]);
   if(!id||tried.has(id)||Array.isArray(people[id])&&people[id].length)continue;
   tried.add(id);await this.lookup(id,true);
   const person=find(this.catalogue(files,true));if(person)return person;
  }
  throw new DirectorShelfError('This shelf has no confirmed TMDB director. Check the TMDB match on a movie in this shelf.');
 }
 async syncCatalogue(files,retry,onTotal,onDone){
  const people=this.get('directorPeople',{}),legacy=this.get('directorCache',{}),records=this.get('movieDirectorLinks',{});
  const ids=new Set(files.filter(f=>f.kind==='movie').map(f=>matchedId(this.art.metadata[f.groupId],records[f.groupId])).filter(id=>{
   const cached=people[id]??legacy[id];return id&&(!Array.isArray(cached)||(retry&&!cached.length));
  }));
  onTotal(ids.size);let failures=0,lastError;
  for(const id of ids){
   try{await this.lookup(id,retry);failures=0;}catch(error){lastError=error;if(++failures>=3)break;}finally{onDone();}
  }
  if(lastError)throw lastError;
 }
 links(includeReviewed=false){
  const result={};
  for(const [group,record] of Object.entries(this.get('movieDirectorLinks',{}))){
   if(record.tmdbId!==matchedId(this.art.metadata[group],record)||(!includeReviewed&&!record.people.length))continue;
   result[group]=record.people.map(p=>p.folder||p.name);
  }
  return result;
 }
 async creditOptions(tmdbId){
  const people=this.get('directorPeople',{}),legacy=this.get('directorCache',{})[tmdbId];
  const cast=people[tmdbId]??(legacy?legacy.map(name=>({name})):await this.lookup(tmdbId));
  const byName=new Map();
  for(const p of [...Object.values(people).flat(),...cast]){
   if(!p.id||!p.name)continue;const k=nameKey(p.name);if(!byName.has(k))byName.set(k,new Set());byName.get(k).add(p.id);
  }
  return {directors:creditChoices(cast,byName),byName};
 }
 async choices(group,files){
  const found=files.filter(f=>f.kind==='movie'&&f.groupId===group);
  if(!found.length)throw Error('Movie not found.');
  const folders=[...new Set(found.map(f=>f.relative.split(/[\\/]/)).filter(p=>p.length>1).map(p=>p[0]))];
  const saved=this.get('movieDirectorLinks',{})[group],tmdbId=matchedId(this.art.metadata[group],saved);
  if(!tmdbId)return {tmdbId:null,folders,directors:[],selected:[],reviewed:false};
  const {directors,byName}=await this.creditOptions(tmdbId);
  const reviewed=saved?.tmdbId===tmdbId;
  const selected=reviewed?directors.filter(d=>saved.people.some(p=>p.key===d.key||(p.key.startsWith('name:')&&nameKey(p.name)===nameKey(d.name)&&!(byName.get(nameKey(p.name))?.size>1)))).map(d=>d.key):[];
  return {tmdbId,folders,directors,selected,reviewed};
 }
 async prepare(group,choice,files){
  const o=await this.choices(group,files);
  if(!choice||!o.tmdbId||choice.tmdbId!==o.tmdbId)throw Error('The TMDB match changed. Open the director choices again.');
  if(!Array.isArray(choice.selected)||choice.selected.some(k=>!o.directors.some(p=>p.key===k)))throw Error('Choose only credited directors for this movie.');
  return {tmdbId:o.tmdbId,people:o.directors.filter(d=>choice.selected.includes(d.key))};
 }
 save(group,record){
  const links=this.get('movieDirectorLinks',{}),previous=links[group];
  if(record.tmdbId!==matchedId(this.art.metadata[group],previous))throw Error('The TMDB match changed. Open the director choices again.');
  this.put('movieDirectorLinks',{...links,[group]:{...record,...(previous?.importMatch&&previous.tmdbId===record.tmdbId?{importMatch:true}:{})}});
  this.revision++;
 }
 saveImport(group,record){
  const links=this.get('movieDirectorLinks',{}),old=links[group],known=matchedId(this.art.metadata[group],old);
  if(known&&known!==record.tmdbId)throw Error('The existing library title matches a different TMDB film.');
  // Another version may already have approved links. An import can add memberships without erasing them.
  const people=new Map((old?.tmdbId===record.tmdbId?old.people:[]).map(p=>[p.key,p]));
  for(const p of record.people)people.set(p.key,p);
  this.put('movieDirectorLinks',{...links,[group]:{...record,people:[...people.values()]}});
  this.revision++;
 }
 async preview(readItems,lookup=[]){
  const read=()=>candidates(readItems(),this.art.metadata,this.get('directorIgnored',[]));
  const available=new Map(read().map(m=>[m.id,m.tmdbId]));
  const ids=[...new Set(lookup.map(k=>available.get(k)).filter(Boolean))];
  const results=await Promise.allSettled(ids.map(id=>this.lookup(id)));
  const failures=results.filter(r=>r.status==='rejected');
  const preview=groupDirectorMovies(read(),this.get('directorPeople',{}),this.get('directorCache',{}));
  return {...preview,ignored:this.get('directorIgnored',[]).length,failed:failures.length,error:failures[0]?.reason?.message||''};
 }
}
