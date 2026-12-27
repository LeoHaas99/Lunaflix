import {titleInfo} from './title-info.js';
import {filmSearchURL} from './director-filmography.js';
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
export function discovery({api,esc,toast,detail,open,button,library,groups,showMissingDetails,poster}){
 const watchlist=()=>library().experience?.watchlist||[];
 const owns=entry=>available(entry,groups(),library().artwork);
 const fresh=f=>f.addedAt>Date.now()-14*86400000&&!library().states[f.id]?.watched;
 function jump(g){
  if($('#missingMovieDialog').open)$('#missingMovieDialog').close();
  detail(g.id);
 }
 function toggle(container,entry,refresh){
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
   update();refresh?.();
   if(!refresh&&container.closest('dialog'))$('#insightBody').firstChild?.dispatchEvent(new Event('redisplay'));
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
 function renderTitles(container,entries,refresh,match,choose){
  container.className='discovery-grid';
  container.replaceChildren();
  if(!entries.length)container.innerHTML='<p class="empty-report">No titles here.</p>';
  const chunk=84;
  let offset=0;
  function page(){
   container.querySelector('.more-titles')?.remove();
   for(const e of entries.slice(offset,offset+chunk)){
    const g=owns(e),status=bucket(e,g);
    const tile=document.createElement('article');
    const year=e.releaseDate?.slice(0,4)||e.year;
    const title=g||{id:'listed-'+identity(e),title:e.title,year,kind:e.media==='tv'?'series':'movie',missing:true,art:e,directors:[]};
    const select=button(tile,'',()=>{
     if(g)return jump(g);
     if(!e.tmdbId&&e.uri){tile.querySelector('.source-link')?.click();return;}
     showMissingDetails(title,false,null);
    });
    select.className='discovery-tile';
    const subtitle=[year,e.media==='tv'?'TV':'',status==='Missing'?'Not in library':status==='Available'?'In library':status].filter(Boolean).join(' · ');
    select.setAttribute('aria-label',[e.title,subtitle,e.role].filter(Boolean).join(' · '));
    select.innerHTML=poster(title,!g)+'<strong>'+esc(e.title)+'</strong><small>'+esc(subtitle)+'</small>';
    if(e.role){const role=document.createElement('small');role.textContent=e.role;role.className='credit-role';select.append(role);}
    const actions=document.createElement('div');actions.className='discovery-actions';tile.append(actions);
    if(!g){
     const search=document.createElement('a');
     search.href=filmSearchURL(e.title,year);search.target='_blank';search.rel='noopener noreferrer';search.className='film-search';
     search.textContent='Pirate Bay ↗';search.title='Search The Pirate Bay for '+e.title;search.setAttribute('aria-label',search.title);
     actions.append(search);
    }
    if(e.uri&&!e.tmdbId&&!g){
     if(match)button(actions,'Match title',()=>match(e));
     const source=document.createElement('a');source.href=e.uri;source.textContent='Letterboxd ↗';source.target='_blank';
     source.rel='noopener noreferrer';source.className='source-link';actions.append(source);
    }
    if(choose)button(actions,'Use this match',()=>choose(e));
    else toggle(actions,e,refresh);
    container.append(tile);
   }
   offset+=chunk;
   if(offset<entries.length)button(container,'Show more',page).classList.add('more-titles');
  }
  page();
 }
 function showList(filter='All'){
  const root=open('Watchlist');
  root.innerHTML='<div class="library-filters"><div class="report-filters"></div><input type="search" placeholder="Filter watchlist" aria-label="Filter watchlist"></div><section></section>'+
   '<details class="find-watch"><summary>Add a title from TMDB</summary><form class="discover-search"><select aria-label="Search type"><option value="movie">Movies</option><option value="tv">TV shows</option></select><input type="search" placeholder="Find a title on TMDB" aria-label="Find a title on TMDB" required><button class="primary">Search</button></form><p role="status"></p><section></section></details>';
  const form=root.querySelector('form'),results=root.querySelector('section'),find=root.querySelector('.find-watch'),note=find.querySelector('p'),query=root.querySelector('input');
  root.firstChild.after(find);
  let current=filter,revision=0,matching;
  const profile=library().profile.id,summary=find.querySelector('summary');
  const resetSearch=()=>{
   revision++;matching=null;summary.textContent='Add a title from TMDB';
   note.textContent='';find.querySelector('section').replaceChildren();
  };
  find.ontoggle=()=>{if(!find.open&&matching)resetSearch();};
  function match(entry){
   resetSearch();
   matching=entry;summary.textContent='Match '+entry.title+(entry.year?' ('+entry.year+')':'');
   find.open=true;
   form.querySelector('input').value=entry.title;form.querySelector('select').value='movie';
   find.scrollIntoView({block:'start'});form.querySelector('input').focus();
   form.requestSubmit();
  }
  async function choose(entry){
   if(!matching)return;
   const list=await api('watchlist',{profile,replaceKey:matching.key,tmdbId:entry.tmdbId,media:entry.media});
   if(!root.isConnected||profile!==library().profile.id)return;
   library().experience.watchlist=list;
   find.open=false;resetSearch();form.reset();draw();
   toast('Matched '+entry.title+'.');summary.focus();
  }
  const tabs=['All','Available','Missing','Upcoming'].map(label=>button(root.querySelector('.report-filters'),label,()=>draw(label)));
  function draw(value=current){
   current=value;
   const list=watchlist().filter(e=>e.title.toLowerCase().includes(query.value.trim().toLowerCase()));
   const includes=(e,name)=>name==='All'||bucket(e,owns(e))===name;
   const entries=list.filter(e=>includes(e,value));
   for(const [i,name] of ['All','Available','Missing','Upcoming'].entries()){
    tabs[i].textContent=(name==='Missing'?'Not in library':name==='Available'?'In library':name)+' · '+list.filter(e=>includes(e,name)).length;
    tabs[i].setAttribute('aria-pressed',String(name===current));
   }
   renderTitles(results,entries,()=>draw(),match);
   if(!list.length&&!watchlist().length)results.firstChild.textContent='Use + Watchlist on a title or find a film on TMDB.';
  }
  query.oninput=()=>draw();
  form.onsubmit=async e=>{
   e.preventDefault();const id=++revision;
   note.textContent='Searching TMDB…';
   try{
    const entries=await api('search',{query:form.querySelector('input').value,media:form.querySelector('select').value});
    if(!root.isConnected||revision!==id)return;
    note.textContent=entries.length+' results';
    renderTitles(find.querySelector('section'),entries,()=>draw(),null,matching?choose:null);
   }catch(e){if(id===revision)note.textContent=e.message;}
  };
  root.addEventListener('redisplay',()=>draw());
  watchImport(root,draw);
  draw();
 }
 function watchImport(root,draw){
  const box=document.createElement('details');box.className='diary-import watch-import';
  box.innerHTML='<summary>Import Letterboxd watchlist</summary><p class="report-note">Import watchlist.csv in its original order. Your existing saves stay on the list. Missing artwork is matched on TMDB once during import.</p><input type="file" accept=".csv,text/csv" aria-label="Watchlist CSV file"><textarea rows="3" aria-label="Paste watchlist CSV" placeholder="Paste CSV including the header row" spellcheck="false"></textarea><div class="report-filters"></div><p role="status"></p>';
  root.append(box);
  const file=box.querySelector('input'),text=box.querySelector('textarea'),status=box.lastChild,buttons=box.querySelector('.report-filters'),profile=library().profile.id;
  const preview=button(buttons,'Preview watchlist',()=>submit(false)),save=button(buttons,'Save watchlist for '+library().profile.name,()=>submit(true));
  save.hidden=true;
  file.onchange=()=>{text.value='';save.hidden=true;};
  text.oninput=()=>{file.value='';save.hidden=true;};
  const current=()=>root.isConnected&&library().profile.id===profile;
  async function submit(apply){
   const upload=file.files[0];
   for(const el of [text,file,save,preview])el.disabled=true;
   try{
    if(upload&&upload.size>1048576)throw Error('Choose watchlist.csv up to 1 MB.');
    const csv=upload?await upload.text():text.value;
    if(!current())return;
    const {total,added,lookups}=await api('watch-import',{profile,csv,save:apply});
    if(!current())return;
    status.textContent=added+' new · '+total+' titles in the combined watchlist · '+lookups.length+' titles to match';
    save.hidden=apply||!added;
    if(!apply)return;
    text.value='';file.value='';
    const refresh=async()=>{
     const {list}=await api('watch-items');
     if(current()){library().experience.watchlist=list;draw();news(!$('#libraryNews').hidden);}
     return list.length;
    };
    await refresh();
    let index=0;
    for(const key of lookups){
     if(!current())return;
     status.textContent='Watchlist saved · Checking artwork '+(++index)+' of '+lookups.length;
     const match=await api('watch-match',{profile,key});
     if(match.paused)break;
     if(index%12===0)await refresh();
    }
    status.textContent='Saved '+await refresh()+' titles for '+library().profile.name+'.';
   }catch(e){status.textContent=e.message;save.hidden=true;}
   finally{for(const el of [text,file,save,preview])el.disabled=false;}
  }
 }
 $('#openWatchlist').onclick=()=>showList();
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
  const root=open(person.name,'Actor collection',from);
  root.textContent='Loading credits…';
  const {titles}=await api('actor',{id:person.id}).catch(()=>({}));
  if(!root.isConnected)return;
  if(!titles){root.textContent='Credits unavailable. Try again when TMDB is connected.';return;}
  root.innerHTML='<div class="library-filters"><div class="report-filters"></div><div class="report-filters"><select aria-label="Credit type"><option value="acting">Acting roles</option><option value="self">As themselves</option><option value="all">All appearances</option></select><select aria-label="Format"><option value="all">Movies & TV</option><option value="movie">Movies</option><option value="tv">TV shows</option></select><input type="search" aria-label="Search credits" placeholder="Film or role"></div></div><section></section>';
  const results=root.lastChild,tabs=root.querySelector('.report-filters'),[role,format]=root.querySelectorAll('select'),query=root.querySelector('input');
  if(!titles.some(e=>!e.appearance))role.value='all';
  let active=0;
  const labels=['Highlights','In library','Not in library','All credits'];
  const buttons=labels.map((name,i)=>button(tabs,name,()=>{active=i;draw();}));
  function draw(){
   const term=query.value.trim().toLowerCase();
   const list=titles.filter(t=>(role.value==='all'||!!t.appearance===(role.value==='self'))&&
    (format.value==='all'||(t.media||'movie')===format.value)&&[t.title,t.originalTitle,t.role].some(s=>s?.toLowerCase().includes(term)));
   const local=list.filter(owns),missing=list.filter(t=>!owns(t)),sets=[highlights(list),local,missing,list];
   for(const [i,b] of buttons.entries()){
    b.textContent=i===0?labels[i]:labels[i]+' · '+sets[i].length;b.setAttribute('aria-pressed',String(i===active));
   }
   renderTitles(results,sets[active]);
  }
  root.addEventListener('redisplay',draw);
  query.oninput=()=>{if(!active&&query.value.trim())active=3;draw();};
  role.onchange=format.onchange=draw;
  draw();
  if(document.activeElement===$('#insightBack'))buttons[active].focus({preventScroll:true});
 }
 const attachTitle=titleInfo({api,esc,button,watch,actor,image});
 return {watch,attachTitle,news,fresh};
}
