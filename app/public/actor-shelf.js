import {localAirDate} from './collection-seasons.js';
import {sortCatalogue} from './release-dates.js';
import {defaultFilmography,actorSortView,validActorSort} from './browse-defaults.js';

const prominent=(a,b)=>(b.prominence||0)-(a.prominence||0);
const isMovie=entry=>entry.media!=='tv';

// Prefer released films. A TV filter or a performer with only TV credits
// uses the same ranking for shows.
export function highlights(titles,today=localAirDate()){
 const released=titles.filter(t=>t.releaseDate&&t.releaseDate<=today);
 const films=released.filter(isMovie);
 const ranked=films.length?films:released.length?released:titles;
 return [...ranked].sort(prominent).slice(0,14);
}

function topRoles(list,today){
 const acting=list.filter(t=>!t.appearance);
 return highlights(acting.length?acting:list,today);
}

export function actorSelection(credits,options,titleFor,watched,today=localAirDate()){
 const {featured,media,features:featuresOnly,status,owned,released,roles,sort,ranks}=options;
 const matches=new Map(),dates={};
 for(const entry of credits){
  if(media&&(entry.media||'movie')!==media)continue;
  if(featuresOnly&&isMovie(entry)&&entry.feature===false)continue;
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
 let list=[...matches.keys()],checks=[],unverified=false;
 if(featuresOnly){
  // Only check credits that could still make this tab. As shorts drop out
  // of Highlights, the next highest ranked roles take their places.
  unverified=list.some(t=>isMovie(t)&&t.feature===null);
  const candidates=list.filter(t=>!isMovie(t)||t.feature!==null);
  checks=(featured?topRoles(candidates,today):candidates).filter(t=>isMovie(t)&&t.feature===undefined).slice(0,4);
  list=candidates.filter(t=>!isMovie(t)||t.feature===true);
 }
 // Choose the highlights before ordering them. Oldest first should reorder
 // the same fourteen roles, not turn them into the actor's earliest credits.
 if(featured)list=topRoles(list,today);
 if(sort==='prominence'&&!featured)list.sort(prominent);
 const titles=list.map(t=>matches.get(t));
 return {titles:sort==='prominence'?titles:sortCatalogue(titles,dates,sort,ranks),checks,unverified};
}

export function actorFilterCount(filters,defaults){
 return Object.keys(filters).filter(key=>
  filters[key]!==defaults[key]&&(key!=='features'||filters.media!=='tv')
 ).length;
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
  <label class="select-control"><select name="media" aria-label="Title type"></select></label>
  <label class="select-control"><select name="status" aria-label="Watched status">
   <option value="">Any status</option><option value="unwatched">Unwatched</option><option value="watched">Watched</option>
  </select></label>
  <label><input type="checkbox" name="owned"> In library only</label>
  <label><input type="checkbox" name="released"> Hide unreleased</label>
  <label title="Exclude shorts, TV movies and short-film collections. TV shows are unaffected."><input type="checkbox" name="features"> Feature films only</label>
  <label><input type="checkbox" name="roles"> Hide self &amp; archive footage</label>
  <button type="button" aria-label="Reset filters">Reset</button>`;
 filters.querySelector('[name=media]').innerHTML=document.querySelector('#browseDefaultsForm [name=actorMedia]').innerHTML;
 tabs.replaceWith(bar,filters);
 bar.prepend(tabs);
 const toggle=bar.querySelector('button.header-button'),count=toggle.querySelector('b');
 const order=bar.querySelector('select'),fields=filters.querySelectorAll('select,input');
 const featureField=filters.querySelector('[name=features]').parentElement;
 const keys=['highlightsSort','allSort'];
 let saved,orders,current;
 function apply(defaults){
  saved=defaults;
  orders=keys.map(key=>({sort:saved[key],ranks:new Map()}));
  for(const field of fields){
   if(field.type==='checkbox')field.checked=saved[field.name];
   else field.value=saved[field.name];
  }
 }
 // Actor highlights use Top roles. Keep the shelf-only vote order out of this list.
 // The profile editor can hide its movie options independently of this view.
 const movieOnly=[];
 for(const option of document.querySelectorAll('#browseDefaultsForm [name=sort] option:not([data-shelf-sort])')){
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
 filters.querySelector('button').onclick=()=>{apply(saved);draw();};
 function read(index){
  current=orders[index];
  const values=Object.fromEntries([...fields].map(f=>[f.name,f.type==='checkbox'?f.checked:f.value]));
  featureField.hidden=values.media==='tv';
  if(featureField.hidden)values.features=false;
  for(const option of movieOnly)option.disabled=option.hidden=actorSortView(values.media)!=='titles';
  if(!validActorSort(current.sort,values.media))current.sort=defaultFilmography[keys[index]];
  if(current.sort==='random'){
   if(!reshuffle.parentNode)order.add(reshuffle);
  }else reshuffle.remove();
  order.value=current.sort;
  const changed=actorFilterCount(values,saved);
  count.hidden=!changed;count.textContent=changed||'';
  return {...values,...current,featured:index===0};
 }
 return {apply,read};
}
