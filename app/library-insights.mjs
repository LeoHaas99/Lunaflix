import {watchlistImport} from './watchlist-import.mjs';
import {missingEpisodes} from './public/continue.js';
import {localAirDate,missingAiredSeasons} from './public/collection-seasons.js';
import {statistics} from './viewing.mjs';
import {diaryImport,diaryKey,resolveDiary} from './letterboxd-diary.mjs';
import {creditMovies,creditSeries,matchFilmLibrary,matchSeriesLibrary} from './director-filmography.mjs';
import {languageCode} from './public/audio.js';

const day=86400000;
export function episodeCatalogue(files,art,get){
 const guides=new Map();
 return files.map(f=>{
  if(f.kind!=='series')return f;
  const key='episodes.'+art[f.groupId]?.tmdbId+'.'+f.season;
  if(!guides.has(key))guides.set(key,get(key)?.entries||{});
  return guides.get(key)[(f.episodeEnd||f.episode)+1]?{...f,moreEpisodes:true}:f;
 });
}

export function watchEntry(group,meta){
 const tv=group.kind==='series',media=tv?'tv':'movie';
 const tmdbId=meta?.tmdbId;
 return {key:tmdbId?media+':'+tmdbId:'local:'+group.id,tmdbId,media,groupId:group.id,
  title:group.title,releaseDate:meta?.releaseDate,poster:meta?.poster,overview:meta?.overview};
}

export function health(groups,metadata,get,p,language={},today=localAirDate()){
 const storage=new Map(),issues=[],sizes=new Map(),matches=new Map();
 let bytes=0,files=0,checked=0;
 const add=(type,g,detail)=>issues.push({type,id:g.id,title:g.title,detail});
 for(const g of groups){
  const meta=metadata[g.id],id=meta?.tmdbId;
  if(!id)add('Match',g,'No verified TMDB match');
  else{
   const key=g.kind+':'+id;
   if(matches.has(key))add('Match',g,'Same TMDB match as '+matches.get(key));
   matches.set(key,g.title);
   if(g.year&&meta.releaseDate&&Math.abs(+g.year-Number(meta.releaseDate.slice(0,4)))>1)add('Match',g,'Release year differs from the filename');
  }
  if(!meta?.poster||!meta?.backdrop)add('Artwork',g,!meta?.poster?'Missing poster':'Missing backdrop');
  if(g.kind==='movie'&&g.files.length>1)add('Editions',g,g.files.length+' versions · compare before changing anything');
  const seasons=new Map();
  for(const f of g.files){
   bytes+=f.size;files++;
   if(f.kind==='series'){
    if(f.season==null||f.episode==null)add('Numbering',g,f.relative);
    else{
     if(!seasons.has(f.season))seasons.set(f.season,[]);
     const batch=seasons.get(f.season);
     if(batch.some(x=>x.episode<=(f.episodeEnd||f.episode)&&(x.episodeEnd||x.episode)>=f.episode))add('Duplicates',g,'Repeated episode · '+f.relative);
     batch.push(f);
    }
   }
   if(f.size&&sizes.has(f.size))add('Duplicates',g,'Same byte count as '+sizes.get(f.size)+' · '+f.relative);
   if(f.size)sizes.set(f.size,f.relative);
   const record=get('technical.'+f.id);
   const info=record?.size===f.size&&record?.mtime===f.mtimeMs?record:null;
   const label=info?.format||f.formatLabel||'';
   const res=label.match(/\b(8K|4K|\d{3,4}p)\b/i)?.[0]||'Unknown';
   const range=label.match(/Dolby Vision|HDR10\+?|HDR|HLG/)?.[0]||(info?'SDR':'Unverified');
   const ext=f.relative?.split('.').at(-1)?.toUpperCase()||'';
   const key=[res,range,ext].join(' · ');
   storage.set(key,(storage.get(key)||0)+f.size);
   if(!info)continue;
   checked++;
   for(const kind of ['audio','subtitles']){
    const code=languageCode(language[kind]||p.states[g.id]?.[kind==='audio'?'audioLanguage':'subtitleLanguage']);
    if(code&&!info[kind].includes(code))add('Languages',g,'No tagged '+code.toUpperCase()+' '+kind+' · '+f.relative);
   }
  }
  if(g.kind==='series'){
   const dates=get('collectionSeasons.'+id)?.seasons;
   for(const {number} of missingAiredSeasons(dates,new Set(seasons.keys()),today))add('Episodes',g,'Missing season '+number);
   for(const [n,files] of seasons){
    const missing=missingEpisodes(files,get('episodes.'+id+'.'+n)?.entries,today);
    if(missing.length)add('Episodes',g,'Season '+n+' · Check E'+missing.join(', E'));
   }
  }
 }
 return {bytes,files,checked,storage:[...storage].sort((a,b)=>b[1]-a[1]),issues};
}

// Reuse the director lists a viewer has already opened. Never query every
// director just to build a year in review.
export function completedFilmographies(p,groups,metadata,get,today=localAirDate()){
 const people=get('directorPeople',{}),directors=new Map(),seen=new Set();
 for(const g of groups){
  if(g.kind!=='movie'||!(p.states[g.id]?.watched??g.files.every(f=>p.states[f.id]?.watched)))continue;
  const id=metadata[g.id]?.tmdbId;
  if(!id)continue;
  seen.add(id);
  for(const person of people[id]||[])if(person.id)directors.set(person.id,person.name);
 }
 const complete=[];
 for(const [id,name] of directors){
  const films=get('directorFilmography.'+id)?.films;
  if(!films?.length)continue;
  const released=films.filter(f=>!f.releaseDate||f.releaseDate<=today);
  if(released.length>=2&&released.every(f=>seen.has(f.tmdbId)))complete.push([name,released.length]);
 }
 return complete.sort((a,b)=>b[1]-a[1]);
}

export function insights({art,provider,info,get,put,profiles,groups,items,guide,collections,homeMovies=()=>[]}){
 const importList=watchlistImport({profiles,groups,homeMovies,art,provider});
 const present=()=>new Map(groups().map(g=>[g.id,g]));
 async function updateList(p,arg){
  const replacing=arg.replaceKey;
  if(replacing&&(arg.profile!==p.id||arg.remove||!p.watchlist?.some(w=>w.key===replacing&&w.uri&&!w.tmdbId&&!w.groupId)))throw Error('This entry has changed. Reopen the watchlist.');
  const local=present().get(arg.id);
  const media=arg.media==='tv'?'tv':'movie';
  let entry;
  if(local)entry=watchEntry(local,art.metadata[local.id]);
  else if(arg.remove)entry=p.watchlist?.find(v=>v.key===arg.key);
  else if(Number.isSafeInteger(arg.tmdbId)&&arg.tmdbId>0){
   const id=arg.tmdbId;
   const matched=groups().find(g=>art.metadata[g.id]?.tmdbId===id&&art.metadata[g.id]?.media===media);
   if(matched)entry=watchEntry(matched,art.metadata[matched.id]);
   else{
    const pick=await provider.cached('tmdb','watch.'+media+'.'+id,30*day,async()=>{
     const r=await art.api(media+'/'+id,{language:'en-US'});
     if(r.id!==id||r.adult)throw Error();
     return (media==='tv'?creditSeries:creditMovies)([r])[0];
    });
    if(pick)entry={...pick,media,key:media+':'+id,missingWhenSaved:true};
   }
  }
  if(!entry)throw Error('Unable to verify this watchlist title.');
  const before=p.watchlist;
  const same=w=>w.key===entry.key||entry.groupId&&entry.groupId===w.groupId;
  let list;
  if(replacing){
   if(!before.some(w=>w.key===replacing))throw Error('The selected title has already changed.');
   const exists=before.some(same);
   list=before.flatMap(w=>w.key!==replacing?[w]:exists?[]:[{...w,...entry,title:w.title}]);
  }else{
   list=(before||[]).filter(w=>!same(w));
   if(!arg.remove)list.unshift({...entry,saved:Date.now()});
  }
  p.watchlist=list;
  try{profiles.save();}catch(e){p.watchlist=before;throw e;}
  return list;
 }
 return async (route,arg,p)=>{
  if(route==='watch-import'||route==='watch-match')return importList(route,arg,p);
  if(route==='watchlist')return updateList(p,arg);
  if(route==='search'){
   const query=String(arg.query||'').trim().slice(0,150);
   if(!query)return [];
   const media=arg.media==='tv'?'tv':'movie';
   const result=await art.api('search/'+media,{query,language:'en-US',include_adult:'false'});
   return (media==='movie'?creditMovies:creditSeries)(result.results||[]).map(t=>({...t,media}));
  }
  if(route==='diary')return diaryImport({get,put,groups,metadata:art.metadata,homeMovies},p,arg);
  if(route==='statistics'){
   const metadata=art.metadata,library=groups();
   const entries=get(diaryKey(p.id))?.entries||[];
   const diary=resolveDiary(entries,library,metadata,homeMovies,p);
   const result=statistics(p,library,metadata,g=>info.cached(metadata[g.id]),Number(arg.year),Number(arg.month),diary);
   result.filmographies=completedFilmographies(p,library,metadata,get);
   return result;
  }
  if(route==='health')return health(groups(),art.metadata,get,p,arg);
  if(route==='probe'){
   const ids=new Set(Array.isArray(arg.ids)?arg.ids.slice(0,4):[]);
   for(const f of items().filter(i=>ids.has(i.id)))await info.technical(f);
   return {ok:true};
  }
  if(route==='season'){
   const f=items().find(i=>i.id===arg.id&&i.kind==='series');
   if(!f)throw Error('Show is unavailable.');
   const id=art.metadata[f.groupId]?.tmdbId;
   if(id){
    await collections.seasonDates(null,items(),[id]);
    await guide(f);
   }
   return {ok:true};
  }
  if(route==='actor'){
   const credits=await info.actor(arg.id);
   if(!credits)return {titles:null};
   // Resolve the current viewer's collection on each visit, outside the
   // shared TMDB cache. New files can match without refreshing credits.
   const files=items(),metadata=art.metadata;
   const films=matchFilmLibrary(credits.filter(t=>t.media!=='tv'),files,metadata);
   const series=matchSeriesLibrary(credits.filter(t=>t.media==='tv'),files,metadata);
   return {titles:credits.map(t=>({...t,groupId:(t.media==='tv'?series:films).byTmdbId.get(t.tmdbId)}))};
  }
  if(route==='watch-items')return {list:p.watchlist||[]};
  const file=items().find(f=>f.id===arg.id);
  if(!file)throw Error('This file is unavailable.');
  if(route==='file')return info.technical(file);
  const meta=art.metadata[file.groupId]||{};
  if(route==='info')return {facts:await info.facts(meta.media,meta.tmdbId)};
  throw Error('Unknown library tool.');
 };
}
