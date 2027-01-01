import {yearLabel,sortCatalogue,sortDirectors,sortCollections} from './release-dates.js';
import {cinematic,decorateFeature,previewInfo,bannerMode,expandedSize,expandedPosition,previewStart,formatBadges} from './cinema.js';
import {continueFor} from './continue.js';
import {movieView,canShuffleTitles,canHighlightTitles,browseViews,readBrowseDefaults,collectionDiscoveryDefaults,defaultFilmography,actorSortView,validActorSort} from './browse-defaults.js';
const $=s=>document.querySelector(s);
const directorNames=g=>(g?.directors||[]).join(' · ');
// Controls used occasionally live off the browse surface. Native dialogs keep focus inside each panel.
export function connectBrowse(redraw,post,resetPosition){
 const tools=$('#toolsDialog'),filters=$('#filterDialog');
 const status=$('#status'),sort=$('#sort'),buttons=[...document.querySelectorAll('[data-status]')];
 const filterSort=$('#filterSort'),collectionSort=$('#collectionSort');
 const form=$('#browseDefaultsForm'),fields=form.elements,message=$('#browseDefaultsMessage'),single=$('#singleMovieDirectors');
 // The director grid and its shelves share the same controls but keep independent orders.
 let directory=false;
 const titleOrder={ranks:new Map()},directorOrder={ranks:new Map()},collectionOrder={ranks:new Map()};
 function fillSort(control,order,options){
  control.innerHTML=options+(order.value==='random'?'<option value="reshuffle">Shuffle again</option>':'');
  if(order===titleOrder)titleSortOptions(control,active);
  control.value=order.value;
 }
 function showOrder(){
  const order=directory?directorOrder:titleOrder;
  const options=directory?fields.directorSort.innerHTML:fields.sort.innerHTML;
  for(const control of [sort,filterSort])fillSort(control,order,options);
 }
 // Collections has its own toolbar, independent of filters inside a collection.
 function applyCollectionOrder(){
  collectionOrder.value=saved.collectionSort;collectionOrder.ranks.clear();
  fillSort(collectionSort,collectionOrder,fields.collectionSort.innerHTML);
 }
 sort.onchange=filterSort.onchange=collectionSort.onchange=function(){
  const order=this===collectionSort?collectionOrder:directory?directorOrder:titleOrder;
  order.value=this.value==='reshuffle'?'random':this.value;
  order.ranks.clear();
  if(this.value==='reshuffle')resetPosition?.();
  if(this===collectionSort)fillSort(collectionSort,collectionOrder,fields.collectionSort.innerHTML);
  else showOrder();
  redraw();
 };
 function kindSwitch(selector){
  const buttons=document.querySelectorAll(selector);
  let current='all';
  function select(value){
   current=value;
   for(const button of buttons)button.setAttribute('aria-pressed',String(button.value===value));
  }
  for(const button of buttons)button.onclick=()=>{
   if(button.value===current)return;
   select(button.value);redraw();
  };
  return {select,get value(){return current;}};
 }
 const continueKind=kindSwitch('#continueKind button'),order=$('#continueSort');
 const collectionSource=kindSwitch('#collectionTabs button');
 fields.continueSort.innerHTML=order.innerHTML;
 const actorOrders={highlightsSort:fields.actorHighlightsSort,allSort:fields.actorAllSort};
 for(const select of Object.values(actorOrders))select.innerHTML='<option value="prominence">Top roles</option>'+fields.sort.innerHTML;
 function actorSortOptions(){
  const media=fields.actorMedia.value;
  $('#defaultActorFeatures').hidden=media==='tv';
  for(const [key,select] of Object.entries(actorOrders)){
   titleSortOptions(select,actorSortView(media));
   if(!validActorSort(select.value,media))select.value=defaultFilmography[key];
  }
 }
 fields.actorMedia.onchange=actorSortOptions;
 order.onchange=()=>redraw();
 function applyContinue(){continueKind.select(saved.continueWatching.kind);order.value=saved.continueWatching.sort;}
 const missing=$('#missingDirectorMovies'),scope=$('#directorDiscoveryScope'),released=$('#hideUnreleasedDirectorMovies');
 const cm=$('#missingCollectionMovies'),cs=$('#collectionDiscoveryScope'),cr=$('#hideUnreleasedCollectionMovies');
 const split=$('#splitCollectionSeasons');
 const ct=$('#showCollectionTV'),cts=$('#collectionTVScope');
 const collectionPrefs=()=>collectionDiscoveryDefaults(saved.collectionDiscovery);
 function applyCollectionDiscovery(previous){
  const p=collectionPrefs();
  if(!previous)$('#showHiddenTitles').checked=false;
  if(!previous||p.showMissing!==previous.showMissing)cm.checked=p.showMissing;
  if(!previous||p.scope!==previous.scope)cs.value=p.scope;
  if(!previous||p.hideUnreleased!==previous.hideUnreleased)cr.checked=p.hideUnreleased;
  if(!previous||p.tv.enabled!==previous.tv.enabled)ct.checked=p.tv.enabled;
  if(!previous||p.tv.scope!==previous.tv.scope)cts.value=p.tv.scope;
 }
 let saved=readBrowseDefaults(),loadedProfile=null,active=null,saving=false,draft=null,editing='titles';
 const hints={
  home:'Choose how Continue watching opens on Home. Minutes left uses the current movie or episode.',
  titles:'Choose how the movie title grid opens.',
  directors:'Choose how to sort directors and the movies on each shelf. Movie counts include all titles in your library.',
  series:'Each show has one cover. Open it to see your episodes and any aired seasons missing from your library.',
  actor:'“Feature films only” hides shorts, TV movies and short-film collections. TV shows are unaffected.',
  watchlist:'Choose which titles to show when you open your watchlist.',
  collections:'Choose how to sort collections and the titles inside them. Each movie or TV show in your library counts as one title.'
 };
 function setStatus(value){
  status.value=value;
  for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.status===value));
 }
 function titleSortOptions(select,key){
  for(const option of select.querySelectorAll('[data-shelf-sort]'))option.hidden=option.disabled=!canHighlightTitles(key);
  for(const option of select.querySelectorAll('[data-movie-sort]'))option.hidden=option.disabled=!movieView(key);
  for(const option of select.querySelectorAll('[data-random-sort]'))option.hidden=option.disabled=!canShuffleTitles(key);
 }
 function applyView(){
  split.checked=active==='collections'&&!!saved.splitCollectionSeasons;
  const defaults=active==='favorites'?{status:'',sort:'title'}:saved.views[active||'titles'];
  setStatus(defaults.status);
  titleOrder.value=defaults.sort;titleOrder.ranks.clear();
  directorOrder.value=saved.directorSort;directorOrder.ranks.clear();
  showOrder();
 }
 function applyDiscovery(){missing.checked=saved.showMissingDirectorMovies;scope.value=saved.directorDiscoveryScope;released.checked=saved.hideUnreleasedDirectorMovies;}
 function applyDefaults(){applyView();single.checked=saved.showSingleMovieDirectors;applyDiscovery();applyCollectionDiscovery();}
 function showEditor(key){
  editing=key;fields.section.value=key;
  $('#defaultContinueFields').hidden=key!=='home';$('#defaultCatalogueFields').hidden=!browseViews.includes(key);
  $('#defaultActorFields').hidden=$('#defaultActorChecks').hidden=key!=='actor';
  $('#defaultWatchlistField').hidden=key!=='watchlist';
  if(key==='home'){
   fields.continueKind.value=draft.continueWatching.kind;fields.continueSort.value=draft.continueWatching.sort;
  }else if(key==='actor'){
   const p=draft.filmography;
   fields.actorTab.value=p.tab;fields.actorMedia.value=p.media;fields.actorStatus.value=p.status;
   fields.actorHighlightsSort.value=p.highlightsSort;fields.actorAllSort.value=p.allSort;
   fields.actorOwned.checked=p.owned;fields.actorReleased.checked=p.released;
   fields.actorFeatures.checked=p.features;fields.actorRoles.checked=p.roles;
   actorSortOptions();
  }else if(key==='watchlist'){
   fields.watchlistFilter.value=draft.watchlistFilter;
  }else{
   $('#directorOrderField').hidden=key!=='directors';
   $('#collectionOrderField').hidden=key!=='collections';
   $('#titleOrderLabel').textContent=key==='directors'?'Movie order':key==='collections'?'Title order':'Default sort order';
   fields.directorSort.value=draft.directorSort;
   fields.collectionSort.value=draft.collectionSort;
   titleSortOptions(fields.sort,key);
   fields.status.value=draft.views[key].status;fields.sort.value=draft.views[key].sort;
  }
  fields.splitCollectionSeasons.checked=!!draft.splitCollectionSeasons;$('#defaultSplitSeasonsField').hidden=key!=='collections'||fields.sort.value!=='oldest';
  fields.showSingleMovieDirectors.checked=draft.showSingleMovieDirectors;
  fields.showMissingDirectorMovies.checked=draft.showMissingDirectorMovies;
  fields.directorDiscoveryScope.value=draft.directorDiscoveryScope;
  fields.hideUnreleasedDirectorMovies.checked=draft.hideUnreleasedDirectorMovies;
  const cp=collectionDiscoveryDefaults(draft.collectionDiscovery);
  fields.showMissingCollectionMovies.checked=cp.showMissing;fields.collectionDiscoveryScope.value=cp.scope;fields.hideUnreleasedCollectionMovies.checked=cp.hideUnreleased;
  fields.showMissingCollectionTV.checked=cp.tv.enabled;fields.collectionTVScope.value=cp.tv.scope;
  $('#browseCollectionOption').hidden=key!=='collections';$('#defaultCollectionDiscoveryOptions').hidden=!cp.showMissing;
  $('#defaultDiscoveryOptions').hidden=!fields.showMissingDirectorMovies.checked;
  $('#browseViewHint').textContent=hints[key];$('#browseDirectorOption').hidden=key!=='directors';
 }
 function rememberEditor(){
  if(editing==='directors')draft.directorSort=fields.directorSort.value;
  draft.collectionDiscovery={showMissing:fields.showMissingCollectionMovies.checked,scope:fields.collectionDiscoveryScope.value,hideUnreleased:fields.hideUnreleasedCollectionMovies.checked,tv:{enabled:fields.showMissingCollectionTV.checked,scope:fields.collectionTVScope.value}};
  if(editing==='collections'){
   draft.collectionSort=fields.collectionSort.value;
   draft.splitCollectionSeasons=fields.splitCollectionSeasons.checked;
  }
  if(editing==='home')draft.continueWatching={kind:fields.continueKind.value,sort:fields.continueSort.value};
  else if(editing==='actor')draft.filmography={
   tab:fields.actorTab.value,media:fields.actorMedia.value,status:fields.actorStatus.value,
   highlightsSort:fields.actorHighlightsSort.value,allSort:fields.actorAllSort.value,
   owned:fields.actorOwned.checked,released:fields.actorReleased.checked,
   features:fields.actorFeatures.checked,roles:fields.actorRoles.checked
  };
  else if(editing==='watchlist')draft.watchlistFilter=fields.watchlistFilter.value;
  else draft.views[editing]={status:fields.status.value,sort:fields.sort.value};
  draft.showSingleMovieDirectors=fields.showSingleMovieDirectors.checked;
  draft.showMissingDirectorMovies=fields.showMissingDirectorMovies.checked;
  draft.directorDiscoveryScope=fields.directorDiscoveryScope.value;
  draft.hideUnreleasedDirectorMovies=fields.hideUnreleasedDirectorMovies.checked;
 }
 fields.showMissingCollectionMovies.onchange=()=>{$('#defaultCollectionDiscoveryOptions').hidden=!fields.showMissingCollectionMovies.checked;};
 fields.showMissingDirectorMovies.onchange=()=>{$('#defaultDiscoveryOptions').hidden=!fields.showMissingDirectorMovies.checked;};
 fields.sort.onchange=()=>{$('#defaultSplitSeasonsField').hidden=editing!=='collections'||fields.sort.value!=='oldest';};
 fields.section.onchange=()=>{const selected=fields.section.value;rememberEditor();showEditor(selected);};
 for(const button of buttons)button.onclick=()=>{setStatus(button.dataset.status);redraw();};
 form.onsubmit=async e=>{
  e.preventDefault();if(saving||!draft)return;rememberEditor();
  const changes={views:{}},profile=loadedProfile,previousCollection=collectionPrefs();
  if(draft.directorSort!==saved.directorSort)changes.directorSort=draft.directorSort;
  if(draft.collectionSort!==saved.collectionSort)changes.collectionSort=draft.collectionSort;
  if(draft.watchlistFilter!==saved.watchlistFilter)changes.watchlistFilter=draft.watchlistFilter;
  if(Object.keys(defaultFilmography).some(k=>draft.filmography[k]!==saved.filmography[k]))changes.filmography=draft.filmography;
  if(draft.continueWatching.kind!==saved.continueWatching.kind||draft.continueWatching.sort!==saved.continueWatching.sort)changes.continueWatching=draft.continueWatching;
  for(const key of browseViews){
   const a=draft.views[key],b=saved.views[key];if(a.status!==b.status||a.sort!==b.sort)changes.views[key]=a;
  }
  if(!!draft.splitCollectionSeasons!==!!saved.splitCollectionSeasons)changes.splitCollectionSeasons=!!draft.splitCollectionSeasons;
  if(draft.showSingleMovieDirectors!==saved.showSingleMovieDirectors)changes.showSingleMovieDirectors=draft.showSingleMovieDirectors;
  if(draft.showMissingDirectorMovies!==saved.showMissingDirectorMovies)changes.showMissingDirectorMovies=draft.showMissingDirectorMovies;
  if(draft.directorDiscoveryScope!==saved.directorDiscoveryScope)changes.directorDiscoveryScope=draft.directorDiscoveryScope;
  if(draft.hideUnreleasedDirectorMovies!==saved.hideUnreleasedDirectorMovies)changes.hideUnreleasedDirectorMovies=draft.hideUnreleasedDirectorMovies;
  if(JSON.stringify(draft.collectionDiscovery)!==JSON.stringify(previousCollection))changes.collectionDiscovery=draft.collectionDiscovery;
  saving=true;for(const control of fields)control.disabled=true;message.textContent='Saving…';
  try{
   const result=await post('browse-defaults',changes);if(profile!==loadedProfile)return;
   saved=readBrowseDefaults(result);
   if(changes.continueWatching)applyContinue();
   if(changes.collectionSort)applyCollectionOrder();
   if(active&&Object.hasOwn(changes.views,active))applyView();
   else if(active==='directors'&&changes.directorSort){
    directorOrder.value=saved.directorSort;directorOrder.ranks.clear();
    if(directory)showOrder();
   }
   if(Object.hasOwn(changes,'showSingleMovieDirectors'))single.checked=saved.showSingleMovieDirectors;
   if(Object.hasOwn(changes,'showMissingDirectorMovies'))missing.checked=saved.showMissingDirectorMovies;
   if(Object.hasOwn(changes,'directorDiscoveryScope'))scope.value=saved.directorDiscoveryScope;
   if(Object.hasOwn(changes,'hideUnreleasedDirectorMovies'))released.checked=saved.hideUnreleasedDirectorMovies;
   if(active==='collections'&&Object.hasOwn(changes,'splitCollectionSeasons'))split.checked=!!saved.splitCollectionSeasons;
   if(changes.collectionDiscovery)applyCollectionDiscovery(previousCollection);
   draft=structuredClone(saved);showEditor(editing);redraw();
   message.textContent='Browsing defaults saved for this profile.';
  }catch(error){message.textContent=error.message;}
  finally{saving=false;for(const control of fields)control.disabled=false;}
 };
 $('#libraryTools').onclick=()=>{
  $('#settingsDialog[open]')?.close();
  tools.showModal();
 };
 $('#showFilters').onclick=()=>{
  filters.showModal();
  if(cinematic())filters.querySelector('.filter-body').scrollTop=0;
 };
 $('#doneFilters').onclick=()=>filters.close();
 $('#clearFilters').onclick=()=>{$('#collection').value='';$('#missingCovers').checked=false;applyDefaults();redraw();};
 tools.addEventListener('click',e=>{if(e.target.closest('.tool-list :is(button,a)'))tools.close();},true);
 $('#activeImports').onclick=()=>$('#showImportJobs').click();
 $('#letterboxdToggle').onclick=e=>{const b=e.currentTarget,links=$('#letterboxdLinks');links.hidden=!links.hidden;b.setAttribute('aria-expanded',String(!links.hidden));};
 $('.rail .brand').onclick=e=>{if(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return;e.preventDefault();$('nav [data-view="home"]').click();};
 const title=$('#previewTitle'),pane=$('#browsePreview');
 const enabled=$('#previewOnPause'),key='lunaflix.cinema.preview';
 try{enabled.checked=localStorage.getItem(key)!=='off';}catch{}
 enabled.onchange=()=>{
  try{localStorage.setItem(key,enabled.checked?'on':'off');}catch{}
  redraw();
 };
 new ResizeObserver(([entry])=>{pane.classList.toggle('wrapped-title',entry.contentRect.height>1.5*parseFloat(getComputedStyle(title).lineHeight));}).observe(title);
 return {
  load(profileId,defaults){
   // A scan or playback refresh must preserve temporary filters and unsaved form edits.
   if(profileId===loadedProfile||!defaults)return;
   if(loadedProfile){
    picked.clear();
    $('#missingCovers').checked=false;
    // Never crossfade a previous viewer's featured title into the next Home.
    featureImage($('#featureImage'),null);
    featureImage($('#featurePoster'),null);
    featureImage($('#previewImage'),null);
   }
   loadedProfile=profileId;saved=readBrowseDefaults(defaults);applyDefaults();applyContinue();applyCollectionOrder();collectionSource.select('all');
   draft=structuredClone(saved);showEditor(active==='favorites'?'titles':active||'home');message.textContent='';
  },
  enter(key,overview=false){
   if(active===key&&directory===overview)return;
   directory=overview;
   if(active===key){showOrder();return;}
   active=key;
   $('.filters .watch-switch').hidden=key==='favorites';
   if(active)applyView();else applyContinue();
   if(key==='directors')applyDiscovery();
   if(key==='collections'){applyCollectionDiscovery();applyCollectionOrder();collectionSource.select('all');}
  },
  sortTitles(list,artwork){return sortCatalogue(list,artwork,titleOrder.value,titleOrder.ranks);},
  sortDirectors(entries,counts,families){return sortDirectors(entries,counts,directorOrder.value,directorOrder.ranks,families);},
  sortCollections(entries){return sortCollections(entries,collectionOrder.value,collectionOrder.ranks);},
  restoreFavoriteOrder(order){titleOrder.value=order;showOrder();},
  open(){
   if(saving)return;
   const page=$('#insights'),section=!page.hidden&&page.dataset?.page;
   draft=structuredClone(saved);
   showEditor(section==='actor'||section==='watchlist'?section:active==='favorites'?'titles':active||'home');
   message.textContent='';
  },
  get defaults(){return saved;},
  get continueKind(){return continueKind.value;},
  get collectionSource(){return collectionSource.value;},
  get defaultSort(){return directory?saved.directorSort:active==='favorites'?'title':saved.views[active||'titles'].sort;},
  get defaultSplitSeasons(){return !!saved.splitCollectionSeasons;},
  get defaultShowSingles(){return !!saved.showSingleMovieDirectors;},
  get collectionDiscovery(){return collectionPrefs();},
  get collectionTV(){return {enabled:ct.checked,scope:cts.value};},
  get defaultShowMissing(){return saved.showMissingDirectorMovies;},
  get defaultDiscoveryScope(){return saved.directorDiscoveryScope;},
  get defaultHideUnreleased(){return saved.hideUnreleasedDirectorMovies;}
 };
}
function featureImage(img,src){
 if(src&&src===img.getAttribute('src'))return;
 const art=img.parentElement;
 art.querySelector('.previous-still')?.remove();
 if(!src){img.hidden=true;img.removeAttribute('src');return;}
 const fade=cinematic()&&!img.hidden&&img.naturalWidth&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(fade){
  const still=img.cloneNode();
  still.removeAttribute('id');still.className='previous-still';
  img.after(still);
  // Don't fade the outgoing still to an empty frame on a cold artwork cache.
  img.src=src;
  img.decode().catch(()=>{}).then(()=>{
   if(still.isConnected)still.animate([{opacity:1},{opacity:0}],{duration:380,easing:'ease-out'}).onfinish=()=>still.remove();
  });
 }else img.src=src;
 img.hidden=false;
}
function paintFeature(film,groups,library,progressFor,detail){
 const art=library.artwork?.[film?.id]||{},p=film&&progressFor(film),btn=$('#featureOpen'),img=$('#featureImage');
 featureImage(img,art.backdrop);
 featureImage($('#featurePoster'),cinematic()&&art.poster);
 $('#featureKicker').textContent=p?(p.nextUp?'Up next in your series':'In progress'):'From your library';
 const title=film?.title||'Your library';
 $('#featureTitle').textContent=title;$('#featureTitle').title=title;
 $('#featureTitle').toggleAttribute('data-long',title.length>26);
 const meta=film?.kind==='series'?(p?'Season '+(p.file.season??'–')+' · Episode '+(p.file.episode??'–')+(p.file.episodeTitle?' · '+p.file.episodeTitle:''):'Series · '+film.files.length+' episodes'):[yearLabel(film,art),directorNames(film)].filter(Boolean).join(' · ');
 const timing=p&&!p.nextUp?(p.duration?Math.ceil((p.duration-p.position)/60)+' min left':Math.floor(p.position/60)+' min in'):'';
 $('#featureMeta').textContent=[meta,timing].filter(Boolean).join(' · ');
 $('#featureOverview').textContent=film?(art.overview||''):'Your films and series will appear here after your first scan.';
 btn.hidden=!film;$('#surprise').hidden=!groups.some(g=>g.kind==='movie');
 btn.classList.toggle('play',!!p);
 if(btn.classList.contains('play')){btn.dataset.id=p.file.id;btn.onclick=null;btn.querySelector('span').textContent=p.nextUp?'Play next episode':'Resume';}
 else{delete btn.dataset.id;btn.onclick=()=>film&&detail(film.id);btn.querySelector('span').textContent='View title';}
 if(cinematic())decorateFeature(film,library,p,detail);
}

// Keep one selection per section. Background library refreshes reuse that selection.
const picked=new Map();
let section='',titles=new Map(),catalogue=null,home=null,currentId='',mode=null;
// A manual popover escapes the scrolling grid and the Home carousel's clip.
// It stays inside the original button, so the entire preview shares its
// click, context menu and remote focus. Reuse the live artwork as logos load.
// A saved title or credit can share an ID with a card on the previous
// page. Keep preview and menu data scoped to the displayed button.
export const shelfCards=new WeakMap();
let preview,lastX,lastY;
export const previewActive=()=>!!preview;
function closePreview(){
 if(!preview)return;
 const {timer,panel,frame,meter}=preview;preview=null;
 clearTimeout(timer);
 if(meter)frame.append(meter);
 if(panel)panel.replaceWith(frame);
}
function previewLayout(card){
 const shelf=card.closest('.shelf-results');
 const area=shelf||$('#gridViewport');
 // On Movies the left edge of the cards leaves the row's release year visible.
 const rect=card.getBoundingClientRect(),viewport=(area.classList.contains('with-years')?$('#grid'):area).getBoundingClientRect();
 const bounds={
  left:Math.max(8,viewport.left),right:Math.min(innerWidth-8,viewport.right),
  top:Math.max(8,(shelf||$('#catalogueScroll')).getBoundingClientRect().top),bottom:innerHeight-8
 };
 if(rect.bottom<=bounds.top||rect.top>=bounds.bottom||rect.right<=bounds.left||rect.left>=bounds.right)return;
 const size=expandedSize(innerWidth,innerHeight,document.documentElement.dataset.screen==='tv');
 const pos=expandedPosition(rect,size,bounds);
 const box={...size,left:Math.max(8,pos.left),top:Math.max(8,pos.top)};
 return {box,start:previewStart(rect,box)};
}
function expand(){
 const {card,focused}=preview;
 const group=shelfCards.get(card)||titles.get(card.dataset.id);
 if(!group||!card.isConnected||card.closest('[inert],[hidden]')||!card.matches(focused?':focus':':hover')||
    document.querySelector('dialog[open],#playbackCover')||!$('#cardMenu').hidden)return closePreview();
 // Read the grid once, before moving artwork or showing the popover.
 const layout=previewLayout(card);
 if(!layout)return closePreview();
 const art=group.art||catalogue.artwork?.[group.id]||{};
 const panel=document.createElement('div'),frame=card.querySelector('.poster');
 panel.className='expanded-preview';panel.popover='manual';
 const {box,start}=layout;
 Object.assign(panel.style,{width:box.width+'px',height:box.height+'px',left:box.left+'px',top:box.top+'px'});
 panel.style.setProperty('--preview-from',`translate(${start.x}px,${start.y}px) scale(${start.scale})`);
 panel.setAttribute('aria-hidden','true');
 panel.innerHTML=`<span class="preview-copy"><span class="preview-meta"><span class="preview-info"></span></span><span class="preview-story"></span></span>`;
 if(!group.missing&&group.kind==='movie')for(const label of formatBadges(group,continueFor(group,catalogue.playback?.positions))){
  const badge=document.createElement('span');
  badge.className='format-badge';badge.textContent=label;
  panel.querySelector('.preview-meta').append(badge);
 }
 panel.querySelector('.preview-info').textContent=[previewInfo(group,yearLabel(group,art)),group.role].filter(Boolean).join(' · ');
 panel.querySelector('.preview-story').textContent=art.overview||'';
 const meter=frame.querySelector('.film-progress');
 Object.assign(preview,{panel,frame,meter});
 frame.replaceWith(panel);panel.prepend(frame);
 if(meter)panel.append(meter);
 panel.showPopover();
}
function highlight(card,focused=false){
 if(shelfCards.has(card)){
  if(!cinematic()||!$('#previewOnPause').checked)return closePreview();
 }else if(mode!=='expanded'){
  closePreview();
  if(card)select(card.dataset.id);
  return;
 }
 if(preview&&preview.card===card){
  if(preview.panel||focused)return;
  // Wait for a pause even when crossing a single wide tile. Measure from
  // the start of the pause so slow movement counts but hand jitter doesn't.
  if(!preview.focused&&Math.hypot(lastX-preview.x,lastY-preview.y)<5)return;
 }
 closePreview();
 if(!card?.matches('.catalogue-tile')||!card.showPopover)return;
 preview={card,focused,x:lastX,y:lastY,timer:setTimeout(expand,focused?550:450)};
}
function drawPreview(g){
 const art=g.art||catalogue.artwork?.[g.id]||{},img=$('#previewImage');
 $('#previewTitle').textContent=g.title;$('#previewTitle').title=g.title;
 $('#previewBlurb').textContent=art.overview||'';
 const meta=g.kind==='movie'?(section==='collections'?['Movie',yearLabel(g,art),directorNames(g)]:[yearLabel(g,art),directorNames(g)||'Film']):(g.missing?['TV show',yearLabel(g,art)]:['Series',g.files.length+' episodes']);
 if(g.seriesId){meta.length=0;meta.push(g.season==='other'?'Other episodes':g.season===0?'Specials':'Season '+g.season,yearLabel(g,art));if(!g.missing)meta.push(g.files.length+' episode'+(g.files.length===1?'':'s'));}
 if(g.missing)meta.push('Missing from library');
 $('#previewMeta').textContent=meta.filter(Boolean).join(' · ');
 if(art.backdrop){if(img.getAttribute('src')!==art.backdrop)img.src=art.backdrop;img.hidden=false;}else{img.hidden=true;img.removeAttribute('src');}
}
export function refreshPreviewDirectors(id){
 if(section!=='collections'||!titles.get(id)?.missing||shelfCards.has(preview?.card))return;
 const group=titles.get(id);
 if(preview?.panel&&preview.card.dataset.id===id){
  preview.panel.querySelector('.preview-info').textContent=previewInfo(group,yearLabel(group,group.art));
 }
 if(mode==='classic'&&currentId===id)drawPreview(group);
}
function select(id,force=false){
 if(!mode||mode==='expanded')return;
 const g=titles.get(id);
 if(!g||(!force&&(id===currentId||home?.row==='recent')))return;
 currentId=g.id;picked.set(section,g.id);
 if(mode==='feature'){
  paintFeature(g,home.groups,catalogue,home.progressFor,home.detail);
  if(cinematic()&&home.row!=='recent'){
   for(const dot of $('#featurePicks').children)dot.setAttribute('aria-pressed',String(dot.dataset.pick===id));
   $('#grid .featured')?.classList.remove('featured');
   $('#grid .card[data-id="'+CSS.escape(id)+'"]')?.classList.add('featured');
  }
 }
 else drawPreview(g);
}
export function renderBanners(view,list,{row,groups,library,progressFor,detail}){
 closePreview();
 section=view==='home'&&row==='search'?'search':view;
 catalogue=library;currentId='';titles=new Map(list.map(g=>[g.id,g]));
 mode=bannerMode(view,row,cinematic(),$('#previewOnPause').checked,list.length>0);
 $('#browsePreview').hidden=mode!=='classic';
 if($('#browsePreview').hidden)featureImage($('#previewImage'),null);
 if(mode==='feature'){
  home={groups,progressFor,detail,row};
  $('#featurePicks').replaceChildren();
  if(cinematic()&&document.documentElement.dataset.screen==='desktop'&&row==='watch'){
   // Keep the feature useful on a new profile with no resume points yet.
   const choices=[...list];
   home.extras=new Set();
   for(const g of groups){
    if(choices.length>=5)break;
    if(library.artwork?.[g.id]?.backdrop&&!titles.has(g.id)){titles.set(g.id,g);choices.push(g);home.extras.add(g.id);}
   }
   home.picks=choices;
   if(!list.length&&choices.length)list=choices;
  }
  if(!list.length){paintFeature(groups.find(g=>g.kind==='movie'&&library.artwork?.[g.id]?.backdrop)||groups[0],groups,library,progressFor,detail);return;}
 }else{home=null;if(mode!=='classic')return;}
 const previous=picked.get(section);
 select(titles.has(previous)?previous:list[0].id,true);
}
export function bannerPage(page){
 if(!home||home.row==='recent')return;
 const ids=page?[...page.querySelectorAll('.card')].map(el=>el.dataset.id):[];
 if(!ids.includes(currentId)&&ids.length&&!home?.extras?.has(currentId))select(ids[0]);
 if(home?.picks){
  const deck=home.picks.length<=5?home.picks:ids.map(id=>titles.get(id));
  $('#featurePicks').replaceChildren(...(deck.length<2?[]:deck.map(g=>{
   const b=document.createElement('button');b.dataset.pick=g.id;
   b.setAttribute('aria-label','Show '+g.title);b.title=g.title;
   b.setAttribute('aria-pressed',String(g.id===currentId));b.onclick=()=>select(g.id);
   return b;
  })));
 }
 if(cinematic()&&currentId)page?.querySelector('.card[data-id="'+CSS.escape(currentId)+'"]')?.classList.add('featured');
}
const cardOf=e=>e.target.closest?.(':is(#grid,.discovery-grid) .card:not([disabled])');
document.addEventListener('focusin',e=>highlight(cardOf(e),true));
document.addEventListener('focusout',e=>{
 if(preview?.card===e.target)closePreview();
});
document.addEventListener('pointerdown',e=>{
 const card=cardOf(e);
 if(card!==preview?.card)closePreview();
 if(card&&!shelfCards.has(card))select(card.dataset.id);
});
document.addEventListener('pointermove',e=>{
 if(e.pointerType==='touch'||(e.clientX===lastX&&e.clientY===lastY))return;
 lastX=e.clientX;lastY=e.clientY;delete document.documentElement.dataset.remote;
 highlight(cardOf(e));
});
document.addEventListener('pointerover',e=>{
 if(mode!=='expanded'&&e.pointerType!=='touch'&&!document.documentElement.dataset.remote)highlight(cardOf(e));
});
document.addEventListener('pointerout',e=>{
 const card=preview?.card;
 if(card&&e.pointerType!=='touch'&&!document.documentElement.dataset.remote&&card.contains(e.target)&&!card.contains(e.relatedTarget))closePreview();
});
// TV navigation may scroll a newly focused tile into view during its delay.
document.addEventListener('wheel',closePreview,{passive:true});
document.addEventListener('scroll',()=>{
 if(preview?.panel||!preview?.focused)closePreview();
},true);
window.addEventListener('resize',closePreview);
window.addEventListener('blur',closePreview);
window.addEventListener('contextmenu',closePreview);
window.addEventListener('keydown',e=>{if(e.key==='Escape')closePreview();});
