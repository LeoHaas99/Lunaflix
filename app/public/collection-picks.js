// Edits stay in a draft until the collection itself is saved.
export function connectMoviePicks(post,esc){
 const $=s=>document.querySelector(s),root=$('#tmdbMoviePicker'),query=$('#tmdbMovieQuery'),find=$('#findTMDBMovie'),more=$('#moreTMDBMovies');
 const chosen=$('#pickedTMDBMovies'),choices=$('#tmdbMovieMatches'),status=$('#tmdbMovieStatus');
 let picks=new Map(),initial=[],matches=[],page=null,revision=0;
 const year=f=>f.releaseDate?.slice(0,4)||'Year unknown';
 function drawPicks(){
  $('#tmdbMovieCount').textContent=picks.size?' ('+picks.size+')':'';
  chosen.innerHTML=[...picks.values()].map(f=>`<li><span><strong>${esc(f.title)}</strong><small>${esc(year(f))}</small></span><button class="secondary" type="button" data-remove-movie="${f.tmdbId}" aria-label="Remove ${esc(f.title)} (${esc(year(f))})">Remove</button></li>`).join('');
 }
 function drawMatches(){
  choices.innerHTML=matches.map(f=>{
   const added=picks.has(f.tmdbId);
   return `<li><button type="button" class="secondary" data-pick-movie="${f.tmdbId}"${added?' disabled':''}>${f.poster?`<img src="${esc(f.poster)}" loading="lazy" alt="">`:''}<span><strong>${esc(f.title)}</strong><small>${esc(year(f))} · TMDB ${f.tmdbId}</small></span><span>${added?'Added':'Add'}</span></button></li>`;
  }).join('');
  more.hidden=!page;
 }
 function clear(){revision++;matches=[];page=null;status.textContent='';find.disabled=false;drawMatches();}
 async function lookup(append=false){
  const text=query.value.trim();if(!text){status.textContent='Enter a movie title or TMDB movie link.';query.focus();return;}
  const next=append?page:1;if(!next)return;
  const stamp=++revision;if(!append)matches=[];page=null;drawMatches();find.disabled=true;status.textContent='Searching TMDB…';
  const dated=/^(.+?)\s+\((\d{4})\)$/.exec(text);
  try{
   const r=await post('collections/movie-search',{query:dated?dated[1]:text,page:next,...(dated?{year:Number(dated[2])}:{})});
   if(stamp!==revision)return;
   matches=[...new Map([...matches,...r.results].map(f=>[f.tmdbId,f])).values()];page=r.nextPage;drawMatches();
   status.textContent=matches.length?'Choose a movie to add.':'No movies found. Try another title or a TMDB movie link.';
   choices.querySelector('button:enabled')?.focus();
  }catch(e){if(stamp===revision)status.textContent=e.message;}finally{if(stamp===revision)find.disabled=false;}
 }
 choices.onclick=e=>{
  const id=Number(e.target.closest('[data-pick-movie]')?.dataset.pickMovie),f=matches.find(m=>m.tmdbId===id);if(!f||picks.has(id))return;
  picks.set(id,f);drawPicks();drawMatches();status.textContent=f.title+' added. Save the collection to keep it.';query.focus();query.select();
 };
 chosen.onclick=e=>{
  const id=Number(e.target.closest('[data-remove-movie]')?.dataset.removeMovie),f=picks.get(id);if(!f)return;
  picks.delete(id);drawPicks();drawMatches();status.textContent=f.title+' removed from your picks.';query.focus();
 };
 query.oninput=clear;query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();lookup();}};
 find.onclick=()=>lookup();more.onclick=()=>lookup(true);
 $('#collectionsDialog').addEventListener('close',clear);
 return {
  reset(record,suggested){
   picks=new Map((record?.tmdbMovies||[]).map(f=>[f.tmdbId,f]));initial=[...picks.keys()];
   if(suggested)picks.set(suggested.tmdbId,suggested);
   query.value='';clear();drawPicks();root.open=!!suggested;
  },
  changes(){
   const ids=[...picks.keys()];
   return ids.length===initial.length&&ids.every((id,i)=>id===initial[i])?{}:{tmdbMovieIds:ids,previousTmdbMovieIds:initial};
  }
 };
}
