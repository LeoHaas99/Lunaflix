import {titleInfo} from './title-info.js';
import {missingTitle} from './director-filmography.js';
import {localAirDate} from './collection-seasons.js';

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
// Prefer prominent roles in released films. Narrowing to TV or choosing
// a performer with only TV credits uses the same rule for shows.
export function highlights(titles,today=localAirDate()){
 const released=titles.filter(t=>t.releaseDate&&t.releaseDate<=today);
 const films=released.filter(t=>t.media!=='tv');
 const ranked=films.length?films:released.length?released:titles;
 return [...ranked].sort((a,b)=>(b.prominence||0)-(a.prominence||0)).slice(0,14);
}
export function discovery({api,esc,toast,detail,open,button,library,groups,renderCatalogue}){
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
   if(!$('#libraryNews').hidden)news(true);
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
 function renderTitles(container,entries){
  const titles=entries.map(entry=>{
   const title=owns(entry)||missingTitle(entry,entry.media==='tv'?'series':'movie');
   return entry.role?{...title,role:entry.role}:title;
  });
  renderCatalogue(container,titles);
 }
 function shelf(root,titles,labels,filter){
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
  function draw(){
   const term=query.value.trim().toLowerCase();
   const list=titles().filter(t=>!term||[t.title,t.originalTitle,t.role].some(s=>s?.toLowerCase().includes(term)));
   const entries=filter(list,current);
   controls.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===current)));
   $('#insightKicker').textContent=entries.length+(entries.length===1?' title':' titles');
   renderTitles(results,entries);
   results.scrollTop=0;
  }
  query.oninput=draw;
  root.addEventListener('redisplay',draw);
  draw();
 }
 $('#openWatchlist').onclick=()=>{
  const root=open('Watchlist');
  const statuses=['All','Available','Missing','Upcoming'];
  shelf(root,watchlist,['All','In library','Not in library','Upcoming'],(list,i)=>
   i?list.filter(t=>bucket(t,owns(t))===statuses[i]):list);
 };
 function news(show){
  const bar=$('#libraryNews');
  const arrived=show?watchlist().filter(e=>e.missingWhenSaved&&owns(e)&&!library().states[owns(e).id]?.watched):[];
  const active=show?groups().filter(g=>g.kind==='series'&&g.files.some(f=>fresh(f))&&g.files.some(f=>library().playback?.positions?.[f.id]||library().states[f.id]?.watched)):[];
  bar.hidden=!arrived.length&&!active.length;
  if(bar.hidden)return;
  const signature=JSON.stringify([library().profile.id,arrived.map(identity),active.map(g=>g.id)]);
  if(bar.dataset.signature===signature)return;
  bar.dataset.signature=signature;bar.replaceChildren();
  for(const entry of arrived.slice(0,3))button(bar,'Now available · '+entry.title,()=>jump(owns(entry)));
  for(const g of active.slice(0,3))button(bar,'New episodes · '+g.title,()=>jump(g));
 }
 async function actor(person,from){
  const root=open(person.name,'',from);
  root.textContent='Loading credits…';
  const {titles}=await api('actor',{id:person.id}).catch(()=>({}));
  if(!root.isConnected)return;
  if(!titles){root.textContent='Credits unavailable. Try again when TMDB is connected.';return;}
  shelf(root,()=>titles,['Highlights','All'],(list,i)=>{
   if(i===1)return list;
   const roles=list.filter(t=>!t.appearance);
   return highlights(roles.length?roles:list);
  });
 }
 const attachTitle=titleInfo({api,esc,button,watch,actor,image});
 return {watch,attachTitle,news,fresh};
}
