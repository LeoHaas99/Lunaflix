import {titleInfo} from './title-info.js';
import {missingTitle} from './director-filmography.js';
import {localAirDate} from './collection-seasons.js';
import {actorControls,actorSelection} from './actor-shelf.js';
import {searchKey} from './search.js';
import {shelfReturn} from './library-pages.js';
import {runtimeSort} from './release-dates.js';
import {watchlistFilters} from './browse-defaults.js';

const $=s=>document.querySelector(s);
const image=url=>typeof url==='string'&&/^([/]artwork[/]|https:\/\/image\.tmdb\.org\/t\/p\/)/.test(url);
const mediaOf=g=>g.kind==='series'?'tv':'movie';
const identity=entry=>entry.key||(entry.media||'movie')+':'+entry.tmdbId;
export function available(entry,groups,artwork){
 return groups.find(g=>g.id===entry.groupId||entry.tmdbId&&mediaOf(g)===(entry.media||'movie')&&artwork[g.id]?.tmdbId===entry.tmdbId);
}
export function bucket(entry,owned,today=localAirDate()){
 return owned?'Available':entry.releaseDate>today?'Upcoming':'Missing';
}
export {highlights} from './actor-shelf.js';
export function discovery({api,esc,toast,detail,open,button,library,groups,renderCatalogue,watched,browseDefaults}){
 const watchlist=()=>library().experience?.watchlist||[];
 const owns=entry=>available(entry,groups(),library().artwork);
 const fresh=f=>f.addedAt>Date.now()-14*86400000&&!library().states[f.id]?.watched;
 function jump(g){
  if($('#missingMovieDialog').open)$('#missingMovieDialog').close();
  detail(g.id);
 }
 function toggle(container,entry){
  const saved=()=>watchlist().find(w=>identity(w)===identity(entry)||entry.groupId&&w.groupId===entry.groupId);
  const update=()=>{
   const active=!!saved();
   b.textContent=active?'✓ Watchlist':'+ Watchlist';
   b.setAttribute('aria-pressed',String(active));
   b.title=active?'Remove from watchlist':'Add to watchlist';
  };
  const b=button(container,'',async()=>{
   const before=saved(),lib=library();
   const list=await api('watchlist',{remove:!!before,key:before?.key,tmdbId:entry.tmdbId,media:entry.media,id:entry.groupId});
   if(lib.profile.id!==library().profile.id)return;
   library().experience.watchlist=list;
   update();
   if($('#insights').dataset.page==='watchlist')$('#insightBody').firstChild?.dispatchEvent(new Event('redisplay'));
   toast(before?'Removed from watchlist.':'Added to watchlist.');
  });
  b.classList.add('watch-toggle');
  update();
 }
 function watch(container,g){
  const meta=g.art||library().artwork[g.id]||{};
  const media=mediaOf(g),tmdbId=meta.tmdbId;
  if(g.missing&&!tmdbId)return;
  toggle(container,{media,tmdbId,groupId:g.missing?undefined:g.id,key:tmdbId?media+':'+tmdbId:'local:'+g.id});
 }
 function titleFor(entry){
  const title=owns(entry)||missingTitle(entry,entry.media==='tv'?'series':'movie');
  return entry.role?{...title,role:entry.role}:title;
 }
 function shelf(root,titles,labels,select,toolbar){
  const query=$('#shelfSearch'),tabs=document.createElement('div'),results=document.createElement('section');
  tabs.className='watch-switch shelf-switch';
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','View titles');
  results.className='shelf-results';
  root.replaceChildren(tabs,results);
  let current=0;
  const controls=labels.map((name,i)=>{
   const tab=button(tabs,name,()=>{current=i;draw();});
   tab.classList.remove('secondary');
   return tab;
  });
  const options=toolbar?.(tabs,draw);
  let states,sort,saved;
  function applyDefaults(){
   const defaults=browseDefaults(),next=options?defaults.filmography:defaults.watchlistFilter;
   if(JSON.stringify(next)===JSON.stringify(saved))return false;
   saved=next;
   current=options?Number(next.tab==='all'):watchlistFilters.indexOf(next);
   options?.apply(next);
   return true;
  }
  function draw(preserve=false){
   states=library().states;
   const term=searchKey(query.value.trim());
   const list=titles().filter(t=>!term||[t.title,t.originalTitle,t.role].some(s=>s&&searchKey(s).includes(term)));
   const settings=options?.read(current);
   sort=settings?.sort;
   const {titles:entries,notice}=select(list,current,settings,()=>draw(true));
   controls.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===current)));
   $('#insightKicker').textContent=entries.length+(entries.length===1?' title':' titles');
   const top=preserve?results.scrollTop:0;
   const restore=preserve?shelfReturn(document.activeElement):null;
   renderCatalogue(results,entries,sort);
   if(notice){
    const note=document.createElement('p');
    note.className='report-note';note.setAttribute('role','status');note.textContent=notice;
    if(entries.length)results.append(note);
    else results.replaceChildren(note);
   }
   results.scrollTop=top;
   restore?.()?.focus({preventScroll:true});
  }
  query.oninput=()=>draw();
  root.addEventListener('redisplay',()=>draw());
  root.addEventListener('librarychange',e=>{
   if(applyDefaults())draw();
   else if(states!==library().states||e.detail==='durations'&&runtimeSort(sort))draw(true);
  });
  applyDefaults();
  draw();
 }
 $('#openWatchlist').onclick=()=>{
  const root=open('Watchlist');
  const statuses=['All','Available','Missing','Upcoming'];
  shelf(root,watchlist,['All','In library','Not in library','Upcoming'],(list,i)=>({
   titles:(i?list.filter(t=>bucket(t,owns(t))===statuses[i]):list).map(titleFor)}));
 };
 function news(show){
  const bar=$('#libraryNews');
  const active=show?groups().filter(g=>g.kind==='series'&&g.files.some(f=>fresh(f))&&g.files.some(f=>library().playback?.positions?.[f.id]||library().states[f.id]?.watched)):[];
  bar.hidden=!active.length;
  if(bar.hidden)return;
  const signature=JSON.stringify([library().profile.id,active.map(g=>g.id)]);
  if(bar.dataset.signature===signature)return;
  bar.dataset.signature=signature;bar.replaceChildren();
  for(const g of active.slice(0,3))button(bar,'New episodes · '+g.title,()=>jump(g));
 }
 async function actor(person,from){
  const root=open(person.name,'',from);
  root.textContent='Loading credits…';
  const {titles}=await api('actor',{id:person.id}).catch(()=>({}));
  if(!root.isConnected)return;
  if(!titles){root.textContent='Credits unavailable. Try again when TMDB is connected.';return;}
  let source;
  const cards=new Map();
  function resolve(entry){
   if(source!==groups()){source=groups();cards.clear();}
   if(!cards.has(entry))cards.set(entry,titleFor(entry));
   return cards.get(entry);
  }
  let checking=false;
  async function checkFeatures(batch,redraw){
   checking=true;
   const ids=batch.map(t=>t.tmdbId);
   const {features}=await api('actor-features',{id:person.id,ids}).catch(()=>({}));
   batch.forEach((t,i)=>{t.feature=features?.[i]??null;});
   // Stop after a failed batch. Reopening the actor retries unavailable details.
   if(batch.every(t=>t.feature===null)){
    for(const t of titles)if(t.feature===undefined)t.feature=null;
   }
   checking=false;
   if(root.isConnected)redraw();
   else root.addEventListener('librarychange',redraw,{once:true});
  }
  function select(list,i,options,redraw){
   const {titles,checks,unverified}=actorSelection(list,options,resolve,watched);
   if(checks.length&&!checking)checkFeatures(checks,redraw);
   const notice=checks.length?'Checking feature films…':unverified?'Some films could not be verified.':null;
   return {titles,notice};
  }
  shelf(root,()=>titles,['Highlights','All'],select,actorControls);
 }
 function refreshShelf(change){
  const page=$('#insights');
  if(!page.hidden&&['actor','watchlist'].includes(page.dataset.page))$('#insightBody').firstChild?.dispatchEvent(new CustomEvent('librarychange',{detail:change}));
 }
 const attachTitle=titleInfo({api,esc,button,watch,actor,image});
 return {watch,attachTitle,news,fresh,refreshShelf};
}
