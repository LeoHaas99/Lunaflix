import {collectionPicks,pickKey} from './collection-links.js';

// Edits stay in a draft until the collection itself is saved. Only send the
// changed lists so an edit in one window can't undo a different type of pick.
export function connectTitlePicks(post,esc){
 const $=s=>document.querySelector(s),root=$('#tmdbTitlePicker'),type=$('#tmdbTitleType'),query=$('#tmdbTitleQuery'),find=$('#findTMDBTitle'),more=$('#moreTMDBTitles');
 const chosen=$('#pickedTMDBTitles'),choices=$('#tmdbTitleMatches'),status=$('#tmdbTitleStatus');
 let picks=new Map(),initial,matches=new Map(),page=null,revision=0;
 const label=f=>(f.media==='tv'?'TV show':'Movie')+' · '+(f.releaseDate?.slice(0,4)||'Year unknown');
 function drawPicks(){
  $('#tmdbTitleCount').textContent=picks.size?' ('+picks.size+')':'';
  chosen.innerHTML=[...picks].map(([key,f])=>`<li><span><strong>${esc(f.title)}</strong><small>${esc(label(f))}</small></span><button class="secondary" type="button" data-remove-title="${key}" aria-label="Remove ${esc(f.title)}, ${esc(label(f))}">Remove</button></li>`).join('');
 }
 function drawMatches(){
  choices.innerHTML=[...matches].map(([key,f])=>{
   const added=picks.has(key);
   return `<li><button type="button" class="secondary" data-pick-title="${key}"${added?' disabled':''}>${f.poster?`<img src="${esc(f.poster)}" loading="lazy" alt="">`:''}<span><strong>${esc(f.title)}</strong><small>${esc(label(f))} · TMDB ${f.tmdbId}</small></span><span>${added?'Added':'Add'}</span></button></li>`;
  }).join('');
  more.hidden=!page;
 }
 function clear(){revision++;matches.clear();page=null;status.textContent='';find.disabled=false;drawMatches();}
 async function lookup(append=false){
  const text=query.value.trim();if(!text){status.textContent='Enter a title or TMDB link.';query.focus();return;}
  const next=append?page:1;if(!next)return;
  const stamp=++revision;if(!append)matches.clear();page=null;drawMatches();find.disabled=true;status.textContent='Searching TMDB…';
  const dated=/^(.+?)\s+\((\d{4})\)$/.exec(text);
  const link=/^https:\/\/(?:www\.)?themoviedb\.org\/(tv|movie)\//i.exec(text);
  if(link)type.value=link[1].toLowerCase();
  try{
   const r=await post('collections/'+type.value+'-search',{query:dated?dated[1]:text,page:next,...(dated?{year:Number(dated[2])}:{})});
   if(stamp!==revision)return;
   for(const title of r.results)matches.set(pickKey(title),title);
   page=r.nextPage;drawMatches();
   status.textContent=matches.size?'Choose a title to add.':'No matches. Try another title or a TMDB link.';
   choices.querySelector('button:enabled')?.focus();
  }catch(e){if(stamp===revision)status.textContent=e.message;}finally{if(stamp===revision)find.disabled=false;}
 }
 choices.onclick=e=>{
  const key=e.target.closest('[data-pick-title]')?.dataset.pickTitle,f=matches.get(key);if(!f||picks.has(key))return;
  picks.set(key,f);drawPicks();drawMatches();status.textContent=f.title+' added. Save the collection to keep it.';query.focus();query.select();
 };
 chosen.onclick=e=>{
  const key=e.target.closest('[data-remove-title]')?.dataset.removeTitle,f=picks.get(key);if(!f)return;
  picks.delete(key);drawPicks();drawMatches();status.textContent=f.title+' removed from your picks.';query.focus();
 };
 type.onchange=()=>{clear();query.focus();query.select();};
 query.oninput=clear;query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();lookup();}};
 find.onclick=()=>lookup();more.onclick=()=>lookup(true);
 $('#collectionsDialog').addEventListener('close',clear);
 function ids(tv){return [...picks.values()].filter(f=>(f.media==='tv')===tv).map(f=>f.tmdbId);}
 return {
  reset(record,suggested){
   picks=new Map(collectionPicks(record).map(f=>[pickKey(f),f]));
   initial={movies:ids(false),shows:ids(true)};
   if(suggested)picks.set(pickKey(suggested),suggested);
   type.value=suggested?.media==='tv'?'tv':'movie';
   query.value='';clear();drawPicks();root.open=!!suggested;
  },
  changes(){
   const movies=ids(false),shows=ids(true),changes={};
   if(JSON.stringify(movies)!==JSON.stringify(initial.movies))Object.assign(changes,{tmdbMovieIds:movies,previousTmdbMovieIds:initial.movies});
   if(JSON.stringify(shows)!==JSON.stringify(initial.shows))Object.assign(changes,{tmdbShowIds:shows,previousTmdbShowIds:initial.shows});
   return changes;
  }
 };
}
