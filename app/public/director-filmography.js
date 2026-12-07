export function filmSearchURL(title,year){
 const url=new URL('https://thepiratebay.org/search.php');
 url.search=new URLSearchParams({q:[title,year].filter(Boolean).join(' '),all:'on',search:'Pirate Search',page:'0',orderby:''});
 return url.href;
}

// Keep temporary TMDB results separate from playable groups and playback history.
// A late response may only redraw the shelf that requested it.
export function createFilmography(load,redraw){
 let active=null,lastLibrary=null,signature='';
 function footprint(library){
  if(lastLibrary!==library){
   lastLibrary=library;
   signature=JSON.stringify([library.profile.id,library.directorRevision,library.artworkStatus?.configured,
    library.items.filter(f=>f.kind==='movie').map(f=>[f.groupId,f.title,f.year,library.artwork?.[f.groupId]?.tmdbId])]);
  }
  return signature;
 }
 function request(state,refresh){
  state.loading=true;state.refreshing=refresh;state.error='';state.notice='';
  load(state.shelf,{scope:state.scope,releasedOnly:state.releasedOnly,refresh}).then(result=>{
   if(active!==state)return;
   const byId=new Map(),artwork={};
   for(const art of result.movies){
    const id='tmdb-missing:'+art.tmdbId;
    byId.set(id,{id,title:art.title,year:art.releaseDate?.slice(0,4)||'',kind:'movie',missing:true,directors:[result.director],art});artwork[id]=art;
   }
   if(refresh&&!result.stale&&!result.unverified){
    const added=[...byId.keys()].filter(id=>!state.byId.has(id)).length;
    state.notice=!state.ready?'Filmography refreshed.':added?'Found '+added+' new '+(added===1?'movie.':'movies.'):'Up to date. No new movies.';
   }
   Object.assign(state,{ready:true,stale:result.stale,unverified:result.unverified||0,checkedAt:result.checkedAt,movies:[...byId.values()],byId,artwork});
  }).catch(e=>{state.error=e.message||'Could not load TMDB movie credits.';}).finally(()=>{
   if(active===state){state.loading=false;state.refreshing=false;redraw();}
  });
 }
 return {
  open(shelf,library,scope='features',releasedOnly=true){
   if(!shelf){active=null;return null;}
   const stamp=footprint(library),day=releasedOnly?new Date().toDateString():'';
   if(active?.shelf===shelf&&active.scope===scope&&active.releasedOnly===releasedOnly&&active.day===day&&active.stamp===stamp)return active;
   const state=active={shelf,stamp,scope,releasedOnly,day,ready:false,stale:false,checkedAt:null,movies:[],byId:new Map(),artwork:{}};
   request(state,false);
   return state;
  },
  movie(id){return active?.byId.get(id);},
  refresh(){if(active&&!active.loading){request(active,true);redraw();}}
 };
}
