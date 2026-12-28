import {creditMovies,creditSeries,isFeatureFilm,matchFilmLibrary,matchSeriesLibrary,fileTitleKeys,localDateKey} from './director-filmography.mjs';
import {CollectionSeasons,validSeasonIds} from './collection-seasons.mjs';
import {matchedId,creditedDirectors} from './director-review.mjs';
import {collectionLinks,collectionPicks,hasCollectionTMDB,sourceKey} from './public/collection-links.js';
import {collectionDiscoveryDefaults,validCollectionTV} from './public/browse-defaults.js';

const week=7*24*60*60*1000;
const types=new Set(['actor','studio']);
const goodId=id=>Number.isSafeInteger(id)&&id>0;
const key=(s,media='movie')=>(media==='tv'?'collectionTV.':'collectionFilmography.')+s.type+'.'+s.tmdbId;
const feeds=(sources,includeTV)=>sources.flatMap(source=>includeTV?[{source,media:'movie'},{source,media:'tv'}]:[{source,media:'movie'}]);
const talkGenre=10767;
const same=(a,b)=>a?.type===b?.type&&a?.tmdbId===b?.tmdbId;
const unique=values=>[...new Set(values)];
export class CollectionInputError extends Error {}
export function collectionSource(value){
 if(value===null)return null;
 if(!types.has(value?.type)||!goodId(value.tmdbId)||typeof value.name!=='string'||!value.name.trim()||value.name.trim().length>250)throw new CollectionInputError('Choose an actor or studio from the TMDB search results.');
 if(Object.hasOwn(value,'includeTV')&&typeof value.includeTV!=='boolean')throw new CollectionInputError('Choose whether to include TV shows for each link.');
 return {type:value.type,tmdbId:value.tmdbId,name:value.name.trim()};
}
// Read old clients' single-source edits without letting them drop extra links they cannot see.
export function sourcesForSave(arg,existing){
 const prior=collectionLinks(existing).map(collectionSource);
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
  const k=sourceKey(source);if(!links.has(k))links.set(k,source);
 }
 return [...links.values()];
}
// Match separately by media type. A movie and a show can share the same numeric TMDB ID.
// Another credit may have a poster or release date that the first one did not supply.
function unionCredits(lists,field){
 const films=new Map();
 for(const list of lists)for(const film of list[field]){
  const old=films.get(film.tmdbId);
  if(!old){films.set(film.tmdbId,{...film});continue;}
  if(old.voteCount==null&&film.voteCount!=null)old.voteCount=film.voteCount;
  if(film.genreIds?.length)old.genreIds=unique([...(old.genreIds||[]),...film.genreIds]);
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
 constructor(get,put,art,filmographies,now=Date.now){
  Object.assign(this,{get,put,art,filmographies,now});this.pending=new Map();this.catalogues=new Map();this.studioPages=new Map();
  this.tvTypes=new Map();this.typeRetry=new Map();this.typeWaiters=[];this.activeTypes=0;this.typeBackoff=0;
  this.seasons=new CollectionSeasons(get,put,now);
  this.tvRevision=0;this.ownedSync=null;this.ownedRetry=new Map();this.localCredits=new Map();
 }
 async search(type,query,page=1){
  if(!types.has(type)||typeof query!=='string'||!query.trim()||query.length>200||!goodId(page)||page>500)throw new CollectionInputError('Enter an actor or studio name to search.');
  const result=await this.art.api(type==='actor'?'search/person':'search/company',{query:query.trim(),page,language:'en-US'});
  if(!Array.isArray(result?.results))throw Error('TMDB returned an incomplete search. Please try again.');
  return {results:result.results.filter(r=>goodId(r?.id)&&typeof r.name==='string'&&r.name.trim()).map(r=>({
   type,tmdbId:r.id,name:r.name.trim(),detail:type==='actor'?[r.known_for_department,...(r.known_for||[]).slice(0,3).map(f=>f.title||f.name)].filter(Boolean).join(' · '):r.origin_country||''
  })),nextPage:page<Math.min(result.total_pages,500)?page+1:null};
 }
 searchMovies(query,page,year){return this.searchTitles('movie',query,page,year);}
 searchShows(query,page,year){return this.searchTitles('tv',query,page,year);}
 async searchTitles(media,query,page=1,year){
  const tv=media==='tv',label=tv?'TV show':'movie',normalize=tv?creditSeries:creditMovies;
  if(typeof query!=='string'||!query.trim()||query.trim().length>200||!goodId(page)||page>500||year!==undefined&&(!Number.isInteger(year)||year<1870||year>9999))throw new CollectionInputError('Enter a '+label+' title or a TMDB '+label+' link.');
  const term=query.trim(),direct=term.match(/^(?:tmdb:|https:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/)(\d+)(?:-[^/?#]*)?\/?(?:[?#].*)?$/i);
  if(direct){
   const id=Number(direct[2]);
   if(!goodId(id)||direct[1]&&direct[1].toLowerCase()!==media)throw new CollectionInputError('Choose a valid TMDB '+label+' link.');
   const result=await this.art.api(media+'/'+id,{language:'en-US'});
   if(result?.id!==id)throw Error('TMDB could not confirm this '+label+'.');
   return {results:normalize([result]),nextPage:null};
  }
  const result=await this.art.api('search/'+media,{query:term,language:'en-US',page,[tv?'first_air_date_year':'year']:year,include_adult:'false'});
  if(!Array.isArray(result?.results))throw Error('TMDB returned an incomplete search. Please retry.');
  return {results:normalize(result.results),nextPage:page<Math.min(result.total_pages,500)?page+1:null};
 }
 async picksForSave(ids,existing,media='movie'){
  const tv=media==='tv',field=tv?'tmdbShows':'tmdbMovies',prior=existing?.[field]||[];
  if(ids===undefined)return prior;
  if(!Array.isArray(ids)||ids.some(id=>!goodId(id)))throw new CollectionInputError('Choose '+(tv?'TV shows':'movies')+' from the TMDB search results.');
  const saved=new Map(this.get('customCollections',[]).flatMap(c=>c[field]||[]).map(f=>[f.tmdbId,f])),picks=[];
  for(const f of prior)saved.set(f.tmdbId,f);
  for(const id of unique(ids)){
   if(saved.has(id)){picks.push(saved.get(id));continue;}
   // Persist verified titles with the collection, separate from disposable credit caches.
   const m=await this.art.api(media+'/'+id,{language:'en-US',...(!tv?{append_to_response:'keywords,release_dates'}:{})});
   const [title]=(tv?creditSeries:creditMovies)([m]);
   if(title?.tmdbId!==id||!Object.hasOwn(m,tv?'first_air_date':'runtime')||!Array.isArray(m.genres))throw Error('TMDB could not confirm this '+(tv?'TV show':'movie')+'. No changes were saved.');
   if(tv)this.seasons.remember(id,m);
   picks.push({...title,...(!tv?{feature:isFeatureFilm(m)}:{}),saved:this.now()});
  }
  return picks;
 }
 async catalogue(source,refresh=false,media='movie',signal,highlights=false){
  signal?.throwIfAborted();
  const tv=media==='tv',k=key(source,media),shared=this.catalogues.get(k);
  if(shared){shared.clients.add(signal);const result=await shared.task;signal?.throwIfAborted();return result;}
  const cached=this.get(k,null);
  // Upgrade a pre-Highlights catalogue in one source lookup, never one request per missing title.
  if(!refresh&&cached&&this.now()-cached.saved<week&&(!highlights||cached.withVotes)){this.art.cacheHit?.();return {...cached,stale:false};}
  const flight={clients:new Set([signal])};let pages;
  // A departing browser may share this studio's page requests with another open shelf.
  const checkWanted=()=>{
   if([...flight.clients].some(client=>!client?.aborted))return;
   if(this.catalogues.get(k)===flight)this.catalogues.delete(k);
   throw new DOMException('The collection was closed.','AbortError');
  };
  flight.task=(async()=>{
   try{
    let rows=[],truncated=false;
    if(source.type==='actor'){
     const result=await this.art.api('person/'+source.tmdbId+(tv?'/tv_credits':'/movie_credits'),{language:'en-US'});
     if(!Array.isArray(result?.cast))throw Error('TMDB returned incomplete acting credits. Please retry.');
     rows=result.cast;
    }else{
     // Resume an interrupted studio search without publishing a partial catalogue.
     // Only a few unfinished searches are held in memory. Complete lists use the normal disk cache.
     const saved=this.studioPages.get(k);this.studioPages.delete(k);
     pages=saved&&saved.until>this.now()?saved.pages:new Map();
     const page=async n=>{
      if(pages.has(n))return pages.get(n);
      const r=await this.art.api('discover/'+media,{with_companies:String(source.tmdbId),...(tv?{sort_by:'first_air_date.asc',include_null_first_air_dates:'true'}:{sort_by:'primary_release_date.asc'}),language:'en-US',page:n});
      if(r?.page!==n||!Number.isSafeInteger(r.total_pages)||r.total_pages<0||!Array.isArray(r.results))throw Error('TMDB returned an incomplete studio catalogue. Please retry.');
      pages.set(n,r);return r;
     };
     const first=await page(1);rows=first.results;truncated=first.total_pages>500;
     // A bounded group at a time, in page order. A failed page never replaces the last complete cache.
     for(let n=2,last=Math.min(first.total_pages,500);n<=last;n+=3){
      checkWanted();
      const group=await Promise.allSettled(Array.from({length:Math.min(3,last-n+1)},(_,i)=>page(n+i)));
      const failure=group.find(p=>p.status==='rejected'&&p.reason?.retryAt)||group.find(p=>p.status==='rejected');
      if(failure)throw failure.reason;
      for(const {value} of group)rows=rows.concat(value.results);
     }
    }
    const result={...(tv?{shows:creditSeries(rows)}:{films:creditMovies(rows)}),saved:this.now(),truncated,withVotes:true};this.put(k,result);if(tv)this.tvRevision++;return {...result,stale:false};
   }catch(e){
    if(e.name==='AbortError'||e.retryAt){
     if(pages?.size){this.studioPages.set(k,{pages,until:Math.max(this.now(),e.retryAt||0)+15*60000});if(this.studioPages.size>4)this.studioPages.delete(this.studioPages.keys().next().value);}
     throw e;
    }
    if(cached)return {...cached,stale:true};throw e;
   }
  })().finally(()=>{if(this.catalogues.get(k)===flight)this.catalogues.delete(k);});
  this.catalogues.set(k,flight);const result=await flight.task;signal?.throwIfAborted();return result;
 }
 // Series type is only available on TMDB's series details endpoint. Share lookups across
 // collections, even when two profiles open different shelves at the same time.
 typeInfo(id){
  if(!this.tvTypes.has(id))this.tvTypes.set(id,this.get('collectionTVType.'+id,null));
  return this.tvTypes.get(id);
 }
 isTalk(show,info){return show.genreIds?.includes(talkGenre)||info?.talk===true;}
 showAllowed(show,scope){
  if(scope==='all')return true;
  const info=this.typeInfo(show.tmdbId);
  if(this.isTalk(show,info))return false;
  return scope==='noTalk'||['Scripted','Miniseries'].includes(info?.type);
 }
 async fetchType(id){
  const k='collectionTVType.'+id;if(this.pending.has(k))return this.pending.get(k);
  const task=(async()=>{
   if(this.activeTypes>=3)await new Promise(done=>this.typeWaiters.push(done));else this.activeTypes++;
   try{
    const r=await this.art.api('tv/'+id,{language:'en-US'});
    if(r?.id!==id)throw Error('Incomplete series details.');
    this.seasons.remember(id,r);
    const type=typeof r.type==='string'?r.type.trim():'';
    const info={type,talk:type==='Talk Show'||r.genres?.some(g=>g.id===talkGenre)===true,saved:this.now()};
    this.put(k,info);this.tvTypes.set(id,info);this.typeRetry.delete(id);return true;
   }catch(e){if(e.retryAt)throw e;this.typeRetry.set(id,this.now()+60000);return false;}
   finally{const next=this.typeWaiters.shift();if(next)next();else this.activeTypes--;}
  })().finally(()=>this.pending.delete(k));
  this.pending.set(k,task);return task;
 }
 async warmTypes(shows,scope,refresh=false,signal){
  signal?.throwIfAborted();
  if(scope==='all'||!shows.length||(!refresh&&this.typeBackoff>this.now()))return;
  const needed=shows.filter(s=>{
   if(s.genreIds?.includes(talkGenre))return false;
   const info=this.typeInfo(s.tmdbId);
   return (!info||this.now()-info.saved>=week||refresh&&!info.type&&!info.talk)&&(refresh||!(this.typeRetry.get(s.tmdbId)>this.now()));
  });
  for(let i=0;i<needed.length;i+=3){
   signal?.throwIfAborted();
   const ok=await Promise.all(needed.slice(i,i+3).map(s=>this.fetchType(s.tmdbId)));
   if(ok.every(v=>!v)){this.typeBackoff=this.now()+60000;break;}
  }
 }
 // One combined cast and production-company lookup per owned series, independent of how
 // many episodes, profiles or linked collections use it. Missing-title discovery is separate.
 localShows(files){
  const result=new Map();
  for(const f of files)if(f.kind==='series'&&!result.has(f.groupId)){
   const a=this.art.metadata[f.groupId];if(a?.media!=='movie'&&goodId(a?.tmdbId))result.set(f.groupId,a.tmdbId);
  }
  return result;
 }
 localInfo(id){
  if(!this.localCredits.has(id))this.localCredits.set(id,this.get('collectionOwnedTV.'+id,null));
  return this.localCredits.get(id);
 }
 async fetchLocal(id){
  const k='collectionOwnedTV.'+id;if(this.pending.has(k))return this.pending.get(k);
  const task=(async()=>{
   try{
    const r=await this.art.api('tv/'+id,{append_to_response:'aggregate_credits',language:'en-US'});
    if(r?.id!==id||!Array.isArray(r.production_companies)||!Array.isArray(r.aggregate_credits?.cast))throw Error('Incomplete TV credits.');
    this.seasons.remember(id,r);
    const ids=rows=>unique(rows.map(row=>row?.id).filter(goodId));
    const info={actors:ids(r.aggregate_credits.cast),studios:ids(r.production_companies),saved:this.now()};
    this.put(k,info);this.localCredits.set(id,info);this.ownedRetry.delete(id);this.tvRevision++;return true;
   }catch{this.ownedRetry.set(id,this.now()+60000);return false;}
  })().finally(()=>this.pending.delete(k));
  this.pending.set(k,task);return task;
 }
 async warmOwned(files,signal){
  signal?.throwIfAborted();
  const ids=unique(this.localShows(files).values()).filter(id=>{
   const c=this.localInfo(id);return (!c||this.now()-c.saved>=week)&&!(this.ownedRetry.get(id)>this.now());
  });
  if(!ids.length||this.art.status?.().configured===false)return true;
  let ok=true;
  for(let i=0;i<ids.length;i+=2){
   signal?.throwIfAborted();
   const result=await Promise.all(ids.slice(i,i+2).map(id=>this.fetchLocal(id)));
   if(result.includes(false))ok=false;
   if(result.every(v=>!v))break;
  }
  return ok;
 }
 localMatches(links,files){
  const actors=new Set(links.filter(s=>s.type==='actor').map(s=>s.tmdbId)),studios=new Set(links.filter(s=>s.type==='studio').map(s=>s.tmdbId)),matches=[];
  for(const [group,id] of this.localShows(files)){
   const info=this.localInfo(id);
   if(info&&(info.actors.some(id=>actors.has(id))||info.studios.some(id=>studios.has(id))))matches.push(group);
  }
  return matches;
 }
 seasonIds(record,files){
  const local=this.localShows(files);
  if(!record)return new Set(local.values()); // The TV Shows view only knows shows on disk.
  const links=collectionLinks(record),known=new Set(links.flatMap(s=>(this.get(key(s,'tv'),null)?.shows||[]).map(s=>s.tmdbId)));
  for(const show of record.tmdbShows||[])known.add(show.tmdbId);
  const owned=new Set([...record.members,...this.localMatches(links,files)]);
  for(const [group,tmdbId] of local)if(owned.has(group))known.add(tmdbId);
  return known;
 }
 async seasonDates(record,files,ids,signal){
  if(!validSeasonIds(ids))throw new CollectionInputError('Choose up to eight TV shows.');
  const known=this.seasonIds(record,files);
  const allowed=unique(ids).filter(id=>known.has(id));
  return this.seasons.batch(allowed,async id=>{
   // An owned-credit request may already be downloading these very seasons.
   const ownedRequest=this.pending.get('collectionOwnedTV.'+id);
   if(ownedRequest){await ownedRequest;const c=this.get(this.seasons.key(id),null);if(c&&this.now()-c.saved<week)return;}
   await this.fetchType(id);
  },signal);
 }
 async prepare(sources,existing,files=[]){
  // Fetch missing TV credits only when a collection is browsed with that filter on.
  const prior=new Set(collectionLinks(existing).map(sourceKey));
  for(const source of sources)if(!prior.has(sourceKey(source))||!this.get(key(source),null))await this.catalogue(source);
  if(sources.length)await this.warmOwned(files);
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
  if(!this.ownedSync&&records.some(c=>collectionLinks(c).length))this.ownedSync=this.warmOwned(files).catch(()=>false).finally(()=>{this.ownedSync=null;});
  const prior=this.get('collectionMemberRefs',{}),{refs,result}=resolveHandpicked(records,files,this.art.metadata,this.get('movieDirectorLinks',{}),prior);
  if(JSON.stringify(refs)!==JSON.stringify(prior))this.put('collectionMemberRefs',refs);
  return records.map(record=>{
   const updated=record.members.some(id=>result.has(id))?{...record,members:unique(record.members.map(id=>result.get(id)||id))}:record;
   return this.describe(updated,files);
  });
 }
 describe(record,files){
  if(!hasCollectionTMDB(record))return record;
  const links=collectionLinks(record),picks=record.tmdbMovies||[],showPicks=record.tmdbShows||[];
  const movieLists=[...links.map(s=>this.get(key(s),null)).filter(Boolean),{films:picks}];
  const owned=this.match(unionCredits(movieLists,'films'),files).owned;
  const shows=unionCredits([{shows:showPicks},...links.map(s=>this.get(key(s,'tv'),null)).filter(Boolean)],'shows');
  owned.push(...matchSeriesLibrary(shows,files,this.art.metadata).owned,...this.localMatches(links,files));
  return {...record,manualMembers:record.members,members:unique([...record.members,...owned])};
 }
 async shelf(record,readItems,{showMissing=true,releasedOnly=true,scope='all',refresh=false,highlights=false,offset=0,batchSize=48,tvFilter=collectionDiscoveryDefaults().tv,excluded}={},signal){
  signal?.throwIfAborted();
  if(!hasCollectionTMDB(record))throw new CollectionInputError('Open a collection with linked sources or TMDB titles first.');
  const links=collectionLinks(record),picks=record.tmdbMovies||[],showPicks=record.tmdbShows||[];
  if(![showMissing,releasedOnly,refresh,highlights].every(v=>typeof v==='boolean')||!['all','features'].includes(scope)||!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(batchSize)||batchSize<1||batchSize>48)throw new CollectionInputError('Choose valid collection filters.');
  if(!validCollectionTV(tvFilter))throw new CollectionInputError('Choose a valid filter for missing TV shows.');
  const includeTV=links.length>0&&tvFilter.enabled,needTV=includeTV&&showMissing,movies=[],tv=[],unavailableSources=[];let error;
  // Each source's movie and TV credits expire independently and are reused across collections.
  for(const {source,media} of feeds(links,needTV)){
   signal?.throwIfAborted();
   try{
    // Continuations use the source lists from the first batch, including when TMDB is offline.
    const saved=offset?this.get(key(source,media),null):null;
    if(offset&&!saved)throw Error('Source credits unavailable.');
    (media==='tv'?tv:movies).push(saved?{...saved,stale:this.now()-saved.saved>=week}:await this.catalogue(source,refresh,media,signal,highlights));
   }catch(e){if(e.name==='AbortError'||e.retryAt)throw e;error=e;unavailableSources.push(source.name+(needTV?(media==='tv'?' (TV)':' (movies)'):''));}
  }
  const lists=[...movies,...tv];if(!lists.length&&!picks.length&&!showPicks.length)throw error;
  const checkedAt=lists.length?Math.min(...lists.map(c=>c.saved)):Math.max(...collectionPicks(record).map(f=>f.saved));
  const pickedTypes=new Map(picks.map(f=>[f.tmdbId,{feature:f.feature,saved:f.saved}]));
  const credits={films:unionCredits([...movies,{films:picks}],'films'),saved:checkedAt,stale:movies.length>0&&movies.every(c=>c.stale)};
  const matchMovies=()=>this.match(credits.films,readItems());
  let filtered={movies:[],stale:credits.stale,checkedAt,unverified:0};
  if(showMissing&&(movies.length||picks.length)&&(offset===0||scope==='features')){
   try{filtered=await this.filmographies.selectMissing(credits,()=>matchMovies().missing,{scope,refresh,releasedOnly,offset,limit:scope==='features'?batchSize:Infinity,dateOnly:true,excluded:excluded?.movie,pickedTypes,signal});}
   catch(e){if(e.name==='AbortError'||e.retryAt||!tv.length&&!showPicks.length)throw e;unavailableSources.push('movie details');}
  }
  const localOK=!links.length||await this.warmOwned(readItems(),signal);
  // Handpicked shows follow the main missing-title switch. The optional TV feed
  // and its type checks apply only to additional actor/studio suggestions.
  const pickedShows=new Set(showPicks.map(s=>s.tmdbId));
  const feedsForMatch=needTV?tv:links.map(s=>this.get(key(s,'tv'),null)).filter(Boolean);
  const allShows=unionCredits([{shows:showPicks},...feedsForMatch],'shows');
  const today=localDateKey(this.now()),needsTypes=needTV&&tvFilter.scope!=='all';
  const matchSeries=()=>matchSeriesLibrary(allShows,readItems(),this.art.metadata);
  const missingShows=showMissing&&(needTV||pickedShows.size)?matchSeries().missing.filter(s=>
   (needTV||pickedShows.has(s.tmdbId))&&(!releasedOnly||(s.releaseDate&&s.releaseDate<=today))):[];
  const tvPage=needsTypes?missingShows.slice(offset,offset+batchSize):offset===0?missingShows:[];
  const page=excluded?.tv?.size?tvPage.filter(s=>!excluded.tv.has(s.tmdbId)):tvPage;
  const suggestions=needsTypes?page.filter(s=>!pickedShows.has(s.tmdbId)):[];
  if(suggestions.length)await this.warmTypes(suggestions,tvFilter.scope,refresh,signal);
  signal?.throwIfAborted();
  const series=matchSeries(),stillMissing=new Set(series.missing.map(s=>s.tmdbId));
  const shows=page.filter(s=>stillMissing.has(s.tmdbId)&&(pickedShows.has(s.tmdbId)||this.showAllowed(s,tvFilter.scope)));
  const check=suggestions.filter(s=>!this.isTalk(s,this.typeInfo(s.tmdbId)));
  const unknown=check.filter(s=>!this.typeInfo(s.tmdbId)?.type).length;
  const nextTV=needsTypes&&offset+batchSize<missingShows.length?offset+batchSize:null;
  const progress={checked:(filtered.progress?.checked||0)+(needsTypes?Math.min(offset+tvPage.length,missingShows.length):0),total:(filtered.progress?.total||0)+(needsTypes?missingShows.length:0)};
  const staleTypes=check.some(s=>{const t=this.typeInfo(s.tmdbId);return t&&this.now()-t.saved>=week;});
  const films=matchMovies();
  return {...filtered,progress,...(includeTV||pickedShows.size?{shows,...(needsTypes?{nextOffset:filtered.nextOffset??nextTV}:{})}:{}),
   owned:unique([...films.owned,...series.owned,...this.localMatches(links,readItems())]),
   ...(!offset&&lists.every(c=>c.withVotes)?{ownedVotes:{...films.ownedVotes,...series.ownedVotes}}:{}),
   unverified:(filtered.unverified||0)+unknown,stale:filtered.stale||!localOK||staleTypes||lists.some(c=>c.stale)||!!unavailableSources.length,unavailableSources,truncated:lists.some(c=>c.truncated)};
 }
}
