import {validReleaseDate} from './release-dates.js';
import {continueFor} from './continue.js';

export const seasonName=n=>n==='other'?'Other episodes':n===0?'Specials':'Season '+n;
export const seasonBadge=n=>n==='other'?'Other':'S'+n;
export const seasonId=(show,number)=>'season:'+show+':'+number;
export function seasonShows(list,artwork){
 return [...new Set(list.filter(g=>g.kind==='series').map(g=>(g.art||artwork[g.id])?.tmdbId).filter(id=>Number.isSafeInteger(id)&&id>0))];
}
export function collectionSeasonCards(list,artwork,read,{releasedOnly=true,today}={}){
 return list.flatMap(g=>{
  if(g.kind!=='series')return [g];
  const art=g.art||artwork[g.id]||{},seasons=read(art.tmdbId),dates=new Map((seasons||[]).map(s=>[s.number,validReleaseDate(s.airDate)]));
  const byNumber=new Map();
  if(g.missing){
   const regular=(seasons||[]).filter(s=>s.number>0);
   if(!regular.length)return [g]; // Unknown seasons keep the existing show card.
   for(const s of regular)if(!releasedOnly||(dates.get(s.number)&&dates.get(s.number)<=today))byNumber.set(s.number,[]);
  }else{
   for(const f of g.files){
    const n=Number.isSafeInteger(f.season)&&f.season>=0?f.season:'other';
    if(!byNumber.has(n))byNumber.set(n,[]);byNumber.get(n).push(f);
   }
   if(!byNumber.size)return [g];
  }
  return [...byNumber].map(([season,files])=>{
   const date=dates.get(season)||null;
   return {...g,id:seasonId(g.id,season),seriesId:g.id,season,files,art:{...art,releaseDate:date},year:date?.slice(0,4)||''};
  });
 });
}

// Playback history belongs to the whole show. Offer its real Up Next on the season
// containing the target and on the preceding season when it ends at that handoff.
export function seasonPlayback(show,files,positions){
 const queued=continueFor(show,positions),ids=new Set(files.map(f=>f.id));
 if(queued&&ids.has(queued.file.id))return {here:queued};
 const here=continueFor({...show,files},positions);
 if(!queued?.nextUp)return {here};
 const target=queued.file,previous=show.files.filter(f=>Number.isInteger(f.season)&&Number.isInteger(f.episode)&&(f.season<target.season||f.season===target.season&&f.episode<target.episode))
  .sort((a,b)=>b.season-a.season||b.episode-a.episode)[0];
 return {here,next:previous&&ids.has(previous.id)&&previous.season!==target.season?target:null};
}

// Only the open collection can request premieres. The cache survives navigation.
// A tab leaving a shelf cancels any unfinished batch and the retry timer.
export function createSeasonLoader(load,changed,now=Date.now){
 const cache=new Map();let active=null;
 const fresh=id=>(cache.get(id)?.expires||0)>now();
 function pump(s){
  if(s.busy||active!==s)return;
  const ids=s.wanted.filter(id=>!fresh(id)).slice(0,8);
  if(!ids.length||s.timer)return;
  s.busy=true;
  (async()=>{
   try{
    const {rows}=await load(s.key,ids,s.controller.signal);
    if(active!==s)return;
    for(const id of ids){const row=rows?.[id];
     if(row&&Number.isFinite(row.expires))cache.set(id,{...row,expires:Math.max(now()+1000,row.expires)});
     else cache.set(id,{seasons:cache.get(id)?.seasons??null,stale:true,expires:now()+60000});
    }
    s.error='';
   }catch(e){
    if(active!==s||s.controller.signal.aborted)return;
    if(e.retryAfterMs>0){
     s.error='TMDB asked us to wait for season dates.';
     s.timer=setTimeout(()=>{s.timer=null;pump(s);},Math.min(2147483647,e.retryAfterMs));
    }else{
     s.error='Season dates are unavailable. Showing the information already saved.';
     for(const id of s.wanted)if(!fresh(id))cache.set(id,{seasons:cache.get(id)?.seasons??null,stale:true,expires:now()+60000});
    }
   }finally{if(active===s){s.busy=false;changed();pump(s);}}
  })();
 }
 return {
  read:id=>cache.get(id)?.seasons??null,
  set(key,ids=[]){
   if(active?.key!==key){if(active){active.controller.abort();clearTimeout(active.timer);}active=key?{key,wanted:[],busy:false,error:'',timer:null,controller:new AbortController()}:null;}
   if(!active)return null;
   active.wanted=ids;pump(active);
   return {loading:active.busy,error:active.error,stale:ids.some(id=>cache.get(id)?.stale)};
  }
 };
}
