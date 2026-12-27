import {creditMovies,creditSeries,matchFilmLibrary,matchSeriesLibrary} from './director-filmography.mjs';
import {matchedId} from './director-review.mjs';
import {cachedTitleLogo} from './title-logos.mjs';

function titles(response,media,id){
 if(!Array.isArray(response?.results))throw Error('Incomplete TMDB recommendations.');
 const rows=response.results.filter(r=>r&&r.id!==id&&!r.adult&&(!r.media_type||r.media_type===media));
 const credits=media==='tv'?creditSeries(rows):creditMovies(rows);
 return credits.map(title=>{
  const vote=rows.find(r=>r.id===title.tmdbId).vote_average;
  return Number.isFinite(vote)&&vote>0&&vote<=10?{...title,score:Math.round(vote*10)}:title;
 });
}

export function ownedFirst(list,byTmdbId){
 const owned=[],missing=[];
 for(const title of list){
  const groupId=byTmdbId.get(title.tmdbId);
  if(groupId)owned.push({...title,groupId});
  else missing.push(title);
 }
 return [...owned,...missing];
}

// Cache TMDB's order and metadata only. A scan or a cover correction can change
// which suggestions are playable without needing another request to TMDB.
export function recommendations(art,get,put,now=Date.now){
 const pending=new Map(),retry=new Map();
 async function read(media,id){
  const key=`recommendations.${media}.${id}`,cached=get(key);
  if(cached?.saved>now()-7*86400000)art.cacheHit?.();
  if(cached?.saved>now()-7*86400000||retry.get(key)>now()||!art.status().configured)return cached?.titles||[];
  if(!pending.has(key)){
   const request=art.api(`${media}/${id}/recommendations`,{language:'en-US'}).then(response=>{
    const list=titles(response,media,id);
    put(key,{saved:now(),titles:list});
    retry.delete(key);
    return list;
   }).catch(()=>{
    retry.set(key,now()+60000);
    return cached?.titles||[];
   }).finally(()=>pending.delete(key));
   pending.set(key,request);
  }
  return pending.get(key);
 }
 return async file=>{
  const tv=file.kind==='series',meta=art.metadata[file.groupId];
  const records=tv?null:get('movieDirectorLinks',{});
  const id=tv?(meta?.media==='tv'?meta.tmdbId:null):matchedId(meta,records[file.groupId]);
  if(!Number.isSafeInteger(id)||id<1)return [];
  const list=await read(tv?'tv':'movie',id);
  if(!list.length)return [];
  const {byTmdbId}=tv?matchSeriesLibrary(list,art.items(),art.metadata):matchFilmLibrary(list,art.items(),art.metadata,records);
  return ownedFirst(list,byTmdbId).map(title=>{
   const logo=cachedTitleLogo(get,tv?'tv':'movie',title.tmdbId,now());
   return logo===undefined?title:{...title,logo};
  });
 };
}
