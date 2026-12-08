import {validReleaseDate} from './release-dates.js';
import {continueFor} from './continue.js';

export const seasonName=n=>n==='other'?'Other episodes':n===0?'Specials':'Season '+n;
export const seasonBadge=n=>n==='other'?'Other':'S'+n;
export const seasonId=(show,number)=>'season:'+show+':'+number;
const seasonOf=f=>Number.isSafeInteger(f.season)&&f.season>=0?f.season:'other';
const tvId=(g,artwork)=>{
 const art=g.art||artwork[g.id],id=art?.tmdbId;
 return art?.media!=='movie'&&Number.isSafeInteger(id)&&id>0?id:null;
};
export function seasonShows(list,artwork){
 return [...new Set(list.filter(g=>g.kind==='series').map(g=>tvId(g,artwork)).filter(Boolean))];
}
// A second local folder can hold another season of the same series. Ownership is
// based on the full library even when a collection or a search shows just one folder.
export function ownedSeasonIndex(groups,artwork){
 const result=new Map();
 for(const g of groups){
  if(g.kind!=='series'||g.missing)continue;
  const id=tvId(g,artwork);if(!id)continue;
  if(!result.has(id))result.set(id,new Set());
  for(const f of g.files)result.get(id).add(seasonOf(f));
 }
 return result;
}
export function localAirDate(now=new Date()){
 return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
// One indexed episode owns the whole season. Unnumbered files make a gap uncertain.
export function missingAiredSeasons(seasons,local,today){
 const result=new Map();
 if(!local?.size||local.has('other'))return [];
 for(const {number,airDate} of seasons||[]){
  if(!Number.isSafeInteger(number)||number<1||local.has(number)||!validReleaseDate(airDate)||airDate>today)continue;
  result.set(number,airDate);
 }
 return [...result].sort(([a],[b])=>a-b).map(([number,airDate])=>({number,airDate}));
}
export function seasonTypeAllowed(type,scope){
 if(scope==='all')return true;
 if(type?.talk)return false;
 return scope==='noTalk'||['Scripted','Miniseries'].includes(type?.type);
}
export function collectionSeasonCards(list,artwork,read,{releasedOnly=true,today,includeMissingSeasons=false,owned=ownedSeasonIndex(list,artwork),allowShow=()=>true}={}){
 const offered=new Set();
 return list.flatMap(g=>{
  if(g.kind!=='series')return [g];
  const art=g.art||artwork[g.id]||{},id=tvId(g,artwork),seasons=id?read(id):null;
  const dates=new Map((seasons||[]).map(s=>[s.number,validReleaseDate(s.airDate)])),byNumber=new Map();
  if(g.missing){
   if(owned.has(id))return []; // The local series supplies its owned and missing cards.
   const regular=[...dates].filter(([n])=>n>0);
   if(!regular.length)return [g];
   for(const [n,date] of regular)if(!releasedOnly||(date&&date<=today))byNumber.set(n,[]);
  }else{
   for(const f of g.files){
    const n=seasonOf(f);
    if(!byNumber.has(n))byNumber.set(n,[]);byNumber.get(n).push(f);
   }
   if(!byNumber.size)return [g];
   const local=owned.get(id);
   if(includeMissingSeasons&&local&&allowShow(id)&&!offered.has(id)){
    offered.add(id);
    for(const {number} of missingAiredSeasons(seasons,local,today))byNumber.set(number,[]);
   }
  }
  return [...byNumber].map(([season,files])=>{
   const date=dates.get(season)||null,missing=!!g.missing||!files.length;
   return {...g,id:seasonId(g.id,season),seriesId:g.id,season,files,missing,missingFromOwned:missing&&!g.missing,directors:g.directors||[],art:{...art,releaseDate:date},year:date?.slice(0,4)||''};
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

// The shelf and detail dialog share completed results and cancel their own unfinished requests.
export function createSeasonLoader(load,changed,now=Date.now,cache=new Map()){
 let active=null;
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
     else cache.set(id,{...cache.get(id),stale:true,expires:now()+60000});
    }
    s.error='';
   }catch(e){
    if(active!==s||s.controller.signal.aborted)return;
    if(e.retryAfterMs>0){
     s.error='TMDB asked us to wait for season dates.';
     s.timer=setTimeout(()=>{s.timer=null;pump(s);},Math.min(2147483647,e.retryAfterMs));
    }else{
     s.error='Season dates are unavailable. Showing the information already saved.';
     for(const id of s.wanted)if(!fresh(id))cache.set(id,{...cache.get(id),stale:true,expires:now()+60000});
    }
   }finally{if(active===s){s.busy=false;changed();pump(s);}}
  })();
 }
 return {
  read:id=>cache.get(id)?.seasons??null,
  type:id=>cache.get(id)?.tvType??null,
  set(key,ids=[]){
   if(active?.key!==key){if(active){active.controller.abort();clearTimeout(active.timer);}active=key?{key,wanted:[],busy:false,error:'',timer:null,controller:new AbortController()}:null;}
   if(!active)return null;
   active.wanted=ids;pump(active);
   return {loading:active.busy,error:active.error,stale:ids.some(id=>cache.get(id)?.stale)};
  }
 };
}
