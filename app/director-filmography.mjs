import {matchedId} from './director-review.mjs';
import {queryTitle,titleVotes} from './tmdb.mjs';
import {validReleaseDate} from './public/release-dates.js';

const week=7*24*60*60*1000;
const image=(path,size)=>typeof path==='string'&&/^\/[a-z0-9_-]+\.(jpg|png|webp)$/i.test(path)?'https://image.tmdb.org/t/p/'+size+path:null;
const cleanTitle=value=>typeof value==='string'?value.trim():'';
const titleKey=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// TMDB can credit every segment director on a feature-length compilation of shorts.
// Leave dramatic anthology features and titles such as "A Short Film About Love" eligible.
function shortCollection(f){
 const titles=[f.title,f.originalTitle].filter(Boolean);
 return titles.some(t=>/\bshort[\s-]+films\b(?:\s*(?:$|[:(–—-]))|\bshort(?:[\s-]+film)?s?\s+(?:collection|compilation|anthology)\b/i.test(t))||
  /^(?:(?:this|an?|the)\s+)?(?:collection|compilation|selection|anthology|programme?)\s+(?:of|featuring)\s+[^.!?]{0,70}\b(?:short[\s-]+films|shorts)\b/i.test(f.overview||'');
}
export function isFeatureFilm(m){
 const keywords=(m.keywords?.keywords||[]).map(k=>String(k.name).toLowerCase());
 const releases=(m.release_dates?.results||[]).flatMap(r=>r.release_dates||[]).map(r=>r.type);
 const tv=m.genres.some(g=>g.id===10770)||(releases.includes(6)&&!releases.some(t=>t>=2&&t<=5));
 const other=keywords.some(k=>['short film','compilation of shorts','short film compilation','tv special','television special','made for television'].includes(k));
 return m.runtime>40&&!m.video&&!tv&&!other&&!shortCollection({title:m.title,originalTitle:m.original_title,overview:m.overview});
}
function directingCredits(response){
 if(!Array.isArray(response?.crew))throw Error('TMDB returned incomplete movie credits. Please retry.');
 return creditMovies(response.crew.filter(c=>c?.job==='Director'));
}
export const creditMovies=rows=>creditTitles(rows,false);
export const creditSeries=rows=>creditTitles(rows,true);
function creditTitles(rows,tv){
 const films=new Map();
 for(const c of rows){
  if(!c)continue;
  const originalTitle=cleanTitle(tv?c.original_name:c.original_title),title=cleanTitle(tv?c.name:c.title)||originalTitle;
  if(!Number.isSafeInteger(c.id)||c.id<1||!title)continue;
  const prior=films.get(c.id);
  if(prior){if(prior.voteCount==null)Object.assign(prior,titleVotes(c));continue;}
  films.set(c.id,{tmdbId:c.id,...titleVotes(c),...(tv?{media:'tv',...(Array.isArray(c.genre_ids)?{genreIds:c.genre_ids.filter(Number.isSafeInteger)}:{})}:{}),title,originalTitle,releaseDate:validReleaseDate(tv?c.first_air_date:c.release_date),overview:cleanTitle(c.overview),poster:image(c.poster_path,'w342'),backdrop:image(c.backdrop_path,'w780')});
 }
 return [...films.values()];
}
export const fileTitleKeys=f=>[...new Set([f.title,queryTitle(f),...f.title.split(/\s+[–—]\s+/)].filter(Boolean).map(titleKey))];
// A TMDB match wins over a filename. Use a title/year alias only when it identifies one credit.
export function matchFilmLibrary(credits,files,artwork={},records={}){
 return matchLibraryCredits(credits,files,artwork,records,'movie');
}
export function matchSeriesLibrary(credits,files,artwork={}){
 return matchLibraryCredits(credits,files,artwork,{},'series');
}
function matchLibraryCredits(credits,files,artwork,records,kind){
 const votes=new Map(credits.map(f=>[f.tmdbId,f.voteCount])),ownedVotes={},aliases=new Map(),byTmdbId=new Map(),groups=new Set(),seen=new Set();
 for(const film of credits){
  if(!film.releaseDate)continue;
  for(const t of [film.title,film.originalTitle].filter(Boolean)){
   const key=film.releaseDate.slice(0,4)+'|'+titleKey(t);
   if(!aliases.has(key))aliases.set(key,film.tmdbId);
   else if(aliases.get(key)!==film.tmdbId)aliases.set(key,null);
  }
 }
 for(const f of files){
  if(f.kind!==kind||seen.has(f.groupId))continue;
  seen.add(f.groupId);
  const art=artwork[f.groupId],tv=kind==='series';
  if(tv&&art?.media&&art.media!=='tv')continue;
  const folderYear=tv?f.relative?.split(/[\\/]/)[0]?.match(/\((\d{4})\)/)?.[1]:null;
  const year=tv?(validReleaseDate(art?.releaseDate)?.slice(0,4)||folderYear||f.year):f.year;
  const match=tv?(Number.isSafeInteger(art?.tmdbId)&&art.tmdbId>0?art.tmdbId:null):matchedId(art,records[f.groupId]);
  let id=match;
  if(!id&&/^\d{4}$/.test(year)&&f.title){
   const matches=new Set(fileTitleKeys(f).map(k=>aliases.get(year+'|'+k)).filter(Boolean));
   if(matches.size===1)id=[...matches][0];
  }
  if(votes.has(id)){
   groups.add(f.groupId);
   if(votes.get(id)!=null)ownedVotes[f.groupId]=votes.get(id);
   // A single recommendation opens the matched group in preference to a filename alias.
   if(match||!byTmdbId.has(id))byTmdbId.set(id,f.groupId);
  }
 }
 return {owned:[...groups],missing:credits.filter(f=>!byTmdbId.has(f.tmdbId)),byTmdbId,ownedVotes};
}
export function missingFilms(credits,files,artwork,records){return matchFilmLibrary(credits,files,artwork,records).missing;}
export function localDateKey(time){
 const d=new Date(time);
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
export class DirectorFilmography {
 constructor(get,put,art,directors,now=Date.now){Object.assign(this,{get,put,art,directors,now});this.pending=new Map();}
 async credits(id,refresh=false,highlights=false){
  const key='directorFilmography.'+id,cached=this.get(key,null);
  if(this.pending.has(id))return this.pending.get(id);
  if(!refresh&&cached&&this.now()-cached.saved<week&&(!highlights||cached.withVotes))return {...cached,stale:false};
  const request=(async()=>{
   try{
    const films=directingCredits(await this.art.api('person/'+id+'/movie_credits',{language:'en-US'}));
    const result={films,saved:this.now(),withVotes:true};this.put(key,result);return {...result,stale:false};
   }catch(e){if(cached)return {...cached,stale:true};throw e;}
  })().finally(()=>this.pending.delete(id));
  this.pending.set(id,request);return request;
 }
 cachedMovieType(id){
  const cached=this.get('directorMovieType.'+id,null);
  if(cached&&this.now()-cached.saved<week)return cached;
 }
 featureStatus(film){
  if(shortCollection(film))return false;
  return this.cachedMovieType(film.tmdbId)?.feature;
 }
 async movieType(id,refresh){
  const key='directorMovieType.'+id;
  if(this.pending.has(key))return this.pending.get(key);
  const cached=!refresh&&this.cachedMovieType(id);
  if(cached)return {...cached,stale:false};
  const request=(async()=>{
   try{
    const m=await this.art.api('movie/'+id,{language:'en-US',append_to_response:'keywords,release_dates'});
    if(m?.id!==id||!Object.hasOwn(m,'runtime')||!Array.isArray(m.genres))throw Error('TMDB returned incomplete movie details. Please refresh.');
    const result={feature:isFeatureFilm(m),released:typeof m.status==='string'&&m.status?m.status==='Released':null,saved:this.now()};
    this.put(key,result);return {...result,stale:false};
   }catch(e){
    const previous=this.get(key,null);
    if(previous)return {...previous,stale:true};
    throw e;
   }
  })().finally(()=>this.pending.delete(key));
  this.pending.set(key,request);return request;
 }
 async shelf(shelf,readItems,{scope='all',refresh=false,releasedOnly=false,highlights=false}={}){
  const person=await this.directors.personForShelf(shelf,readItems()),credits=await this.credits(person.id,refresh,highlights);
  let matches;
  const missing=()=>{
   matches=matchFilmLibrary(credits.films,readItems(),this.art.metadata,this.get('movieDirectorLinks',{}));
   return matches.missing;
  };
  const result=await this.selectMissing(credits,missing,{scope,refresh,releasedOnly});
  return {director:person.name,...result,...(credits.withVotes?{ownedVotes:matches.ownedVotes}:{})};
 }
 async selectMissing(credits,missing,{scope,refresh,releasedOnly,offset=0,limit=Infinity,dateOnly=false,excluded,pickedTypes,signal}){
  signal?.throwIfAborted();
  const today=localDateKey(this.now());
  const all=missing().filter(f=>(!releasedOnly||(f.releaseDate&&f.releaseDate<=today))&&(scope!=='features'||!shortCollection(f)));
  // Keep the cursor stable when a viewer hides a title during a multi-page check.
  const page=all.slice(offset,offset+limit),candidates=excluded?.size?page.filter(f=>!excluded.has(f.tmdbId)):page;
  const accepted=new Set();let stale=credits.stale,checkedAt=credits.saved,unverified=0;
  if(scope==='features'||(releasedOnly&&!dateOnly)){
   // Confirm only unowned candidates, with bounded parallel requests. The same movie's
   // classification can be reused on another shelf. Never cache a failed lookup as a short.
   let next=0,failures=0,issue=null,throttle=null;
   const worker=async()=>{
    while(next<candidates.length&&!throttle){
     signal?.throwIfAborted();
     const film=candidates[next++];let info;
     if(pickedTypes?.has(film.tmdbId))info=pickedTypes.get(film.tmdbId);
     else if(credits.stale||failures>=4){info=this.get('directorMovieType.'+film.tmdbId,null);if(!info){unverified++;continue;}stale=true;}
     else try{info=await this.movieType(film.tmdbId,refresh);failures=info.stale?failures+1:0;}
     catch(e){if(e.retryAt&&Number.isFinite(limit)){throttle=e;return;}issue=e;failures++;unverified++;continue;}
     stale=stale||info.stale===true;checkedAt=Math.min(checkedAt,info.saved);
     if((scope!=='features'||info.feature)&&(!releasedOnly||info.released!==false))accepted.add(film.tmdbId);
    }
   };
   await Promise.all(Array.from({length:Math.min(4,candidates.length)},worker));
   if(throttle)throw throttle;
   if(issue&&unverified===candidates.length)throw issue;
  }else for(const f of candidates)accepted.add(f.tmdbId);
  return {stale,checkedAt,unverified,...(Number.isFinite(limit)?{nextOffset:offset+page.length<all.length?offset+page.length:null,progress:{checked:Math.min(all.length,offset+page.length),total:all.length}}:{}),movies:missing().filter(f=>accepted.has(f.tmdbId))};
 }
}
