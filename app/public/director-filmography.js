import {shelfVoteCount} from './release-dates.js';

const searchText=(title,year)=>[title,year].filter(Boolean).join(' ');
export function filmSearchURL(title,year){
 const url=new URL('https://thepiratebay.org/search.php');
 url.search=new URLSearchParams({q:searchText(title,year),all:'on',search:'Pirate Search',page:'0',orderby:''});
 return url.href;
}

export function titleSearchSites(query){
 const term=encodeURIComponent(query.trim().toLowerCase()).replaceAll('%20','+');
 return [
  {name:'The Pirate Bay',href:filmSearchURL(query),suffix:''},
  {name:'1337x',href:'https://1337x.to/search/'+term+'/1/',suffix:'-1337x'},
  {name:'EXT.to',href:'https://ext.to/browse/?q='+term,suffix:'-ext'}
 ];
}

export function renderSearchLinks(container,{title,year,season},{brave=true,seasonRow=false}={}){
 const query=searchText(title,season==null?year:'S'+String(season).padStart(2,'0'));
 const doc=container.ownerDocument;
 const prefix=seasonRow?'season-search-'+season:container.id?container.id+'-search':'';
 const links=titleSearchSites(query).map(({name,href,suffix})=>{
  const link=doc.createElement('a');
  link.className=seasonRow?'secondary season-search':'secondary film-search';
  if(prefix)link.id=prefix+suffix;
  link.textContent='Search '+name;
  link.href=href;link.target='_blank';link.rel='noopener noreferrer';
  if(brave)link.title='Opens in Brave';
  link.setAttribute('aria-label',link.textContent+' for '+query+(brave?' in Brave':''));
  return link;
 });
 const all=doc.createElement('button');
 all.type='button';all.textContent='Search all';
 all.className=seasonRow?'secondary season-search search-all':'primary search-all';
 if(prefix)all.id=prefix+'-all';
 all.title=brave?'Open all three searches in separate Brave tabs':'Open all three searches in separate tabs';
 all.setAttribute('aria-label','Search all sites for '+query+(brave?' in Brave':''));
 if(brave)all.setAttribute('data-search-all',query);
 else all.onclick=()=>{
  // Phone browsers can restrict a single tap to one new tab.
  const notice=container.querySelector('[role=status]');
  notice?.remove();
  for(const link of links){
   const tab=window.open('about:blank','_blank');
   if(!tab){
    const message=doc.createElement('small');
    message.setAttribute('role','status');
    message.textContent='Your browser blocked some tabs. Use the individual links to open them.';
    container.append(message);break;
   }
   tab.opener=null;
   tab.location.replace(link.href);
  }
 };
 container.replaceChildren(all,...links);
}

// Only visible collection cards enter the background queue. Opening a film can jump the queue.
export function createMovieDirectorCredits(load,received,now=Date.now){
 const cache=new Map(),pending=new Map(),failed=new Map(),visible=new Set();let active=0;
 const known=id=>{const c=cache.get(id);return c&&now()-c.at<7*86400000?c.names:undefined;};
 function request(id,explicit=false){
  const names=known(id);if(names!==undefined)return Promise.resolve(names);
  if(pending.has(id))return pending.get(id);
  if(!explicit&&failed.has(id)&&now()-failed.get(id)<60000)return Promise.resolve(null);
  const task=Promise.resolve().then(()=>load(id)).then(r=>{
   if(!Array.isArray(r?.directors))throw Error('Incomplete director credits.');
   const names=[...new Set(r.directors.filter(n=>typeof n==='string'&&n.trim()))];
   cache.set(id,{at:now(),names});failed.delete(id);received(id,names);return names;
  }).catch(()=>{failed.set(id,now());return null;}).finally(()=>pending.delete(id));
  pending.set(id,task);return task;
 }
 function pump(){
  while(active<2&&visible.size){
   const id=visible.values().next().value;visible.delete(id);
   if(known(id)!==undefined||pending.has(id))continue;
   active++;request(id).finally(()=>{active--;pump();});
  }
 }
 return {known,request:id=>request(id,true),show(id){visible.add(id);pump();},hide:id=>visible.delete(id),clear:()=>visible.clear()};
}

// Between batches the browser yields to navigation. Aborting the shelf also cancels its fetch.
function waitForBatch(ms,signal){
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted();
  const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
  function stop(){clearTimeout(timer);reject(signal.reason);}
  signal.addEventListener('abort',stop,{once:true});
 });
}

// Keep temporary TMDB results separate from playable groups and playback history.
export function missingTitle(art,kind,director){
 const id=(kind==='series'?'tmdb-missing:tv:':'tmdb-missing:')+art.tmdbId;
 return {id,title:art.title,year:art.releaseDate?.slice(0,4)||'',kind,missing:true,directors:kind==='movie'&&director?[director]:[],art};
}

// Prefer the votes already returned with the credits. Only older library
// matches and saved picks need individual checks, one small batch per redraw.
export function createShelfVotes(load,redraw){
 const checked=new WeakSet();
 let reading=false;
 return (list,artwork,ownedVotes={})=>{
  const batch=[];
  for(const title of list){
   if(ownedVotes[title.id]!=null)title.voteCount=ownedVotes[title.id];
   if(reading||batch.length===8||shelfVoteCount(title,artwork)!=null||checked.has(title))continue;
   if(title.missing&&!title.art?.saved)continue;
   batch.push(title);
  }
  if(!batch.length)return reading;
  reading=true;
  load(batch.map(t=>t.id)).then(counts=>{
   for(const title of batch)if(counts[title.id]!=null)title.voteCount??=counts[title.id];
  }).catch(()=>{}).finally(()=>{
   for(const title of batch)checked.add(title);
   reading=false;redraw();
  });
  return true;
 };
}

export function createFilmography(load,redraw,received=()=>{},wait=waitForBatch){
 let active=null,lastLibrary=null,lastTV=false,signature='';
 function footprint(library,includeTV){
  if(lastLibrary!==library||lastTV!==includeTV){
   lastLibrary=library;lastTV=includeTV;
   const groups=new Map();
   for(const f of library.items){
    if((f.kind!=='movie'&&!(includeTV&&f.kind==='series'))||groups.has(f.groupId))continue;
    const art=library.artwork?.[f.groupId];groups.set(f.groupId,[f.kind,f.groupId,f.title,f.year,art?.media,art?.tmdbId,art?.releaseDate]);
   }
   signature=JSON.stringify([library.profile.id,library.directorRevision,library.artworkStatus?.configured,[...groups.values()]]);
  }
  return signature;
 }
 async function request(state,refresh){
  const {signal}=state.controller,collection=!!state.variant,previous=state.byId,wasReady=state.ready;
  const byId=new Map(),artwork={},unavailable=new Set();
  let offset=0,batchSize=12,unverified=0,stale=false;
  Object.assign(state,{loading:true,refreshing:refresh,error:'',notice:'',progress:null,waiting:false});
  try{
   for(;;){
    signal.throwIfAborted();
    const start=Date.now();let result;
    try{
     result=await load(state.shelf,{scope:state.scope,releasedOnly:state.releasedOnly,refresh:refresh&&offset===0,...(state.highlights?{highlights:true}:{}),...(collection?{showMissing:state.showMissing,offset,batchSize}:{})},signal);
    }catch(e){
     signal.throwIfAborted();
     if(!collection||!Number.isFinite(e.retryAfterMs)||e.retryAfterMs<=0)throw e;
     state.waiting=true;redraw();
     // JS timers have a signed 32-bit delay limit. Respect even a long Retry-After.
     let remaining=e.retryAfterMs;
     while(remaining>0){const ms=Math.min(remaining,2147483647);await wait(ms,signal);remaining-=ms;signal.throwIfAborted();}
     state.waiting=false;redraw();continue;
    }
    signal.throwIfAborted();
    received(state.shelf,result);
    if(!offset)state.ownedVotes=result.ownedVotes;
    for(const [kind,credits] of [['movie',result.movies],['series',result.shows||[]]])for(const art of credits){
     const title=missingTitle(art,kind,result.director);
     byId.set(title.id,title);artwork[title.id]=art;
    }
    unverified+=result.unverified||0;stale||=!!result.stale;
    for(const name of result.unavailableSources||[])unavailable.add(name);
    const next=collection&&state.showMissing?result.nextOffset:null,more=next!=null;
    if(more&&(!Number.isSafeInteger(next)||next<=offset))throw Error('TMDB returned an invalid next batch. Refresh to try again.');
    // Keep existing cards playable/browsable throughout a refresh. Remove obsolete suggestions on completion.
    const shown=refresh&&more?new Map([...previous,...byId]):byId;
    Object.assign(state,{ready:true,stale,unavailableSources:[...unavailable],unverified,progress:result.progress||null,truncated:!!result.truncated,checkedAt:result.checkedAt,titles:[...shown.values()],byId:shown,artwork:refresh&&more?{...state.artwork,...artwork}:artwork});
    if(!more){
     if(refresh&&!stale&&!unverified){
      const added=[...byId.keys()].filter(id=>!previous.has(id)).length,noun=state.includeTV?'title':'movie';
      state.notice=!wasReady?'Credits refreshed.':added?'Found '+added+' new '+noun+(added===1?'.':'s.'):'Up to date. No new '+noun+'s.';
     }
     break;
    }
    // Cached pages can be read in larger groups. Cold pages get a smaller batch and a longer gap.
    const fast=Date.now()-start<350;batchSize=fast?48:12;offset=next;
    redraw();await wait(fast?100:650,signal);
   }
  }catch(e){if(!signal.aborted)state.error=e.message||'Could not load TMDB credits. Refresh to try again.';}
  finally{if(active===state){state.loading=false;state.refreshing=false;state.waiting=false;redraw();}}
 }
 return {
  open(shelf,library,scope='features',releasedOnly=true,showMissing=true,variant='',includeTV=false,highlights=false){
   if(!shelf){active?.controller.abort();active=null;return null;}
   const stamp=footprint(library,includeTV),day=releasedOnly?new Date().toDateString():'';
   // New credit lists already include votes. Only reopen a legacy cache when
   // switching to Highlights, keeping ordinary sort changes local.
   if(active?.shelf===shelf&&active.variant===variant&&active.includeTV===includeTV&&active.showMissing===showMissing&&active.scope===scope&&active.releasedOnly===releasedOnly&&active.day===day&&active.stamp===stamp&&(!highlights||active.highlights||active.ownedVotes))return active;
   active?.controller.abort();
   const state=active={shelf,stamp,scope,releasedOnly,day,showMissing,variant,includeTV,highlights,controller:new AbortController(),ready:false,stale:false,checkedAt:null,titles:[],byId:new Map(),artwork:{}};
   request(state,false);
   return state;
  },
  title(id){return active?.byId.get(id);},
  refresh(){if(active&&!active.loading){request(active,true);redraw();}}
 };
}
