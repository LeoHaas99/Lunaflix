import {glyph} from './avatar-presets.js';
import {searchKey} from './search.js';
import {continueOnPhone as continueFor} from './continue.js';
import {movieRuntime} from './phone-movies.js';
import {createShelfVotes,renderSearchLinks,missingTitle} from './director-filmography.js';
import {directorNameParts,directorNameOrder} from './director-names.js';
import {connectCategories,categoryTitles,addMovieLogo,connectCardLogos} from './home-categories.js';
import {initialFilters,filterLibrary,isWatched,playbackTarget,savedEntry,browseControls,effectiveFilters,rememberedFilters,resumeSorts} from './phone-library.js';

const $=id=>document.getElementById(id);
const count=(n,word='title')=>n+' '+word+(n===1?'':'s');
const names={favorites:'Favorites',search:'Search',recent:'Recently Added',continue:'Continue Watching',movie:'Movies',series:'TV Shows',director:'Directors',collection:'Collections'};
const directory=view=>view==='director'||view==='collection';
const resultCount=({titles,shelves},view)=>count(titles.length+shelves.length,directory(view)?view:shelves.length?'result':'title');

function el(tag,cls,text){
 const node=document.createElement(tag);
 if(cls)node.className=cls;
 if(text!=null)node.textContent=text;
 return node;
}
function image(src,cls){
 const img=el('img',cls);
 img.alt='';img.loading='lazy';img.decoding='async';
 img.onerror=()=>img.remove();
 img.src=src;
 return img;
}
function progress(entry){
 const bar=el('progress');
 bar.max=entry.duration;bar.value=entry.position;
 bar.setAttribute('aria-label','Playback progress');
 return bar;
}
function chip(icon){
 const badge=el('span','badge');
 badge.append(glyph(icon));
 return badge;
}

export function phoneBrowse({openGroup,openRelated,change,downloads,notify,loadCategories,loadLogos,loadRecommendations,loadVotes}){
 const cardLogos=connectCardLogos(loadLogos);
 const readVotes=createShelfVotes(loadVotes,()=>{if(screen?.filters.sort==='highlights')draw(true);});
 const search=$('search'),grid=$('grid'),form=$('filter-form'),dialog=$('filter-dialog');
 const fields=form.elements,order=$('order'),section=$('section');
 const tabs={status:$('watch'),source:$('collection-tabs'),kind:$('continue-tabs')};
 const kindOptions=Array.from(fields.kind.options);
 const favoriteKinds=[new Option('All favorites',''),...kindOptions.slice(1),new Option('Directors','director'),new Option('Collections','collection')];
 const screens=new Map();
 const categoriesBar=$('browse-categories'),startPanel=$('browse-start');
 let browseView='all',spotlights=[],favoritePortrait=false,swipe;
 let library,history,conversion,screen,parent,featured,choices=[],items=[],viewer,portrait=false,linkedCollections=false;
 for(const node of document.querySelectorAll('[data-glyph]'))node.prepend(glyph(node.dataset.glyph));
 function favorite(button,target){
  const saved=savedEntry(target,history);
  button.setAttribute('aria-pressed',String(!!saved));
  button.setAttribute('aria-label',saved?'Remove from favorites':'Add to favorites');
  button.onclick=()=>change(button,{type:target.type,id:saved?.id||target.id,starred:!saved},'/api/favorites');
 }
 const menu=$('title-menu');
 menu.querySelector('.close').onclick=()=>menu.close();
 function quickMenu(group){
  const entry=playbackTarget(group,history,conversion),file=entry?.file||group.files[0];
  const movie=group.kind==='movie',seen=isWatched(group,history),starred=savedEntry(group,history);
  const cover=$('menu-poster');
  cover.hidden=!group.poster;
  cover.onerror=()=>{cover.hidden=true;};
  if(group.poster)cover.src=group.poster;
  $('menu-title').textContent=group.title;
  $('menu-meta').textContent=[group.year,movie?movieRuntime(file.duration):count(group.files.length,'episode'),
   movie?(file.edition||file.formatLabel):file.episode!=null&&(file.season!=null?'S'+file.season+' ':'')+'E'+file.episode].filter(Boolean).join(' · ');
  const options=$('menu-options');
  options.replaceChildren();
  function action(icon,text,run){
   const button=el('button','',text);
   button.prepend(glyph(icon));
   button.onclick=()=>{menu.close();run();};
   options.append(button);
  }
  if(entry)action('play',entry.inProgress?'Resume':entry.nextUp?'Play next episode':seen?'Replay':'Play',()=>openGroup(group.files,file));
  action('info','More info',()=>openGroup(group.files));
  if(downloads)downloads.quickAction(action,group.files,file);
  action('heart',starred?'Remove from favorites':'Add to favorites',()=>change(null,
   {type:group.type,id:starred?.id||group.id,starred:!starred},'/api/favorites'));
  action('check',seen?'Mark unwatched':'Mark watched',()=>change(null,{action:'watched',id:group.id,watched:!seen}));
  menu.showModal();menu.scrollTop=0;
 }
 function withActions(card,group){
  const wrap=el('article','title-tile'),more=el('button','tile-actions');
  more.setAttribute('aria-label','Actions for '+group.title);
  more.setAttribute('aria-haspopup','dialog');
  more.append(glyph('more'));
  more.onclick=()=>quickMenu(group);
  card.oncontextmenu=event=>{event.preventDefault();quickMenu(group);};
  wrap.append(card,more);
  return wrap;
 }
 function poster(group){
  const card=el('button','card');
  const seen=isWatched(group,history);
  card.setAttribute('aria-label',[group.title,group.year,seen&&'Watched'].filter(Boolean).join(', '));
  const cover=el('span','cover');
  cover.append(el('span','fallback',group.title));
  if(group.poster)cover.append(image(group.poster));
  if(seen)cover.append(chip('eye'));
  const entry=continueFor(group,history.positions);
  if(entry?.inProgress&&entry.duration)cover.append(progress(entry));
  card.append(cover);
  card.onclick=()=>openGroup(group.files);
  return card;
 }
 function searchResult(group){
  const row=el('article','search-result'),open=el('button','search-title');
  const art=el('span','frame'),copy=el('span','result-copy');
  const src=group.backdrop||group.poster;
  if(src)art.append(image(src));
  const episode=screen.episodes?.get(group.id);
  const entry=episode?{file:episode}:playbackTarget(group,history,conversion);
  if(entry?.inProgress&&entry.duration)art.append(progress(entry));
  const info=episode?'S'+episode.season+' E'+episode.episode+(episode.episodeTitle?' · '+episode.episodeTitle:''):
   group.kind==='series'?count(group.files.length,'episode'):group.directors.slice(0,2).join(', ');
  const meta=[group.year,info,isWatched(group,history)&&'Watched'].filter(Boolean).join(' · ');
  copy.append(el('strong','',group.title),el('small','',meta));
  open.append(art,copy);
  open.onclick=()=>openGroup(group.files);
  row.append(open);
  if(entry){
   const play=el('button','quick-play');
   play.setAttribute('aria-label',(entry.inProgress?'Resume ':'Play ')+group.title);
   play.append(glyph('play'));
   play.onclick=()=>openGroup(group.files,entry.file);
   row.append(play);
  }
  return row;
 }
 function resumeCard(group){
  const entry=continueFor(group,history.positions),{file,position,duration,nextUp}=entry;
  const card=el('article','resume-card'),play=el('button','resume-play'),art=el('span','frame');
  const src=group.backdrop||group.poster;
  if(src)art.append(image(src));
  play.classList.add('landscape-tile');
  if(screen.view!=='home')cardLogos.show(art,group);
  if(!nextUp&&duration>0)art.append(progress(entry));
  const code=file.episode!=null?(file.season==null?'':'S'+file.season+' ')+'E'+file.episode:'';
  const left=nextUp?'Up next':duration>position?Math.ceil((duration-position)/60)+' min left':Math.floor(position/60)+' min in';
  const caption=[code,left].filter(Boolean).join(' · ');
  play.setAttribute('aria-label',group.title+', '+caption);
  const time=el('small','',caption);
  if(screen.view==='home'){
   const playIcon=el('span','resume-badge');
   playIcon.append(glyph('play'));
   art.append(playIcon);
   play.append(art,el('strong','resume-name',group.title),time);
  }else{
   time.prepend(glyph('play'));
   art.append(time);
   play.append(art);
  }
  play.onclick=()=>openGroup(group.files,file);
  const info=el('button','resume-info');
  info.append(glyph('info'));
  info.setAttribute('aria-label','Details for '+group.title);
  info.onclick=()=>openGroup(group.files);
  card.append(play,info);
  return card;
 }
 function shelfCard(shelf){
  const card=el('button','shelf '+shelf.type),art=el('span','montage');
  const scenes=[...new Set(shelf.titles.map(g=>g.backdrop||g.poster).filter(Boolean))].slice(0,3);
  for(const src of scenes)art.append(image(src));
  const title=el('strong','',shelf.name);
  if(shelf.type==='director'){
   const {prefix,family,suffix}=directorNameParts(shelf.name,library.directorFamilies);
   title.replaceChildren(prefix&&prefix+' ',el('b','',family),suffix&&' '+suffix);
  }
  card.append(art,title,el('small','',count(shelf.count,shelf.type==='director'?'movie':'title')));
  if(savedEntry(shelf,history))card.append(chip('heart'));
  card.onclick=()=>go('shelf',shelf);
  return card;
 }
 function rail(view,groups,make,cls=''){
  if(!groups.length)return;
  const row=el('section','rail'),heading=el('h2'),link=el('button','row-link',names[view]);
  link.append(glyph('arrow'));
  link.onclick=()=>go(view);
  heading.append(link);
  if(view==='continue'){
   const filters=screens.get('continue').filters;
   function picker(key,options,label){
    const wrap=el('label','sort-control'),select=el('select');
    select.setAttribute('aria-label',label);
    select.replaceChildren(...Object.entries(options).map(([id,name])=>new Option(name,id)));
    select.value=filters[key];
    select.onchange=()=>{filters[key]=select.value;draw(true);};
    if(key==='kind')wrap.append(select.selectedOptions[0].text,glyph('chevron'));
    else wrap.append(glyph('sort'));
    wrap.append(select);
    heading.append(wrap);
   }
   picker('kind',{'':'All',movie:'Movies',series:'TV Shows'},'Continue watching type');
   picker('sort',resumeSorts,'Sort continue watching');
  }
  const cards=el('div','scroll-row '+cls);
  cards.dataset.row=view;
  cards.append(...groups.slice(0,16).map(make));
  row.append(heading,cards);
  $('rails').append(row);
 }
 function results(filters=screen.filters){
  const request={...screen,filters,conversion};
  if(screen.view==='search'){
   const match=/\bs0*(\d+)\s*e0*(\d+)\b/i.exec(request.query);
   if(match)request.query=request.query.replace(match[0],'').trim();
   const found=filterLibrary(library,history,request,screen.ranks);
   const episodes=new Map();
   if(match){
    for(const g of found.titles){
     const file=g.files.find(f=>f.season===+match[1]&&f.episode===+match[2]&&(conversion||f.playable));
     if(file)episodes.set(g.id,file);
    }
    found.shelves=[];found.titles=found.titles.filter(g=>episodes.has(g.id));
   }
   if(filters===screen.filters)screen.episodes=episodes;
   const term=searchKey(request.query.trim());
   if(term&&filters.sort==='title'){
    const priority=g=>searchKey(g.title)===term?2:searchKey(g.title).startsWith(term)?1:0;
    found.titles.sort((a,b)=>priority(b)-priority(a));
   }
   return found;
  }
  return filterLibrary(library,history,request,screen.ranks);
 }
 function homeList(view){
  if(view==='continue'){
   if(!screens.has(view))screens.set(view,{view,query:'',filters:defaults(view),ranks:new Map()});
   const {kind,sort}=screens.get(view).filters;
   const filters={...defaults(view),kind,sort};
   const result=filterLibrary(library,history,{view,filters,conversion},screen.ranks);
   if(!kind||result.titles.length)return result;
   // Keep the selector reachable even when the last movie or show finishes.
   screens.get(view).filters.kind='';
   return filterLibrary(library,history,{view,filters:{...filters,kind:''},conversion},screen.ranks);
  }
  return filterLibrary(library,history,{view,filters:defaults(view),conversion},screen.ranks);
 }
 function feature(group){
  featured=group;
  $('feature').hidden=!group;
  $('surprise').hidden=choices.length<2;
  if(!group)return;
  const art=$('feature-art'),src=group.backdrop||group.poster;
  art.hidden=!src;
  if(src&&art.getAttribute('src')!==src){
   art.onerror=()=>{art.hidden=true;};
   art.src=src;
   if(!matchMedia('(prefers-reduced-motion: reduce)').matches)art.animate([{opacity:0},{opacity:1}],{duration:340});
  }
  const entry=playbackTarget(group,history,conversion),file=entry?.file||group.files[0];
  $('feature-title').textContent=group.title;
  $('feature-kicker').textContent=entry?.inProgress?'Continue watching':entry?.nextUp?'Up next':group.kind==='series'?'Featured series':'Featured movie';
  downloads?.feature(group.files,file);
  const meta=group.kind==='series'?['TV Show',group.year,count(new Set(group.files.map(f=>f.season)).size,'season')]:
   [group.year,movieRuntime(file.duration),group.directors.length<=2?group.directors.join(', '):count(group.directors.length,'director')];
  $('feature-meta').textContent=meta.filter(Boolean).join('  ·  ')||'Movie';
  $('feature-play').hidden=!entry;
  const play=entry?.inProgress?'Resume':entry?.nextUp?'Up next':'Play';
  $('feature-play').replaceChildren(glyph('play'),play);
  $('feature-play').onclick=()=>openGroup(group.files,file);
  $('feature-info').onclick=()=>openGroup(group.files);
  const pager=$('feature-pager');
  pager.hidden=spotlights.length<2;
  pager.replaceChildren(...spotlights.map((g,i)=>{
   const b=el('button');
   b.setAttribute('aria-label','Show '+g.title);
   b.setAttribute('aria-pressed',String(g===group));
   b.onclick=()=>feature(spotlights[i]);
   return b;
  }));
 }
 $('surprise').onclick=()=>{
  const pool=choices.filter(g=>g!==featured);
  const next=pool[Math.floor(Math.random()*pool.length)];
  if(!next)return;
  if(!spotlights.includes(next))spotlights=[next,...spotlights.slice(0,4)];
  feature(next);
 };
 $('feature').addEventListener('touchstart',e=>{
  swipe=e.touches.length===1?e.touches[0]:null;
 },{passive:true});
 $('feature').addEventListener('touchend',e=>{
  if(!swipe||spotlights.length<2)return;
  const end=e.changedTouches[0],dx=end.clientX-swipe.clientX,dy=end.clientY-swipe.clientY;
  swipe=null;
  if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.6)
   feature(spotlights[(spotlights.indexOf(featured)+(dx<0?1:-1)+spotlights.length)%spotlights.length]);
 },{passive:true});
 const missing=$('missing-movie'),daily=el('div','daily-categories');
 missing.querySelector('.close').onclick=()=>missing.close();
 function missingDetails({title,art}){
  const frame=missing.querySelector('.frame'),src=art.backdrop||art.poster;
  frame.hidden=!src;
  if(src)frame.replaceChildren(image(src));
  $('missing-title').textContent=title.title;
  $('missing-date').textContent=art.releaseDate||'';
  $('missing-overview').textContent=art.overview;
  renderSearchLinks($('missing-searches'),title,{brave:false});
  missing.showModal();
  missing.scrollTop=0;
 }
 function landscapeCard(movie,libraryCard=false){
  const {title,art}=movie,seen=!title.missing&&isWatched(title,history);
  const card=el('button','card landscape-tile'+(title.missing?' missing-title':''));
  if(libraryCard)card.dataset.id=title.id;
  card.setAttribute('aria-label',[title.title,title.year,seen&&'Watched',title.missing&&'Not in library'].filter(Boolean).join(', '));
  const frame=el('span','frame'),src=title.backdrop||art.backdrop||title.poster||art.poster;
  if(src)frame.append(image(src));
  if(libraryCard)cardLogos.show(frame,title);
  else addMovieLogo(frame,movie);
  if(title.missing)frame.append(el('span','availability','Not in library'));
  else{
   if(seen)frame.append(chip('eye'));
   const entry=continueFor(title,history.positions);
   if(entry?.inProgress&&entry.duration)frame.append(progress(entry));
  }
  card.append(frame);
  card.onclick=()=>title.missing?missingDetails(movie):openGroup(title.files);
  return card;
 }
 const titleCard=title=>{
  const usePoster=screen.view==='home'||(screen.view==='favorites'?favoritePortrait:portrait);
  const card=usePoster?poster(title):landscapeCard({title,art:{}},true);
  if(usePoster)card.dataset.id=title.id;
  if(screen.view!=='home'){
   const file=playbackTarget(title,history,conversion)?.file||title.files[0];
   const info=title.kind==='series'?count(title.files.length,'episode'):movieRuntime(file.duration);
   const meta=[title.year,info].filter(Boolean).join(' · ');
   if(usePoster)card.append(el('strong','tile-name',title.title));
   card.append(el('small','tile-meta',meta||names[title.kind]));
  }
  return withActions(card,title);
 };
 const recentCard=title=>{
  const card=titleCard(title);
  card.classList.add('recent-tile');
  return card;
 };
 const suggestions=new WeakMap();
 let currentFile;
 function titleLinks(file){
  currentFile=file;
  const row=$('suggestion-cards'),links=$('shelf-links');
  row.replaceChildren();links.replaceChildren();
  const options=$('movie-search-options');
  options.hidden=file.kind!=='movie'||!!file.offline;
  options.open=false;
  $('suggestions').hidden=true;
  if(file.offline)return;
  const group=library.byId.get(file.groupId);
  if(!options.hidden){
   options.querySelector('summary').textContent=group.files.length===1?'File & options':'Versions & options';
   renderSearchLinks($('movie-searches'),group,{brave:false});
  }
  for(const shelf of group.shelves){
   const link=el('button','',shelf.name);
   link.dataset.type=shelf.type;
   link.prepend(glyph(shelf.type==='director'?'director':'folder'));
   link.onclick=()=>{$('detail').close();go('shelf',shelf);};
   links.append(link);
  }
  function drawSuggestions(results){
   if(currentFile!==file)return;
   for(const art of results){
    const title=art.groupId?library.byId.get(art.groupId):missingTitle(art,file.kind);
    if(!title)continue;
    const card=landscapeCard({title,art});
    if(!title.missing)card.onclick=()=>openRelated(title.files);
    row.append(card);
   }
   $('suggestions').hidden=!row.childElementCount;
   row.scrollLeft=0;
  }
  if(suggestions.has(group))drawSuggestions(suggestions.get(group));
  else loadRecommendations(file.id).then(results=>{
   suggestions.set(group,results);
   drawSuggestions(results);
  }).catch(()=>{});
 }
 const categories=connectCategories(loadCategories,(rows,logos)=>{
  cardLogos.seed(logos);
  if(screen.view!=='home')return;
  const offsets=new Map([...daily.querySelectorAll('[data-row]')].map(row=>[row.dataset.row,row.scrollLeft]));
  daily.replaceChildren();
  for(const {name,id,titles} of rows){
   const movies=categoryTitles(titles,library.byId,g=>isWatched(g,history));
   if(!movies.length)continue;
   const section=el('section','rail'),cards=el('div','scroll-row wide');
   cards.dataset.row=id;
   cards.append(...movies.map(movie=>movie.title.missing?landscapeCard(movie):withActions(landscapeCard(movie),movie.title)));
   section.append(el('h2','',name),cards);
   daily.append(section);
   cards.scrollLeft=offsets.get(id)||0;
  }
 },{daily,notify});
 function home(){
  const offsets=new Map([...$('rails').querySelectorAll('[data-row]')].map(row=>[row.dataset.row,row.scrollLeft]));
  $('rails').replaceChildren();
  const resume=homeList('continue'),recent=homeList('recent'),saved=homeList('favorites');
  const candidates=library.groups.filter(g=>g.backdrop&&playbackTarget(g,history,conversion));
  choices=candidates.length?candidates:library.groups;
  if(!spotlights.length)spotlights=[...new Set([resume.titles.find(g=>g.backdrop),...recent.titles.filter(g=>g.backdrop).slice(0,5),...choices.slice(0,5)])].filter(Boolean).slice(0,5);
  feature(featured||spotlights[0]);
  rail('continue',resume.titles,resumeCard,'wide');
  rail('recent',recent.titles,recentCard);
  $('rails').append(daily);
  const movies=library.groups.some(g=>g.kind==='movie');
  daily.hidden=!movies;
  categories.update(movies,library);
  if(saved.titles.length)rail('favorites',saved.titles,titleCard);
  else rail('favorites',saved.shelves,shelfCard,'panoramas');
  rail('series',homeList('series').titles,titleCard);
  rail('collection',homeList('collection').shelves,shelfCard,'panoramas');
  rail('movie',homeList('movie').titles,titleCard);
  rail('director',homeList('director').shelves,shelfCard,'panoramas');
  if(movies)$('rails').append(categories.button);
  if(!library.groups.length)$('rails').append(el('p','empty','Your library is empty. Add movies or TV shows on the PC to see them here.'));
  for(const row of $('rails').querySelectorAll('[data-row]'))row.scrollLeft=offsets.get(row.dataset.row)||0;
 }

 function more(){
  const offset=grid.childElementCount;
  grid.append(...items.slice(offset,offset+36).map(screen.make));
  $('more').hidden=grid.childElementCount>=items.length;
 }
 $('more').onclick=more;
 if('IntersectionObserver' in window){
  new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)&&!$('more').hidden)more();
  },{rootMargin:'500px'}).observe($('more'));
 }
 function category(label,list,make,cls){
  if(!list.length)return;
  const cards=el('div',cls);
  cards.append(...list.map(make));
  $('results').append(el('h3','',label),cards);
 }
 function sortOptions(select,sorts,value){
  if(select.sorts!==sorts){
   select.replaceChildren(...Object.entries(sorts).map(([id,text])=>new Option(text,id)));
   select.sorts=sorts;
  }
  select.value=Object.hasOwn(sorts,value)?value:initialFilters(screen.view).sort;
 }
 function emptyMessage(filtered){
  const {view,shelf}=screen;
  if(view==='favorites'&&!history.favorites?.length)
   return ['No favorites yet','Open a movie, show, director or collection and tap the heart to save it here.'];
  if(shelf&&!shelf.count)return ['No titles on this PC','This collection has no titles in your library.'];
  if(filtered)return ['No matches','Try another search or change your filters.',true];
  if(view==='continue')return ['Nothing to continue yet','Start a movie or show to see it here. Your next episode will appear here too.'];
  if(view==='recent')return ['No recent additions yet','Add a movie or an episode on the PC to see it here.'];
  if(view==='director'&&library.shelves.some(s=>s.type==='director'&&s.count===1))
   return ['No directors to show','Try including directors with only one movie in Filters.'];
  if(view==='collection')return ['No collections yet','Create a collection on the PC to see it here.'];
  if(view==='favorites')return ['No available favorites','Check that your saved items are available on the PC.'];
  return ['Nothing here yet','Add titles to your library on the PC to see them here.'];
 }
 function draw(keep=false){
  cardLogos.reset();
  const {view,shelf}=screen;
  if(view==='home')return home();
  const filters=screen.filters=effectiveFilters(view,screen.filters,shelf);
  const {sorts,tab}=browseControls(view,filters.kind,shelf);
  const {titles,shelves}=results();
  const isPortrait=view==='favorites'?favoritePortrait:portrait;
  $('browse').classList.toggle('portrait',isPortrait);
  const layout=$('card-view');
  layout.hidden=!titles.length||['continue','search'].includes(view);
  layout.replaceChildren(glyph(isPortrait?'film':'library'),el('span','',isPortrait?'Wide':'Posters'));
  layout.setAttribute('aria-label',isPortrait?'Show landscape cards':'Show posters');
  categories.update(view==='recent',library);
  if(shelf)favorite($('save-shelf'),shelf);
  for(const [key,row] of Object.entries(tabs)){
   row.hidden=key!==tab||key==='source'&&!linkedCollections;
   if(!row.hidden)for(const button of row.children)button.setAttribute('aria-pressed',String(button.value===filters[key]));
  }
  const active=Object.keys(filters).filter(key=>![tab,'sort'].includes(key)&&filters[key]).length;
  $('filter-count').textContent=active;
  $('filter-count').hidden=!active;
  sortOptions(order,sorts,filters.sort);
  $('order-name').textContent=order.selectedOptions[0].text;
  const canSort=titles.length+shelves.length>1;
  order.parentElement.hidden=!canSort;
  $('reshuffle').hidden=!canSort||filters.sort!=='random';
  const loadingVotes=filters.sort==='highlights'&&readVotes(titles,library.art);
  $('count').textContent=resultCount({titles,shelves},view)+(loadingVotes?' · Loading votes…':'');
  $('results').replaceChildren();
  const empty=!titles.length&&!shelves.length;
  const filtered=active||tab&&filters[tab]||screen.query.trim();
  const discover=view==='search'&&!filtered&&!empty;
  startPanel.hidden=!discover;
  startPanel.replaceChildren();
  if(discover){
   const picks=[...new Set([...homeList('continue').titles.slice(0,3),...homeList('recent').titles.slice(0,8),...titles.slice(0,8)])].slice(0,8);
   const rows=el('div','matches');
   rows.append(...picks.map(searchResult));
   startPanel.append(el('h3','','Quick picks'),rows);
  }
  // Keep the way out of a narrow search, even when it has no matches.
  $('tools').hidden=empty&&!filtered&&view!=='director';
  $('count').parentElement.hidden=empty||discover;
  $('empty').hidden=!empty;
  if(empty){
   const [heading,hint,reset]=emptyMessage(filtered);
   $('empty').querySelector('h3').textContent=heading;
   $('empty').querySelector('p').textContent=hint;
   $('reset').hidden=!reset;
  }
  if(view==='favorites'){
   for(const kind of ['movie','series'])category(names[kind],titles.filter(g=>g.kind===kind),titleCard,'posters');
   for(const kind of ['director','collection'])category(names[kind],shelves.filter(g=>g.type===kind),shelfCard,'banners');
  }
  if(view==='search')category('Directors & collections',shelves,shelfCard,'scroll-row panoramas');
  items=view==='favorites'||discover?[]:directory(view)?shelves:titles;
  screen.make=directory(view)?shelfCard:view==='continue'?resumeCard:view==='recent'?recentCard:view==='search'?searchResult:titleCard;
  grid.className=directory(view)?'banners':view==='continue'?'resumes':view==='recent'?'recent-grid':view==='search'?'matches':'posters';
  const limit=keep?Math.max(grid.childElementCount,screen.limit||0):0;
  grid.replaceChildren();
  do{more();}while(grid.childElementCount<limit&&!$('more').hidden);
  if(!keep)window.scrollTo(0,0);
 }
 $('card-view').onclick=()=>{
  if(screen.view==='favorites')favoritePortrait=!favoritePortrait;
  else portrait=!portrait;
  const favorites=screen.view==='favorites';
  try{localStorage.setItem((favorites?'lunaflix-favorite-posters.':'lunaflix-posters.')+viewer,String(favorites?favoritePortrait:portrait));}catch{}
  draw(true);
 };
 function defaults(view){
  try{
   const stored=JSON.parse(localStorage.getItem('lunaflix-browse.'+viewer+'.'+view));
   return rememberedFilters(view,stored);
  }catch{return initialFilters(view);}
 }
 function go(view,shelf,returning=false){
  if(!library||$('library').hidden||!screen&&view!=='home')return;
  const oldTab=downloads?.leave();
  if(oldTab&&oldTab===view&&!shelf&&!returning&&screen)return;
  if(screen&&!returning){
   screen.top=window.scrollY;
   screen.limit=grid.childElementCount;
  }
  if(shelf)parent={screen,tab:parent?.tab||screen.view,top:window.scrollY,limit:grid.childElementCount,parent};
  else if(!returning)parent=null;
  if(!screens.has(view)||shelf){
   const filters=defaults(view);
   if(shelf&&directory(parent.screen.view)){
    const {kind,status,year,length,missing}=parent.screen.filters;
    Object.assign(filters,{kind,status,year,length,missing});
   }
   screens.set(view,{view,shelf,query:'',filters,ranks:new Map()});
  }
  screen=returning?parent.screen:screens.get(view);
  if(returning)shelf=screen.shelf;
  const onHome=view==='home';
  const inBrowse=!onHome&&!shelf&&!['search','favorites'].includes(view);
  if(inBrowse)browseView=view;
  $('browse').dataset.screen=view;
  categoriesBar.hidden=!inBrowse;
  for(const button of categoriesBar.children)button.setAttribute('aria-pressed',String(button.value===view));
  $('home').hidden=!onHome;$('browse').hidden=onHome;
  $('surprise').hidden=!onHome||choices.length<2;
  document.body.classList.toggle('at-home',onHome);
  const tab=parent?.tab||view;
  for(const button of $('navigation').children){
   if(button.dataset.view===(['home','favorites','search'].includes(tab)?tab:'all'))button.setAttribute('aria-current','page');
   else button.removeAttribute('aria-current');
  }
  if(!onHome){
   section.value=view;
   $('category').hidden=!section.value;
   $('category-name').textContent=section.selectedOptions[0]?.text||'';
   $('page-title').hidden=!!section.value;
   $('page-title').textContent=shelf?.name||names[view]||'';
   $('save-shelf').hidden=!shelf;
   $('return').hidden=!shelf;
   search.value=screen.query;
   const label=shelf?'Search this shelf':view==='series'?'Search TV shows':view==='continue'||view==='recent'?'Search titles':
    view==='movie'?'Search movies':directory(view)||view==='favorites'?'Search '+names[view].toLowerCase():'Search library';
   search.setAttribute('aria-label',label);
   search.placeholder=matchMedia('(max-width:23rem)').matches?'Search':label;
   if(view==='search')search.placeholder='Titles, directors, collections or S2E8';
  }
  if(returning)screen.limit=parent.limit;
  draw(returning||!!screen.top);
  window.scrollTo(0,returning?parent.top:screen.top||0);
  if(inBrowse){
   const selected=categoriesBar.querySelector('[aria-pressed=true]');
   categoriesBar.scrollLeft=selected.offsetLeft-Math.max(0,(categoriesBar.clientWidth-selected.offsetWidth)/2);
  }
  if(returning){parent=parent.parent;screen.limit=0;}
  if(view==='search'&&!returning)search.focus({preventScroll:true});
 }
 $('return').onclick=()=>parent?go(parent.screen.view,null,true):go('home');
 for(const button of document.querySelectorAll('[data-view]'))button.onclick=()=>{
  if(button.hasAttribute('data-previous')){downloads?.leave();return;}
  const view=button.dataset.view==='all'?browseView:button.dataset.view;
  if(screen?.view===view&&$('downloads').hidden){
   window.scrollTo(0,0);
   if(view==='search')search.focus();
   return;
  }
  go(view);
 };
 for(const button of categoriesBar.children)button.onclick=()=>go(button.value);
 $('brand').onclick=()=>go('home');
 section.onchange=()=>go(section.value);
 search.oninput=()=>{screen.query=search.value;draw();};
 search.onkeydown=event=>{if(event.key==='Enter')search.blur();};
 order.onchange=()=>{screen.filters.sort=order.value;draw();};
 $('reshuffle').onclick=()=>{screen.ranks.clear();draw();};
 for(const [key,row] of Object.entries(tabs)){
  for(const button of row.children)button.onclick=()=>{screen.filters[key]=button.value;draw();};
 }
 $('reset').onclick=()=>{
  screen.filters=initialFilters(screen.view);
  screen.query=search.value='';
  draw();
 };

 function preview(){
  const {view,shelf}=screen;
  const {fields:show,sorts}=browseControls(view,fields.kind.value,shelf);
  if(!linkedCollections)show.source=false;
  for(const key of ['director','collection','year'])if(fields[key].options.length<2)show[key]=false;
  sortOptions(fields.sort,sorts,fields.sort.value);
  const draft=initialFilters(view);
  for(const key of Object.keys(draft)){
   const field=fields.namedItem(key);
   field.parentElement.hidden=show[key]===false;
   if(!field.parentElement.hidden)draft[key]=field.type==='checkbox'?field.checked:field.value;
  }
  $('apply-filters').textContent='Show '+resultCount(results(draft),view);
  return draft;
 }
 function fill(values){
  for(const [key,value] of Object.entries(values)){
   const field=fields.namedItem(key);
   if(field.type==='checkbox')field.checked=value;
   else field.value=value;
  }
  preview();
 }
 $('filters').onclick=()=>{
  fields.kind.replaceChildren(...(screen.view==='favorites'?favoriteKinds:kindOptions));
  sortOptions(fields.sort,order.sorts,screen.filters.sort);
  fields.remember.checked=false;
  $('watch-label').textContent=screen.view==='director'?'Watch status of movies':screen.view==='collection'?'Watch status of titles in the collection':'Watched status';
  $('remember-label').textContent=screen.view==='favorites'?'Save order for this phone':
   screen.view==='continue'?'Save order and type for this phone':'Save order and status for this phone';
  fill(screen.filters);
  dialog.showModal();
  dialog.scrollTop=0;
 };
 form.onchange=preview;
 $('clear-filters').onclick=()=>fill(initialFilters(screen.view));
 $('dismiss-filters').onclick=()=>dialog.close();
 form.onsubmit=event=>{
  event.preventDefault();
  screen.filters=preview();
  if(fields.remember.checked){
   const {status,sort,singles,kind}=screen.filters;
   const saved={sort};
   if(screen.view==='continue')saved.kind=kind;
   if(screen.view==='director')saved.singles=singles;
   if(!fields.status.parentElement.hidden)saved.status=status;
   try{localStorage.setItem('lunaflix-browse.'+viewer+'.'+screen.view,JSON.stringify(saved));}
   catch{$('status').textContent='These preferences will last until you reload.';}
  }
  dialog.close();draw();
 };

 function shelfOptions(kind){
  const options=library.shelves.filter(s=>s.type===kind);
  if(kind==='director'){
   const compare=directorNameOrder(library.directorFamilies);
   options.sort((a,b)=>compare(a.name,b.name));
  }
  fields[kind].replaceChildren(new Option('All '+names[kind].toLowerCase(),''),...options.map(s=>new Option(s.name,s.id)));
 }
 return {
  refreshFamilies(data){
   if(data!==library)return;
   const selected=fields.director.value;
   shelfOptions('director');
   fields.director.value=selected;
   if(screen)draw(true);
  },
  start(data,canConvert,profile,latest){
   library=data;conversion=canConvert;viewer=profile;
   browseView='all';portrait=true;favoritePortrait=false;
   try{
    const stored=localStorage.getItem('lunaflix-posters.'+viewer);
    portrait=stored!=='false';
    favoritePortrait=(localStorage.getItem('lunaflix-favorite-posters.'+viewer)??stored)==='true';
   }catch{}
   const savedOpen=!$('downloads').hidden;
   history=latest;featured=null;spotlights=[];screen=null;screens.clear();
   $('rails').replaceChildren();
   const collections=library.shelves.filter(s=>s.type==='collection');
   linkedCollections=false;
   for(const button of tabs.source.children){
    if(!button.value)continue;
    const linked=collections.filter(s=>s.linkTypes?.includes(button.value)).length;
    button.hidden=!linked||linked===collections.length;
    const option=fields.source.querySelector('[value="'+button.value+'"]');
    option.hidden=option.disabled=button.hidden;
    if(!button.hidden)linkedCollections=true;
   }
   shelfOptions('director');
   shelfOptions('collection');
   const years=[...new Set(library.groups.map(g=>g.year).filter(Boolean))].sort().reverse();
   fields.year.replaceChildren(new Option('Any year',''),...years.map(year=>new Option(year,year)));
   go('home');
   if(savedOpen)downloads.show();
  },
  update(latest){
   history=latest;
   if(screen)draw(true);
  },
  favorite,titleLinks,
  makeCard:file=>poster(library.byId.get(file.groupId))
 };
}
