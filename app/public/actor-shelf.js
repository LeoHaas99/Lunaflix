import {localAirDate} from './collection-seasons.js';
import {sortCatalogue} from './release-dates.js';

const prominent=(a,b)=>(b.prominence||0)-(a.prominence||0);

// Prefer released films. A TV filter or a performer with only TV credits
// uses the same ranking for shows.
export function highlights(titles,today=localAirDate()){
 const released=titles.filter(t=>t.releaseDate&&t.releaseDate<=today);
 const films=released.filter(t=>t.media!=='tv');
 const ranked=films.length?films:released.length?released:titles;
 return [...ranked].sort(prominent).slice(0,14);
}

export function actorTitles(credits,options,titleFor,watched,today=localAirDate()){
 const {featured,media,status,owned,released,roles,sort,ranks}=options;
 const matches=new Map(),dates={};
 for(const entry of credits){
  if(media&&(entry.media||'movie')!==media)continue;
  if(roles&&entry.appearance)continue;
  const title=titleFor(entry);
  if(title.missing){
   // As on director shelves, missing titles are unwatched. A local copy
   // stays available even when TMDB doesn't have its release date yet.
   if(owned||status==='watched'||released&&(!entry.releaseDate||entry.releaseDate>today))continue;
  }else if(status&&(status==='watched')!==watched(title))continue;
  matches.set(entry,title);
  dates[title.id]=entry;
 }
 let list=[...matches.keys()];
 // Choose the highlights before ordering them. Oldest first should reorder
 // the same fourteen roles, not turn them into the actor's earliest credits.
 if(featured){
  const acting=list.filter(t=>!t.appearance);
  list=highlights(acting.length?acting:list,today);
 }
 if(sort==='prominence'&&!featured)list.sort(prominent);
 const titles=list.map(t=>matches.get(t));
 return sort==='prominence'?titles:sortCatalogue(titles,dates,sort,ranks);
}

export function actorControls(tabs,draw){
 const bar=document.createElement('div'),filters=document.createElement('div');
 bar.className='actor-toolbar';
 bar.innerHTML=`
  <label class="select-control"><svg class="icon cinema-only" aria-hidden="true"><use href="/icons.svg#sort"></use></svg>
   <select aria-label="Sort filmography"><option value="prominence">Top roles</option></select>
  </label>
  <button type="button" class="header-button" aria-expanded="false" aria-controls="actorFilters" title="Filters">
   <svg class="icon" aria-hidden="true"><use href="/icons.svg#filter"></use></svg><span>Filters</span><b hidden></b>
  </button>`;
 filters.id='actorFilters';filters.hidden=true;
 filters.setAttribute('role','group');filters.setAttribute('aria-label','Filmography filters');
 filters.innerHTML=`
  <label class="select-control"><select name="media" aria-label="Title type">
   <option value="">Movies &amp; TV</option><option value="movie">Movies</option><option value="tv">TV shows</option>
  </select></label>
  <label class="select-control"><select name="status" aria-label="Watched status">
   <option value="">Any status</option><option value="unwatched">Unwatched</option><option value="watched">Watched</option>
  </select></label>
  <label><input type="checkbox" name="owned"> In library only</label>
  <label><input type="checkbox" name="released"> Hide unreleased</label>
  <label><input type="checkbox" name="roles"> Hide self &amp; archive footage</label>
  <button type="button">Reset filters</button>`;
 tabs.replaceWith(bar,filters);
 bar.prepend(tabs);
 const toggle=bar.querySelector('button.header-button'),count=toggle.querySelector('b');
 const order=bar.querySelector('select'),fields=filters.querySelectorAll('select,input');
 const defaults=['prominence','newest'];
 const orders=defaults.map(sort=>({sort,ranks:new Map()}));
 let current=orders[0];
 // Use Collection sorts for mixed credits and Director sorts for movies.
 // The profile editor can hide its movie options independently of this view.
 const movieOnly=[];
 for(const option of document.querySelectorAll('#browseDefaultsForm [name=sort] option')){
  const copy=new Option(option.text,option.value);
  if(option.hasAttribute('data-movie-sort'))movieOnly.push(copy);
  order.add(copy);
 }
 const reshuffle=new Option('Shuffle again','reshuffle');
 order.onchange=()=>{
  current.sort=order.value==='reshuffle'?'random':order.value;
  current.ranks.clear();
  draw();
 };
 toggle.onclick=()=>{
  filters.hidden=!filters.hidden;
  toggle.setAttribute('aria-expanded',String(!filters.hidden));
 };
 filters.onchange=()=>draw();
 filters.querySelector('button').onclick=()=>{
  for(const field of fields){
   if(field.type==='checkbox')field.checked=false;
   else field.value='';
  }
  draw();
 };
 return index=>{
  current=orders[index];
  const values=Object.fromEntries([...fields].map(f=>[f.name,f.type==='checkbox'?f.checked:f.value]));
  for(const option of movieOnly)option.disabled=option.hidden=values.media!=='movie';
  if(movieOnly.some(o=>o.disabled&&o.value===current.sort))current.sort=defaults[index];
  if(current.sort==='random'){
   if(!reshuffle.parentNode)order.add(reshuffle);
  }else reshuffle.remove();
  order.value=current.sort;
  const active=Object.values(values).filter(Boolean).length;
  count.hidden=!active;count.textContent=active||'';
  return {...values,...current,featured:index===0};
 };
}
