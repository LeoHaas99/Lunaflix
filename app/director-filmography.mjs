import {matchedId} from './director-review.mjs';
import {queryTitle} from './tmdb.mjs';
import {validReleaseDate} from './public/release-dates.js';

const week=7*24*60*60*1000;
const image=(path,size)=>typeof path==='string'&&/^\/[a-z0-9_-]+\.(jpg|png|webp)$/i.test(path)?'https://image.tmdb.org/t/p/'+size+path:null;
const cleanTitle=value=>typeof value==='string'?value.trim():'';
const titleKey=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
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
 async credits(id){
  const key='directorFilmography.'+id,cached=this.get(key,null);
  if(cached&&this.now()-cached.saved<week)return {films:cached.films,stale:false};
  if(this.pending.has(id))return this.pending.get(id);
  const request=(async()=>{
   try{
    const films=directingCredits(await this.art.api('person/'+id+'/movie_credits',{language:'en-US'}));
    this.put(key,{films,saved:this.now()});return {films,stale:false};
   }catch(e){if(cached)return {films:cached.films,stale:true};throw e;}
  })().finally(()=>this.pending.delete(id));
  this.pending.set(id,request);return request;
 }
 async shelf(shelf,readItems){
  const person=await this.directors.personForShelf(shelf,readItems()),{films,stale}=await this.credits(person.id);
  return {director:person.name,stale,movies:missingFilms(films,readItems(),this.art.metadata,this.get('movieDirectorLinks',{}))};
 }
}
