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
 return {
  open(shelf,library){
   if(!shelf){active=null;return null;}
   const stamp=footprint(library);
   if(active?.shelf===shelf&&active.stamp===stamp)return active;
   const state=active={shelf,stamp,loading:true,stale:false,error:'',movies:[],byId:new Map(),artwork:{}};
   load(shelf).then(result=>{
    if(active!==state)return;
    state.stale=result.stale;
    for(const art of result.movies){
     const id='tmdb-missing:'+art.tmdbId;
     const group={id,title:art.title,year:art.releaseDate?.slice(0,4)||'',kind:'movie',missing:true,directors:[result.director],art};
     state.movies.push(group);state.byId.set(id,group);state.artwork[id]=art;
    }
   }).catch(e=>{state.error=e.message||'Could not load TMDB movie credits.';}).finally(()=>{
    if(active===state){state.loading=false;redraw();}
   });
   return state;
  },
  movie(id){return active?.byId.get(id);},
  retry(){active=null;redraw();}
 };
}
