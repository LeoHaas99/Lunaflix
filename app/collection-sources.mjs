import {creditMovies,matchFilmLibrary,fileTitleKeys} from './director-filmography.mjs';
import {matchedId,creditedDirectors} from './director-review.mjs';
import {collectionLinks,sourceKey} from './public/collection-links.js';

const week=7*24*60*60*1000;
const types=new Set(['actor','studio']);
const goodId=id=>Number.isSafeInteger(id)&&id>0;
const key=s=>'collectionFilmography.'+s.type+'.'+s.tmdbId;
const same=(a,b)=>a?.type===b?.type&&a?.tmdbId===b?.tmdbId;
const unique=values=>[...new Set(values)];
export class CollectionInputError extends Error {}
export function collectionSource(value){
 if(value===null)return null;
 if(!types.has(value?.type)||!goodId(value.tmdbId)||typeof value.name!=='string'||!value.name.trim()||value.name.trim().length>250)throw new CollectionInputError('Choose an actor or studio from the TMDB search results.');
 return {type:value.type,tmdbId:value.tmdbId,name:value.name.trim()};
}
// Read old clients' single-source edits without letting them drop extra links they cannot see.
export function sourcesForSave(arg,existing){
 const prior=collectionLinks(existing);
 if(!Object.hasOwn(arg,'sources')){
  if(!Object.hasOwn(arg,'source'))return prior;
  const first=collectionSource(arg.source);
  if(prior.length>1){
   if(same(first,prior[0]))return prior;
   throw new CollectionInputError('Reload Lunaflix to change the linked actors and studios in this collection.');
  }
  return first?[first]:[];
 }
 if(!Array.isArray(arg.sources))throw new CollectionInputError('Choose a list of actors and studios.');
 const links=new Map();
 for(const value of arg.sources){
  const source=collectionSource(value);if(!source)throw new CollectionInputError('Choose an actor or studio from the TMDB search results.');
  if(!links.has(sourceKey(source)))links.set(sourceKey(source),source);
 }
 return [...links.values()];
}
// Match once against the union, so a filename ambiguous across two sources stays ambiguous.
// Another credit may have a poster or release date that the first one did not supply.
function unionFilms(lists){
 const films=new Map();
 for(const list of lists)for(const film of list.films){
  const old=films.get(film.tmdbId);
  if(!old){films.set(film.tmdbId,{...film});continue;}
  for(const field of ['title','originalTitle','releaseDate','overview','poster','backdrop'])if(!old[field]&&film[field])old[field]=film[field];
 }
 return [...films.values()];
}
// The scanner's group ID can change with the filename. Remember evidence for handpicked
// movies so a rename does not silently empty a collection. Ambiguous files stay unavailable.
export function resolveHandpicked(records,files,artwork,links,previous={}){
 const byGroup=new Map(),byTmdb=new Map(),bySize=new Map(),refs={},pins=new Set(records.flatMap(c=>c.members)),result=new Map();
 if(!pins.size)return {refs,result};
 const index=(map,key,id)=>{if(!map.has(key))map.set(key,new Set());map.get(key).add(id);};
 for(const f of files){
  if(f.kind!=='movie'||!f.title)continue;
  let info=byGroup.get(f.groupId);
  if(!info){
   const tmdbId=matchedId(artwork[f.groupId],links[f.groupId])||null;
   info={tmdbId,year:String(f.year||''),names:fileTitleKeys(f),sizes:[]};byGroup.set(f.groupId,info);
   if(tmdbId)index(byTmdb,tmdbId,f.groupId);
  }
  if(Number.isSafeInteger(f.size)&&f.size>0&&!info.sizes.includes(f.size)){
   info.sizes.push(f.size);index(bySize,info.year+'|'+f.size,f.groupId);
  }
 }
 for(const id of pins){
  let current=id,ref=byGroup.get(id);
  if(ref&&!ref.tmdbId&&previous[id]?.tmdbId)ref={...ref,tmdbId:previous[id].tmdbId};
  if(!ref){
   const old=previous[id],tmdbId=old?.tmdbId||matchedId(artwork[id],links[id]);
   const byCredit=tmdbId&&byTmdb.get(tmdbId);
   if(byCredit?.size===1)current=[...byCredit][0];
   else if(old?.year&&old.sizes?.length){
    const plausible=new Set();
    for(const size of old.sizes)for(const key of bySize.get(old.year+'|'+size)||[]){
     const f=byGroup.get(key);
     if((!tmdbId||!f.tmdbId||f.tmdbId===tmdbId)&&old.names.some(name=>f.names.includes(name)))plausible.add(key);
    }
    if(plausible.size===1)current=[...plausible][0];
   }
   ref=byGroup.get(current)||old;
   if(ref&&tmdbId&&!ref.tmdbId)ref={...ref,tmdbId};
  }
  if(ref)refs[id]=ref;
  if(current!==id)result.set(id,current);
 }
 return {refs,result};
}
export class CollectionSources {
 constructor(get,put,art,filmographies,now=Date.now){Object.assign(this,{get,put,art,filmographies,now});this.pending=new Map();}
 async search(type,query,page=1){
  if(!types.has(type)||typeof query!=='string'||!query.trim()||query.length>200||!goodId(page)||page>500)throw new CollectionInputError('Enter an actor or studio name to search.');
  const result=await this.art.api(type==='actor'?'search/person':'search/company',{query:query.trim(),page,language:'en-US'});
  if(!Array.isArray(result?.results))throw Error('TMDB returned an incomplete search. Please try again.');
  return {results:result.results.filter(r=>goodId(r?.id)&&typeof r.name==='string'&&r.name.trim()).map(r=>({
   type,tmdbId:r.id,name:r.name.trim(),detail:type==='actor'?[r.known_for_department,...(r.known_for||[]).slice(0,3).map(f=>f.title||f.name)].filter(Boolean).join(' · '):r.origin_country||''
  })),nextPage:page<Math.min(result.total_pages,500)?page+1:null};
 }
 async catalogue(source,refresh=false){
  const k=key(source);
  if(this.pending.has(k))return this.pending.get(k);
  const cached=this.get(k,null);
  if(!refresh&&cached&&this.now()-cached.saved<week)return {...cached,stale:false};
  const task=(async()=>{
   try{
    let rows=[],truncated=false;
    if(source.type==='actor'){
     const result=await this.art.api('person/'+source.tmdbId+'/movie_credits',{language:'en-US'});
     if(!Array.isArray(result?.cast))throw Error('TMDB returned incomplete acting credits. Please retry.');
     rows=result.cast;
    }else{
     const page=async n=>{
      const r=await this.art.api('discover/movie',{with_companies:String(source.tmdbId),sort_by:'primary_release_date.asc',language:'en-US',page:n});
      if(r?.page!==n||!Number.isSafeInteger(r.total_pages)||r.total_pages<0||!Array.isArray(r.results))throw Error('TMDB returned an incomplete studio catalogue. Please retry.');
      return r;
     };
     const first=await page(1);rows=first.results;truncated=first.total_pages>500;
     // A bounded group at a time, in page order. A failed page never replaces the last complete cache.
     for(let n=2,last=Math.min(first.total_pages,500);n<=last;n+=3){
      const pages=await Promise.all(Array.from({length:Math.min(3,last-n+1)},(_,i)=>page(n+i)));
      for(const r of pages)rows=rows.concat(r.results);
     }
    }
    const result={films:creditMovies(rows),saved:this.now(),truncated};this.put(k,result);return {...result,stale:false};
   }catch(e){if(cached)return {...cached,stale:true};throw e;}
  })().finally(()=>this.pending.delete(k));
  this.pending.set(k,task);return task;
 }
 async prepare(sources,existing){
  const prior=new Set(collectionLinks(existing).map(sourceKey));
  for(const s of sources)if(!prior.has(sourceKey(s))||!this.get(key(s),null))await this.catalogue(s);
 }
 async movieDirectors(id){
  if(!goodId(id))throw new CollectionInputError('Choose a valid TMDB movie.');
  const k='collectionMovieDirectors.'+id,cached=this.get(k,null);
  if(cached&&this.now()-cached.saved<week)return cached.names;
  const local=this.get('directorPeople',{})[id]?.map(p=>p.name)??this.get('directorCache',{})[id];
  if(local?.length)return unique(local);
  if(this.pending.has(k))return this.pending.get(k);
  const task=(async()=>{
   try{
    const names=unique(creditedDirectors(await this.art.api('movie/'+id+'/credits')).map(p=>p.name));
    this.put(k,{names,saved:this.now()});return names;
   }catch(e){if(cached)return cached.names;throw e;}
  })().finally(()=>this.pending.delete(k));
  this.pending.set(k,task);return task;
 }
 match(films,files){return matchFilmLibrary(films,files,this.art.metadata,this.get('movieDirectorLinks',{}));}
 describeAll(records,files){
  const prior=this.get('collectionMemberRefs',{}),{refs,result}=resolveHandpicked(records,files,this.art.metadata,this.get('movieDirectorLinks',{}),prior);
  if(JSON.stringify(refs)!==JSON.stringify(prior))this.put('collectionMemberRefs',refs);
  return records.map(record=>{
   const updated=record.members.some(id=>result.has(id))?{...record,members:unique(record.members.map(id=>result.get(id)||id))}:record;
   return this.describe(updated,files);
  });
 }
 describe(record,files){
  const links=collectionLinks(record);if(!links.length)return record;
  const lists=links.map(s=>this.get(key(s),null)).filter(Boolean),owned=this.match(unionFilms(lists),files).owned;
  return {...record,manualMembers:record.members,members:unique([...record.members,...owned])};
 }
 async shelf(record,readItems,{showMissing=true,releasedOnly=true,scope='all',refresh=false,offset=0}={}){
  const links=collectionLinks(record);
  if(!links.length)throw new CollectionInputError('Open a collection with linked actors or studios first.');
  if(![showMissing,releasedOnly,refresh].every(v=>typeof v==='boolean')||!['all','features'].includes(scope)||!Number.isSafeInteger(offset)||offset<0)throw new CollectionInputError('Choose valid collection filters.');
  const lists=[],unavailableSources=[];let error;
  // Each source owns its cache. Keep studio pagination bounded even when many links are selected.
  for(const source of links){
   try{lists.push(await this.catalogue(source,refresh));}
   catch(e){error=e;unavailableSources.push(source.name);}
  }
  if(!lists.length)throw error;
  const credits={films:unionFilms(lists),saved:Math.min(...lists.map(c=>c.saved)),stale:lists.every(c=>c.stale)};
  const match=()=>this.match(credits.films,readItems());
  let filtered={movies:[],stale:credits.stale,checkedAt:credits.saved,unverified:0};
  if(showMissing){
   // All credits already carry release dates. Look up detailed classifications only for
   // the requested batch of feature candidates, reusing the directors' per-movie cache.
   filtered=await this.filmographies.selectMissing(credits,()=>match().missing,{scope,refresh,releasedOnly,offset,limit:scope==='features'?48:Infinity,dateOnly:true});
  }
  return {...filtered,owned:match().owned,stale:filtered.stale||lists.some(c=>c.stale)||!!unavailableSources.length,unavailableSources,truncated:lists.some(c=>c.truncated)};
 }
}
