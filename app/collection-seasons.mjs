import {validReleaseDate} from './public/release-dates.js';

const week=7*86400000,minute=60000;
const goodId=n=>Number.isSafeInteger(n)&&n>0;

// One TV details response includes all season premieres. Reuse the responses already
// requested for TV type and owned credits, including across collections and profiles.
export class CollectionSeasons {
 constructor(get,put,now=Date.now){Object.assign(this,{get,put,now});this.retry=new Map();}
 key(id){return 'collectionSeasons.'+id;}
 remember(id,response){
  if(response?.id!==id||!Array.isArray(response.seasons))return;
  const rows=new Map();
  for(const s of response.seasons){
   const n=s?.season_number;if(!Number.isSafeInteger(n)||n<0)continue;
   const d=validReleaseDate(s.air_date);
   if(!rows.has(n)||(!rows.get(n).airDate&&d))rows.set(n,{number:n,airDate:d});
  }
  const type=typeof response.type==='string'?response.type.trim():'';
  const tvType={type,talk:type==='Talk Show'||response.genres?.some(g=>g.id===10767)===true};
  this.put(this.key(id),{seasons:[...rows.values()].sort((a,b)=>a.number-b.number),tvType,saved:this.now()});this.retry.delete(id);
 }
 async batch(ids,load,signal){
  const rows={},read=id=>this.get(this.key(id),null);
  // Older season caches may already have a separate series-type record.
  const tvType=(id,r)=>r?.tvType??this.get('collectionTVType.'+id,null);
  const outdated=(id,r)=>!r||this.now()-r.saved>=week||!tvType(id,r);
  for(let i=0;i<ids.length;i+=2){
   signal?.throwIfAborted();
   await Promise.all(ids.slice(i,i+2).map(async id=>{
    let r=read(id);
    if(outdated(id,r)&&!(this.retry.get(id)>this.now())){
     try{await load(id);r=read(id);}catch(e){if(e.retryAt||e.name==='AbortError')throw e;}
     if(outdated(id,r))this.retry.set(id,this.now()+minute);
    }
    const stale=outdated(id,r);
    rows[id]={seasons:r?.seasons??null,tvType:tvType(id,r),stale,expires:stale?this.now()+minute:r.saved+week};
   }));
  }
  return {rows};
 }
}
export const validSeasonIds=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=8&&ids.every(goodId);
