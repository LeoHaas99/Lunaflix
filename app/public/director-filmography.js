export function filmSearchURL(title,year){
 const url=new URL('https://thepiratebay.org/search.php');
 url.search=new URLSearchParams({q:[title,year].filter(Boolean).join(' '),all:'on',search:'Pirate Search',page:'0',orderby:''});
 return url.href;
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

// Keep temporary TMDB results separate from playable groups and playback history.
// A late response may only redraw the shelf that requested it.
export function createFilmography(load,redraw,received=()=>{}){
 let active=null,lastLibrary=null,signature='';
 function footprint(library){
  if(lastLibrary!==library){
   lastLibrary=library;
   signature=JSON.stringify([library.profile.id,library.directorRevision,library.artworkStatus?.configured,
    library.items.filter(f=>f.kind==='movie').map(f=>[f.groupId,f.title,f.year,library.artwork?.[f.groupId]?.tmdbId])]);
  }
  return signature;
 }
 function request(state,refresh,more=false){
  state.loading=true;state.refreshing=refresh;state.error='';state.notice='';
  load(state.shelf,{scope:state.scope,releasedOnly:state.releasedOnly,refresh,...(state.variant?{showMissing:state.showMissing,offset:more?state.nextOffset:0}:{})}).then(result=>{
   if(active!==state)return;
   received(state.shelf,result);
   const byId=more?new Map(state.byId):new Map(),artwork=more?{...state.artwork}:{};
   for(const art of result.movies){
    const id='tmdb-missing:'+art.tmdbId;
    byId.set(id,{id,title:art.title,year:art.releaseDate?.slice(0,4)||'',kind:'movie',missing:true,directors:result.director?[result.director]:[],art});artwork[id]=art;
   }
   if(refresh&&!result.stale&&!result.unverified){
    const added=[...byId.keys()].filter(id=>!state.byId.has(id)).length;
    state.notice=!state.ready?'Filmography refreshed.':added?'Found '+added+' new '+(added===1?'movie.':'movies.'):'Up to date. No new movies.';
   }
   Object.assign(state,{ready:true,stale:result.stale,unavailableSources:result.unavailableSources||[],unverified:(more?state.unverified:0)+(result.unverified||0),nextOffset:result.nextOffset??null,truncated:!!result.truncated,checkedAt:result.checkedAt,movies:[...byId.values()],byId,artwork});
  }).catch(e=>{state.error=e.message||'Could not load TMDB movie credits.';}).finally(()=>{
   if(active===state){state.loading=false;state.refreshing=false;redraw();}
  });
 }
 return {
  open(shelf,library,scope='features',releasedOnly=true,showMissing=true,variant=''){
   if(!shelf){active=null;return null;}
   const stamp=footprint(library),day=releasedOnly?new Date().toDateString():'';
   if(active?.shelf===shelf&&active.variant===variant&&active.showMissing===showMissing&&active.scope===scope&&active.releasedOnly===releasedOnly&&active.day===day&&active.stamp===stamp)return active;
   const state=active={shelf,stamp,scope,releasedOnly,day,showMissing,variant,ready:false,stale:false,checkedAt:null,movies:[],byId:new Map(),artwork:{}};
   request(state,false);
   return state;
  },
  movie(id){return active?.byId.get(id);},
  more(){if(active&&!active.loading&&active.nextOffset!=null){request(active,false,true);redraw();}},
  refresh(){if(active&&!active.loading){request(active,true);redraw();}}
 };
}
