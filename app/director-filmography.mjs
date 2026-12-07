import {matchedId} from './director-review.mjs';
import {queryTitle} from './tmdb.mjs';
import {validReleaseDate} from './public/release-dates.js';

const week=7*24*60*60*1000;
const image=(path,size)=>typeof path==='string'&&/^\/[a-z0-9_-]+\.(jpg|png|webp)$/i.test(path)?'https://image.tmdb.org/t/p/'+size+path:null;
const cleanTitle=value=>typeof value==='string'?value.trim():'';
const titleKey=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// TMDB can credit every segment director on a feature-length compilation of shorts.
// Leave dramatic anthology features and titles such as "A Short Film About Love" eligible.
function shortCollection(f){
 const titles=[f.title,f.originalTitle].filter(Boolean);
 return titles.some(t=>/\bshort[\s-]+films\b(?:\s*(?:$|[:(–—-]))|\bshorts?\s+(?:collection|compilation|anthology)\b/i.test(t))||
  /^(?:(?:this|an?|the)\s+)?(?:collection|compilation|selection|anthology|programme?)\s+(?:of|featuring)\s+[^.!?]{0,70}\b(?:short[\s-]+films|shorts)\b/i.test(f.overview||'');
}
function directingCredits(response){
 if(!Array.isArray(response?.crew))throw Error('TMDB returned incomplete movie credits. Please retry.');
 const films=new Map();
 for(const c of response.crew){
  const title=cleanTitle(c.title)||cleanTitle(c.original_title);
  if(c.job!=='Director'||!Number.isSafeInteger(c.id)||c.id<1||!title||films.has(c.id))continue;
  films.set(c.id,{tmdbId:c.id,title,originalTitle:cleanTitle(c.original_title),releaseDate:validReleaseDate(c.release_date),overview:cleanTitle(c.overview),poster:image(c.poster_path,'w342'),backdrop:image(c.backdrop_path,'w780')});
 }
 return [...films.values()];
}
export function missingFilms(credits,files,artwork,records){
 const owned=new Set(),unmatched=new Set(),seen=new Set(),aliases=new Map();
 for(const f of files){
  if(f.kind!=='movie'||seen.has(f.groupId))continue;
  seen.add(f.groupId);
  const id=matchedId(artwork[f.groupId],records[f.groupId]);
  if(id){owned.add(id);continue;}
  if(!/^\d{4}$/.test(f.year)||!f.title)continue;
  for(const t of [f.title,queryTitle(f)])if(t)unmatched.add(f.year+'|'+titleKey(t));
 }
 for(const film of credits){
  if(!film.releaseDate)continue;
  for(const t of [film.title,film.originalTitle]){
   if(!t)continue;
   const key=film.releaseDate.slice(0,4)+'|'+titleKey(t);
   if(!aliases.has(key))aliases.set(key,film.tmdbId);
   else if(aliases.get(key)!==film.tmdbId)aliases.set(key,null);
  }
 }
 for(const key of unmatched)if(aliases.get(key))owned.add(aliases.get(key));
 return credits.filter(f=>!owned.has(f.tmdbId));
}
export class DirectorFilmography {
 constructor(get,put,art,directors,now=Date.now){Object.assign(this,{get,put,art,directors,now});this.pending=new Map();}
 async credits(id,refresh=false){
  const key='directorFilmography.'+id,cached=this.get(key,null);
  if(this.pending.has(id))return this.pending.get(id);
  if(!refresh&&cached&&this.now()-cached.saved<week)return {...cached,stale:false};
  const request=(async()=>{
   try{
    const films=directingCredits(await this.art.api('person/'+id+'/movie_credits',{language:'en-US'}));
    const result={films,saved:this.now()};this.put(key,result);return {...result,stale:false};
   }catch(e){if(cached)return {...cached,stale:true};throw e;}
  })().finally(()=>this.pending.delete(id));
  this.pending.set(id,request);return request;
 }
 async movieType(id,refresh){
  const key='directorMovieType.'+id,cached=this.get(key,null);
  if(this.pending.has(key))return this.pending.get(key);
  if(!refresh&&cached&&this.now()-cached.saved<week)return {...cached,stale:false};
  const request=(async()=>{
   try{
    const m=await this.art.api('movie/'+id,{language:'en-US',append_to_response:'keywords,release_dates'});
    if(m?.id!==id||!Object.hasOwn(m,'runtime')||!Array.isArray(m.genres))throw Error('TMDB returned incomplete movie details. Please refresh.');
    const keywords=(m.keywords?.keywords||[]).map(k=>String(k.name).toLowerCase());
    const releases=(m.release_dates?.results||[]).flatMap(r=>r.release_dates||[]).map(r=>r.type);
    const tv=m.genres.some(g=>g.id===10770)||(releases.includes(6)&&!releases.some(t=>t>=2&&t<=5));
    const other=keywords.some(k=>['short film','compilation of shorts','short film compilation','tv special','television special','made for television'].includes(k));
    const feature=m.runtime>40&&!m.video&&!tv&&!other&&!shortCollection({title:m.title,originalTitle:m.original_title,overview:m.overview});
    const result={feature,released:typeof m.status==='string'&&m.status?m.status==='Released':null,saved:this.now()};
    this.put(key,result);return {...result,stale:false};
   }catch(e){if(cached)return {...cached,stale:true};throw e;}
  })().finally(()=>this.pending.delete(key));
  this.pending.set(key,request);return request;
 }
 async shelf(shelf,readItems,{scope='all',refresh=false,releasedOnly=false}={}){
  const person=await this.directors.personForShelf(shelf,readItems()),credits=await this.credits(person.id,refresh);
  const missing=()=>missingFilms(credits.films,readItems(),this.art.metadata,this.get('movieDirectorLinks',{}));
  const now=new Date(this.now()),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  const candidates=missing().filter(f=>(!releasedOnly||(f.releaseDate&&f.releaseDate<=today))&&(scope!=='features'||!shortCollection(f)));
  const accepted=new Set();let stale=credits.stale,checkedAt=credits.saved,unverified=0;
  if(scope==='features'||releasedOnly){
   // Confirm only unowned candidates, with bounded parallel requests. The same movie's
   // classification can be reused on another shelf. Never cache a failed lookup as a short.
   let next=0,failures=0,issue=null;
   const worker=async()=>{
    while(next<candidates.length){
     const film=candidates[next++];let info;
     if(credits.stale||failures>=4){info=this.get('directorMovieType.'+film.tmdbId,null);if(!info){unverified++;continue;}stale=true;}
     else try{info=await this.movieType(film.tmdbId,refresh);failures=info.stale?failures+1:0;}
     catch(e){issue=e;failures++;unverified++;continue;}
     stale=stale||info.stale===true;checkedAt=Math.min(checkedAt,info.saved);
     if((scope!=='features'||info.feature)&&(!releasedOnly||info.released!==false))accepted.add(film.tmdbId);
    }
   };
   await Promise.all(Array.from({length:Math.min(4,candidates.length)},worker));
   if(issue&&unverified===candidates.length)throw issue;
  }else for(const f of candidates)accepted.add(f.tmdbId);
  return {director:person.name,stale,checkedAt,unverified,movies:missing().filter(f=>accepted.has(f.tmdbId))};
 }
}
