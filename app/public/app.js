import {connectDualTV,roomKey} from './dual-tv.js';
import {libraryTools} from './library-tools.js';
import {searchKey} from './search.js';
import {watchUpdates} from './updates.js';
import {viewerHeaders,viewerLibrary,resolveViewer,showViewer,connectViewers} from './viewers.js';
import {paintCollections,connectCollectionsEditor,folderCard,savedCard,bindShelfArtwork,enterShelf} from './collections.js';
import {connectDirectorChoices,groupLibrary,directorCounts} from './director-links.js';
import {directorNameOrder} from './director-names.js';
import {connectSeriesDetailSeasons} from './series-detail-seasons.js';
import {connectEpisodes,episodeHeading,episodeRow,selectAfterPlayback} from './episodes.js';
import {localAirDate,seasonName,seasonBadge,seasonId,seasonShows,seasonPlayback,ownedSeasonIndex,seasonTypeAllowed,collectionSeasonCards,createSeasonLoader} from './collection-seasons.js';
import {connectBrowse,shelfCards,renderBanners,bannerPage,refreshPreviewDirectors,previewActive} from './browse.js';
import {browseView} from './browse-defaults.js';
import {favoriteCatalog,favoriteContents,favoriteSections,connectFavorites} from './favorites.js';
import {collectionLinks,sourceKey,hasCollectionTMDB,collectionPicks,pickKey} from './collection-links.js';
import {createFilmography,createMovieDirectorCredits,createShelfVotes,renderSearchLinks} from './director-filmography.js';
import {connectTV,keepFocus,pageSize,resetCataloguePosition} from './tv.js';
import {connectDirectorReview} from './directors.js';
import {connectImportJobs} from './import-jobs.js';
import {connectInboxCleanup} from './inbox-cleanup.js';
import {inboxGroups} from './inbox-review.js';
import {filmDestination,importNames,needsMovieYear} from './film-destination.js';
import {continueFor,continueList,firstEpisode,missingEpisodes,remainingCountdown} from './continue.js';
import {movieVersions} from './movie-versions.js';
import {dateLabel,yearLabel,movieSeconds,runtimeSort,shelfVoteCount,sortCatalogue,validReleaseDate} from './release-dates.js';
import {connectMovieYears} from './movie-years.js';
import {isSubtitle,isVideo,pairSubtitle,subtitleNamesForVideo,validSubtitleSuffix} from './subtitles.js';
import {createAppearance} from './theme.js';
import {connectSettings} from './settings.js';
import {buildPages,showPage,cinematic,connectCinema,connectRecommendations,renderMovieRow,landscapePageSize,decorateDetails,decorateShelves,homeTitles,posterInfo,resumeCaption} from './cinema.js';
import {connectCategories,categoryTitles,connectCardLogos} from './home-categories.js';

watchUpdates();
const appearance=createAppearance(post);
const openSettings=connectSettings();
connectDualTV(post,toast);
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let library,token,groups=[],view='home',current=null,tmdbConnecting=false,tmdbFormError='';
let continuePage=0,continueKey='',browseContext='';
let startupBusy=false;
const tools=libraryTools({post,esc,toast,load,detail,renderCatalogue,watched,library:()=>library,groups:()=>groups,browseDefaults:()=>browse.defaults});
const playerOverlay=$('#playerOverlay');
playerOverlay.onchange=async()=>{
 playerOverlay.disabled=true;
 try{library.playerOverlay=(await post('player-overlay',{enabled:playerOverlay.checked})).enabled;}
 catch(e){toast(e.message);}
 finally{playerOverlay.checked=library.playerOverlay;playerOverlay.disabled=false;}
};
const autoMarkEpisodes=$('#autoMarkEpisodes'),episodeSaveError=$('#autoMarkEpisodesError');
// Keep focus on the checkbox while saving so the TV remote can keep navigating.
autoMarkEpisodes.onclick=e=>{if(autoMarkEpisodes.ariaBusy==='true')e.preventDefault();};
autoMarkEpisodes.onchange=async()=>{
 const profile=library.profile.id;
 autoMarkEpisodes.ariaBusy='true';episodeSaveError.hidden=true;
 try{
  const result=await post('progress/auto-mark-episodes',{enabled:autoMarkEpisodes.checked});
  if(library.profile.id===profile)library.autoMarkEpisodes=result.enabled;
 }catch(error){
  if(library.profile.id===profile){episodeSaveError.textContent=error.message;episodeSaveError.hidden=false;}
 }finally{
  autoMarkEpisodes.checked=library.autoMarkEpisodes;
  autoMarkEpisodes.ariaBusy='false';
 }
};
function showStartup(p){if(!p||startupBusy)return;document.querySelectorAll('[data-startup]').forEach(b=>b.checked=p[b.dataset.startup]);}
document.querySelectorAll('[data-startup]').forEach(b=>b.addEventListener('change',async()=>{if(startupBusy)return;startupBusy=true;const fields=[...document.querySelectorAll('[data-startup]')];fields.forEach(x=>x.disabled=true);try{library.windowStartup=await post('window-startup',{launcher:b.dataset.startup,fullscreen:b.checked});}catch(e){toast(e.message);}finally{startupBusy=false;fields.forEach(x=>x.disabled=false);showStartup(library.windowStartup);}}));
let ownedSeasons=new Map(),localSeriesIds=new Set();
let shelfCounts=new Map(),favoriteTargets=favoriteCatalog(),favoriteRevision=0,hiddenRevision=0;
const visibleDirector=name=>$('#singleMovieDirectors').checked||(shelfCounts.get(name)||0)>1;
let movieLayout='movies',openedCollectionId=null,collectionOverviewQuery='';
let fromFavorites=null;
const openCollection=()=>library.customCollections?.find(c=>c.id===openedCollectionId);
try{movieLayout=localStorage.getItem('reelroom.movieLayout')==='folders'?'folders':'movies';}catch{}
const hue=s=>[...s].reduce((n,c)=>n+c.charCodeAt(0),0)%360;
function toast(s){$('#toast').textContent=s;$('#toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').style.display='none',4000);}
async function post(route,body={},signal){
 const headers={'Content-Type':'application/json','X-Reelroom-Token':token,...viewerHeaders()};
 if(roomKey)headers['X-Lunaflix-Room']=roomKey;
 const options={method:'POST',headers,body:JSON.stringify(body),signal};
 let r=await fetch('/api/'+route,options),j=await r.json();
 // A replacement server rejects the old token before processing the action.
 // Never replay a request after a network error or an ambiguous response.
 if(r.status===403&&j.error==='Invalid session'){
  const session=await fetch('/api/session',{cache:'no-store',signal});
  if(session.ok){
   const fresh=(await session.json()).token;
   if(fresh&&fresh!==headers['X-Reelroom-Token']){
    headers['X-Reelroom-Token']=token=fresh;
    r=await fetch('/api/'+route,options);
    j=await r.json();
   }
  }
 }
 if(!r.ok)throw Object.assign(Error(j.error),r.status===429?{retryAfterMs:j.retryAfterMs}:{});
 return j;
}
function watched(g){return library.states[g.id]?.watched ?? g.files.every(f=>library.states[f.id]?.watched ?? library.states[g.seriesId]?.watched ?? false);}
function poster(g,showMissingLabel=false,hidden=false,overlay='',wide=false){
 const art=g.art||library.artwork?.[g.id];
 const image=wide&&art?.backdrop||art?.poster;
 const mark=!g.missing&&watched(g)?(wide||g.kind==='movie'?'<span class="watched-eye" aria-hidden="true"><svg class="icon" focusable="false"><use href="/icons.svg#eye"></use></svg></span>':'<span class="tick">✓</span>'):'';
 const placeholder=`<span class="year">${esc(yearLabel(g,art)||(g.kind==='movie'?'FILM':'SERIES'))}</span><span class="poster-title">${esc(g.title)}</span><span class="stamp">${g.missing?'TMDB':g.kind==='movie'?'THE FILM COLLECTION':'THE SERIES COLLECTION'}</span>`;
 const badge=g.seriesId?'<span class="season-badge" aria-hidden="true">'+seasonBadge(g.season)+'</span>':'';
 const label=showMissingLabel&&g.missing?`<span class="availability" aria-hidden="true">${hidden?'Hidden':'Not in library'}</span>`:'';
 return `<div class="poster ${image?'has-art':''}" style="--h:${hue(g.title)}">${image?`<img class="cover" src="${esc(image)}" alt="${esc(g.title)} poster" loading="lazy">${g.missing||cinematic()?`<template>${placeholder}</template>`:''}`:placeholder}${mark}${label}${badge}${overlay}</div>`;
}
function filmMeter(p){
 return p?.duration&&!p.nextUp?`<progress class="film-progress" value="${p.position}" max="${p.duration}" aria-label="Playback progress"></progress>`:'';
}
function resumeCard(g){
 const p=progressFor(g),caption=p?resumeCaption(g,p):'';
 const play=p?` data-play-file="${esc(p.file.id)}"`:'';
 const action=play?(p.nextUp?'Play next episode of':'Resume'):'Open';
 const label=[action+' '+g.title,caption,watched(g)&&'watched'].filter(Boolean).join(', ');
 const timing=`<span class="resume-copy" aria-hidden="true">${play?'<svg class="icon"><use href="/icons.svg#play"></use></svg>':''}${esc(caption)}</span>`;
 return `<button class="card resume-tile landscape-tile" data-id="${esc(g.id)}"${play} aria-label="${esc(label)}">${poster(g,false,false,filmMeter(p)+timing,true)}</button>`;
}
function recommendationCard(g,art){
 const p=g.missing?null:progressFor(g);
 const status=g.missing?'not in library':watched(g)?'watched':'';
 const label=['Open '+g.title,status,p&&resumeCaption(g,p)].filter(Boolean).join(', ');
 const cover=library.artwork?.[g.id]?.backdrop?g:{...g,art};
 return `<button class="card film-tile landscape-tile${g.missing?' missing-title':''}" data-id="${esc(g.id)}" aria-label="${esc(label)}">
  ${poster(cover,true,false,filmMeter(p),true)}
 </button>`;
}
function libraryCard(g,{home=false,row,mixed=false,linked=false,lengthOrder,showHidden=false,hidden}={}){
 if(home&&cinematic()&&row==='watch')return resumeCard(g);
 if(g.missing){
  const show=g.kind==='series',isHidden=showHidden&&hidden.has(hiddenKey(g));
  return `<button class="card missing-title ${cinematic()?'catalogue-tile landscape-tile ':''}${show?'missing-show':'missing-movie'}" data-id="${esc(g.id)}" aria-label="Open ${esc(g.title)}, ${g.seriesId?seasonName(g.season)+', ':show?'TV show, ':''}not in library${isHidden?', hidden in this collection':''}">${poster(g,true,isHidden,'',cinematic())}<h3>${esc(g.title)}</h3><p>${esc([show?'TV show':linked?'Movie':'',g.year,...g.directors].filter(Boolean).join(' · '))}</p></button>`;
 }
 const seconds=lengthOrder&&movieSeconds(g,lengthOrder);
 const runtime=lengthOrder?(seconds?Math.ceil(seconds/60)+' min':'Runtime unknown'):'';
 if(cinematic())return catalogueCard(g,runtime);
 const year=yearLabel(g,g.art||library.artwork?.[g.id]);
 const meta=g.seriesId?['TV show',year,countLabel(g.files.length,'episode')].filter(Boolean).join(' · '):mixed?(g.kind==='movie'?['Movie',year,...g.directors].filter(Boolean).join(' · '):`TV show · ${g.files.length} episode${g.files.length===1?'':'s'}`):g.kind==='movie'?[runtime,year,...g.directors].filter(Boolean).join(' · '):`${g.files.length} episodes · ${new Set(g.files.map(f=>f.season).filter(s=>s!==null)).size} seasons`;
 // Keep the title ID for the banner, focus and context menu. On Home the
 // progress shown on this card also identifies the exact file to launch.
 const progress=home?progressFor(g):null;
 const playAttr=progress?` data-play-file="${esc(progress.file.id)}"`:'';
 const action=progress?(progress.nextUp?'Play next episode of':'Resume'):'Open';
 return `<button class="card" data-id="${esc(g.id)}"${playAttr} aria-label="${action} ${esc(g.title)}${g.seriesId?', '+seasonName(g.season):''}${(g.seriesId||g.kind==='movie')&&watched(g)?', watched':''}">${poster(g)}<h3>${esc(g.title)}</h3><p>${esc(meta)}</p>${progress?progressMarkup(progress):''}</button>`;
}
function renderCatalogue(container,titles,sort){
 const lengthOrder=runtimeSort(sort)?sort:null;
 container.innerHTML='<div class="grid discovery-grid">'+titles.map(g=>libraryCard(g,{lengthOrder})).join('')+'</div>';
 if(!titles.length){
  container.innerHTML='<p class="empty-report">No titles here.</p>';
  return;
 }
 for(const [i,card] of [...container.firstChild.children].entries()){
  const title=titles[i];
  shelfCards.set(card,title);
  if(title.role)card.setAttribute('aria-label',card.getAttribute('aria-label')+', '+title.role);
  if(cinematic())cardLogos.show(card.querySelector('.poster'),title);
 }
}
function catalogueCard(g,runtime='',recent=false){
 const year=yearLabel(g,g.art||library.artwork?.[g.id]);
 const label=[g.title,posterInfo(g,year,runtime),watched(g)&&'watched'].filter(Boolean).join(', ');
 return `<button class="card landscape-tile ${recent?'recent-tile':'catalogue-tile'}" data-id="${esc(g.id)}" aria-label="Open ${esc(label)}">${poster(g,false,false,filmMeter(progressFor(g)),true)}</button>`;
}
document.addEventListener('error',e=>{
 const img=e.target,fallback=img.matches?.('.poster .cover')&&img.nextElementSibling;
 if(fallback?.localName==='template'){img.parentNode.classList.remove('has-art');fallback.replaceWith(fallback.content.cloneNode(true));img.remove();}
 if(img.id==='previewImage'||img.id==='featureImage'||img.id==='featurePoster'||img.classList?.contains('detail-backdrop'))img.hidden=true;
},true);
function detailDate(g){
 const art=library.artwork?.[g.id],date=validReleaseDate(art?.releaseDate);
 if(!date)return g.year?esc(g.year)+' · ':'';
 return (g.kind==='series'?'First aired ':'Released ')+`<time datetime="${date}">${esc(dateLabel(g,art))}</time> · `;
}
async function load(){
 const revision=favoriteRevision,hiddenAtStart=hiddenRevision,lookAtStart=cinema.revision,next=await viewerLibrary();
 if(next.profile.id!==viewerHeaders()['X-Lunaflix-Profile'])return;
 // A scan or focus refresh that started before a star click may still be in flight.
 if(revision!==favoriteRevision&&library?.profile.id===next.profile.id)next.favorites=library.favorites;
 if(hiddenAtStart!==hiddenRevision&&library?.profile.id===next.profile.id)next.hiddenCollectionTitles=library.hiddenCollectionTitles;
 applyLibrary(next,lookAtStart);
 collections();render();
}
function applyLibrary(next,lookAtStart){
 if(library?.profile.id!==next.profile.id)episodeSaveError.hidden=true;
 library=next;
 tools.sync(library);
 for(const lb of document.querySelectorAll('[data-letterboxd-profile]')){
  lb.hidden=!library.letterboxdProfile;
  if(library.letterboxdProfile)lb.href='https://letterboxd.com/'+encodeURIComponent(library.letterboxdProfile)+'/';
  else lb.removeAttribute('href');
 }
 showViewer(library);
 browse.load(library.profile.id,library.browseDefaults);
 showStartup(library.windowStartup);
 if(!playerOverlay.disabled)playerOverlay.checked=library.playerOverlay;
 if(autoMarkEpisodes.ariaBusy!=='true')autoMarkEpisodes.checked=library.autoMarkEpisodes;
 appearance.load(library.appearance);
 cinema.load(library.libraryLook,lookAtStart);
 groups=groupLibrary(library.items,library.directorLinks,library.movieDirectors);
 ownedSeasons=ownedSeasonIndex(groups,library.artwork||{});
 localSeriesIds=new Set(groups.filter(g=>g.kind==='series').map(g=>g.id));
 shelfCounts=directorCounts(groups,library.artwork);
 favoriteTargets=favoriteCatalog(shelfCounts.keys(),library.movieDirectors,library.customCollections,groups);
 $('#collectionCount').textContent=(library.customCollections||[]).length;
 $('#movieCount').textContent=groups.filter(g=>g.kind==='movie').length;
 $('#seriesCount').textContent=groups.filter(g=>g.kind==='series').length;
 showStorage();
 $('#footerStatus').textContent=`${library.items.length} FILES · MPC-BE ${library.playerFound?'READY':'NOT FOUND'}`;
 $('#notice').textContent=library.scanning?'Scanning your library…':library.scanInfo.errors?.join(' · ')||
  (!library.items.length&&!library.scanInfo.date?'Choose Rescan library in Library tools to add your movies and shows.':'');
 showArtworkStatus();
 if(library.scanning)setTimeout(load,1000);
}
function collections(preferred){
 const field=$('#collection'), saved=preferred??field.value;
 const names=view==='movie'?[...shelfCounts.keys()].filter(name=>visibleDirector(name)||(movieLayout==='folders'&&name===saved)).sort(directorNameOrder(library?.directorFamilies)):
  [...new Set(groups.filter(g=>g.kind===view).flatMap(g=>g.collections))].sort((a,b)=>a.localeCompare(b));
 $('#folderFilterLabel').textContent=view==='movie'?'Director':'Folder';
 field.innerHTML=(view==='movie'?'<option value="">All directors</option>':'<option value="">All folders</option>')+names.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');field.value=names.includes(saved)?saved:'';
}
function filtered(discoverShelves=false,splitSeasons=false){
 const q=searchKey($('#search').value.trim()),home=view==='home',mixed=view==='collections';
 const col=home||mixed?'':$('#collection').value,status=home?'':$('#status').value;
 const members=mixed?new Set(openCollection()?.members||[]):null;
 const list=groups.filter(g=>(home||(mixed?members.has(g.id):g.kind===view))
  &&(!q||searchKey([g.title,g.year,...(g.directors||[]),...(mixed?[]:g.collections)].join(' ')).includes(q))
  &&(!col||g.collections.includes(col))&&(discoverShelves||!status||splitSeasons&&g.kind==='series'||(status==='watched')===watched(g))
  &&(discoverShelves||home||!$('#missingCovers').checked||!library.artwork?.[g.id]?.poster));
 return home?continueList(list,g=>{
  const point=progressFor(g);
  return point&&point.rank!==library.experience?.hidden?.[g.id]?point:null;
 },browse.continueKind,$('#continueSort').value):list;
}
// The drawer and the inline tabs use the same status handlers and reset path.
$('#filterStatus').append($('.filters .watch-switch').cloneNode(true));
const browse=connectBrowse(()=>{if(library){collections();render();}},post,resetCataloguePosition);
const showMovieYears=connectMovieYears($('#grid'));
const readShelfVotes=createShelfVotes(ids=>post('shelf-votes',{ids}),()=>{if($('#sort').value==='highlights')render();});
const filmography=createFilmography((shelf,options,signal)=>post('directors/filmography',{shelf,...options},signal),render);
const collectionFilms=createFilmography((id,options,signal)=>post('collections/filmography',{id,...options,tvFilter:browse.collectionTV,showHidden:$('#showHiddenTitles').checked},signal),render,(id,result)=>{
 const c=library.customCollections?.find(row=>row.id===id);
 if(hasCollectionTMDB(c)&&Array.isArray(result.owned))c.members=[...new Set([...(c.manualMembers||[]),...result.owned])];
});
const seasonCache=new Map();
const seasonDates=createSeasonLoader((id,tmdbIds,signal)=>post('collections/seasons',{id,tmdbIds},signal),render,Date.now,seasonCache);
const updateShowSeasons=connectSeriesDetailSeasons($('#details'),(tmdbIds,signal)=>post('series/seasons',{tmdbIds},signal),seasonCache);
const updateRecommendations=connectRecommendations($('#details'),(groupId,signal)=>post('tmdb/recommendations',{groupId},signal),
 recommendationCard,g=>showMissingDetails(g,true),(groupId,tmdbIds,signal)=>post('tmdb/recommendation-logos',{groupId,tmdbIds},signal));
const cardLogos=connectCardLogos(ids=>post('card-logos',{ids}));
const daily=$('#dailyCategories'),dailyRows=new Map();
function dailyCardKey({title,art}){
 if(title.missing)return art;
 const progress=progressFor(title);
 return [title.id,title.title,art.tmdbId,art.logo,library.artwork?.[title.id]?.backdrop||art.backdrop,
  watched(title),progress?.position,progress?.duration];
}
const categories=connectCategories(rotate=>post('home/categories',{rotate}),(rows,logos)=>{
 const restore=keepFocus(daily),byId=new Map(groups.map(g=>[g.id,g]));
 cardLogos.seed(logos);
 const size=landscapePageSize();
 for(const [id,state] of dailyRows){
  if(rows.some(r=>r.id===id))continue;
  state.section.remove();
  dailyRows.delete(id);
 }
 rows.forEach(({id,name,titles:movies},i)=>{
  const titles=categoryTitles(movies,byId,watched);
  let state=dailyRows.get(id);
  if(!state){
   const section=document.createElement('section');
   section.className='daily-row';
   section.setAttribute('aria-labelledby','daily-'+id);
   state={section,page:0};
   dailyRows.set(id,state);
   daily.insertBefore(section,daily.children[i]||null);
  }
  const {section}=state;
  // Leave untouched rows in place as other rows acquire new matches and logos.
  const key=JSON.stringify([size,titles.map(dailyCardKey)]);
  if(key===state.key)return;
  state.key=key;
  section.hidden=!titles.length;
  const focused=section.contains(document.activeElement)?titles.findIndex(t=>t.title.id===document.activeElement.dataset.id):-1;
  if(focused>=0)state.page=Math.floor(focused/size);
  const heading=renderMovieRow(section,titles,state,recommendationCard,g=>showMissingDetails(g,true),size);
  heading.textContent=name;
  section.querySelectorAll('.card').forEach((card,n)=>{
   card.id='daily-'+id+'-'+titles[n].art.tmdbId;
  });
 });
 daily.hidden=!rows.length;
 restore();
},{daily,notify:toast});
daily.append(categories.button);
let seasonCards=new Map();
const hiddenKey=g=>(g.kind==='series'?'tv:':'movie:')+g.art.tmdbId;
const pendingHidden=new Set();
function missingTarget(g){
 const record=view==='collections'&&openCollection();
 if(!record||!g?.missing)return null;
 if(g.missingFromOwned){if(!seasonCards.has(g.id)||!record.members.includes(g.seriesId))return null;}
 else if(!hasCollectionTMDB(record)||!collectionFilms.title(g.seriesId||g.id))return null;
 return {profile:library.profile.id,id:record.id,media:g.kind==='series'?'tv':'movie',tmdbId:g.art.tmdbId,cardId:g.id,hidden:(library.hiddenCollectionTitles?.[record.id]||[]).includes(hiddenKey(g))};
}
const sameShelf=t=>view==='collections'&&openedCollectionId===t.id&&library.profile.id===t.profile;
async function toggleHidden(t,fromDialog){
 if(!sameShelf(t))return;
 const key=JSON.stringify([t.profile,t.id,t.media,t.tmdbId]);
 if(pendingHidden.has(key))return;
 pendingHidden.add(key);
 try{
  const {id,media,tmdbId,hidden}=await post('collections/hidden',{id:t.id,media:t.media,tmdbId:t.tmdbId,hidden:!t.hidden});
  if(library.profile.id!==t.profile)return;
  const shelves=library.hiddenCollectionTitles??={},keys=new Set(shelves[id]||[]),titleKey=media+':'+tmdbId;
  if(hidden)keys.add(titleKey);else keys.delete(titleKey);
  if(keys.size)shelves[id]=[...keys];else delete shelves[id];
  hiddenRevision++;
  if(!sameShelf(t))return;
  if(fromDialog?.isConnected)fromDialog.closest('dialog')?.close();
  const card=$('#grid .card[data-id="'+CSS.escape(t.cardId)+'"]');
  if(hidden&&!$('#showHiddenTitles').checked&&card&&document.activeElement===card){
   (card.nextElementSibling||card.previousElementSibling||$('#showFilters')).focus({preventScroll:true});
  }
  render();
  toast(hidden?'Hidden in this collection.':'Unhidden in this collection.');
 }catch(e){toast(e.message);}finally{pendingHidden.delete(key);}
}
const creditData=createMovieDirectorCredits(id=>post('movies/credit-directors',{tmdbId:id}),(tmdbId,names)=>{
 const id='tmdb-missing:'+tmdbId,g=collectionFilms.title(id);if(!g)return;
 g.directors=names;
 const meta=$('#grid .missing-movie[data-id="'+id+'"] p');if(meta)meta.textContent=['Movie',g.year,...names].filter(Boolean).join(' · ');
 refreshPreviewDirectors(id);
});
const favorites=connectFavorites({
 save:async(change,profile)=>{
  const result=await post('favorites',change);
  if(library.profile.id===profile){favoriteRevision++;library.favorites=result.favorites;render();if($('#details').open)detail(current);}
 },
 open:entry=>{
  if(entry.type==='title')detail(entry.id);
  else navigateTo(entry.type==='director'?'movie':'collections',entry);
 },
 toast
});
const cinema=connectCinema({post,toast,redraw:render,favorite:(type,id)=>favorites.toggle(type,id)});
$('#favoriteKind').onchange=render;
$('#grid').addEventListener('click',event=>{
 const tile=event.target.closest('[data-saved]');
 if(!tile)return;
 const entry=favorites.targets.find(f=>f.id===tile.dataset.saved&&f.type===tile.dataset.kind);
 if(!entry)return;
 if(entry.type==='title'){
  if(!entry.unavailable)return detail(entry.id);
  // Keep removed titles manageable from details even without a library record.
  const dialog=$('#missingMovieDialog');
  $('#missingMovieContent').innerHTML=`<div class="detail-copy"><h2 id="missingMovieTitle">${esc(entry.name)}</h2><p class="muted">This title is no longer in your library.</p><div class="actions"><button class="secondary">Remove from favorites</button></div></div>`;
  $('#missingMovieContent button').onclick=()=>{dialog.close();favorites.toggle('title',entry.id);};
  dialog.showModal();
 }else if(!entry.unavailable)navigateTo(entry.type==='director'?'movie':'collections',entry);
});
const creditObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
 for(const entry of entries){
  if(!entry.target.isConnected)continue;
  const movie=collectionFilms.title(entry.target.dataset.id);if(movie?.kind!=='movie')continue;const id=movie.art.tmdbId;
  if(entry.isIntersecting)creditData.show(id);else creditData.hide(id);
 }
},{root:$('#catalogueScroll')}):null;
$('#refreshCollectionMovies').onclick=()=>collectionFilms.refresh();
$('#refreshFilmography').onclick=()=>filmography.refresh();
$('#singleMovieDirectors').onchange=()=>{collections();render();};
const countLabel=(n,noun)=>`${n} ${noun}${n===1?'':'s'}`;
function showPageHeading(section,count='',location=''){
 const root=$('#catalogueHeading'),home=view==='home',label=$('#sectionLabel'),trail=$('#sectionLocation'),total=$('#catalogueCount');
 label.textContent=section;trail.hidden=!location;trail.textContent=location?(cinematic()?location:' / '+location):'';trail.title=location;
 total.hidden=!count;if(total.textContent!==count)total.textContent=count;
 if(home){root.removeAttribute('role');root.removeAttribute('aria-level');}
 else{root.setAttribute('role','heading');root.setAttribute('aria-level','1');}
 const id=home?'heading':'catalogueHeading';
 $('.library').setAttribute('aria-labelledby',id);$('#catalogueScroll').setAttribute('aria-labelledby',id);
}
function render(){
 // Navigation is live during startup. load() renders the selected view once the library arrives.
 if(!library)return;
 const restore=keepFocus($('#catalogueScroll'));
 const restoreRecent=keepFocus($('#recentGrid'));
 const row=cinema.prepare(view);
 if(view==='favorites'&&!cinematic()){navigateTo('home');return;}
 const saved=view==='favorites';
 let datedMovies;
 const folderMode=view==='movie'&&movieLayout==='folders',folder=$('#collection').value,folderOverview=folderMode&&!folder;
 tools.setCatalogue(view,cinematic()&&folderMode);
 browse.enter(saved?'favorites':browseView(view,movieLayout),folderOverview);
 creditObserver?.disconnect();creditData.clear();cardLogos.reset();
 tools.refreshShelf();
 try{
  const mixed=view==='collections',home=view==='home',movie=view==='movie';
  if(mixed&&openedCollectionId&&!openCollection()){openedCollectionId=null;$('#search').value=collectionOverviewQuery;}
  const record=mixed?openCollection():null,overview=mixed&&!record;
  const favorite=record?favoriteTargets.find('collection',record.id):folderMode&&folder?favoriteTargets.director(folder):null;
  if(!cinematic()||fromFavorites?.profile!==library.profile.id||!favorite)fromFavorites=null;
  $('#folderBack').textContent=fromFavorites?'← Favorites':'← All directors';
  $('#allCollections').textContent=fromFavorites?'← Favorites':'← All collections';
  favorites.show(library.favorites||[],favoriteTargets,favorite,library.profile.id);
  const discover=folderMode&&$('#missingDirectorMovies').checked,allowMissing=discover&&$('#status').value!=='watched';
  const canSplit=!!record&&$('#sort').value==='oldest',split=canSplit&&$('#splitCollectionSeasons').checked;
  $('#splitSeasonsField').hidden=!canSplit;
  const links=collectionLinks(record),linked=hasCollectionTMDB(record),tv=browse.collectionTV,tvScope=tv.scope;
  const hasMovieCredits=links.length>0||record?.tmdbMovies?.length>0;
  const manualSeries=!!record&&split&&!links.length&&record.members.some(id=>localSeriesIds.has(id));
  const hasTV=links.length>0||manualSeries,canDiscover=linked||manualSeries,includeTV=hasTV&&tv.enabled;
  const showCollectionMissing=canDiscover&&$('#missingCollectionMovies').checked,allowUnwatched=$('#status').value!=='watched',includeCollectionMissing=showCollectionMissing&&allowUnwatched;
  const missingSeasons=split&&includeCollectionMissing&&includeTV;
  const hidden=new Set(canDiscover?library.hiddenCollectionTitles?.[record.id]:[]),showHidden=includeCollectionMissing&&$('#showHiddenTitles').checked;
  const scope=$(linked?'#collectionDiscoveryScope':'#directorDiscoveryScope').value,releasedOnly=$(linked?'#hideUnreleasedCollectionMovies':'#hideUnreleasedDirectorMovies').checked;
  const highlights=$('#sort').value==='highlights'&&(!!record||folderMode&&!!folder);
  const directorRemote=filmography.open(allowMissing&&folder,library,scope,releasedOnly,true,'',false,highlights);
  const variant=[...links.map(sourceKey),...collectionPicks(record).map(pickKey)].join('|');
  const collectionRemote=collectionFilms.open(linked&&record.id,library,scope,releasedOnly,includeCollectionMissing,variant+(includeCollectionMissing&&includeTV?'|tv:'+tvScope:'')+(showHidden?'|hidden':''),linked,highlights);
  const remote=directorRemote||collectionRemote;
  enterShelf(overview?'collections':folderOverview?'directors':saved?'favorites':null);
  let list=overview||saved?[]:filtered(allowMissing&&folderOverview,split),shelfLibrary=library,missingCount=0;
  let sections=[],savedCount=0;
  if(saved){
   const {shelves,titles}=favoriteContents(favorites.targets,groups,library.customCollections,$('#favoriteKind').value,$('#search').value);
   list=browse.sortTitles(titles,library.artwork);
   sections=favoriteSections(list,shelves);
   savedCount=shelves.length+list.length;
  }
  if(home&&cinematic()){
   if(row==='search')list=homeTitles(groups,$('#search').value);
   else cinema.recent(homeTitles(groups),g=>catalogueCard(g,'',true));
  }
  if(remote?.titles.length){
   if(linked)for(const g of remote.titles){if(g.kind!=='movie')continue;const names=creditData.known(g.art.tmdbId);if(names!==undefined)g.directors=names;}
   const q=searchKey($('#search').value.trim());
   const extra=remote.titles.filter(g=>(showHidden||!hidden.has(hiddenKey(g)))&&(!q||searchKey([g.title,g.year,...g.directors].join(' ')).includes(q))&&(!$('#missingCovers').checked||!g.art.poster));
   missingCount=extra.length;shelfLibrary={...library,artwork:{...library.artwork,...remote.artwork}};
   list=[...list,...extra];
  }
  const loadingVotes=highlights&&(!remote?.loading||remote.ready)&&readShelfVotes(list,shelfLibrary.artwork,remote?.ownedVotes);
  if(!home&&!overview&&!saved)list=browse.sortTitles(list,shelfLibrary.artwork);
  const seasonStatus=seasonDates.set(split?record.id:null,split?seasonShows(list,shelfLibrary.artwork):[]);
  seasonCards=new Map();
  if(split){
   const today=localAirDate();
   const status=$('#status').value,artwork={...shelfLibrary.artwork};
   list=collectionSeasonCards(list,artwork,seasonDates.read,{releasedOnly,today,includeMissingSeasons:missingSeasons,owned:ownedSeasons,allowShow:id=>seasonTypeAllowed(seasonDates.type(id),tvScope)}).filter(g=>g.missing?allowUnwatched&&(showHidden||!hidden.has(hiddenKey(g))):!g.seriesId||!status||(status==='watched')===watched(g));
   for(const g of list)if(g.seriesId){seasonCards.set(g.id,g);artwork[g.id]=g.art;}
   shelfLibrary={...shelfLibrary,artwork};list=sortCatalogue(list,artwork,'oldest');missingCount=list.filter(g=>g.missing).length;
  }
  const checking=!!collectionRemote?.loading&&includeCollectionMissing,progress=collectionRemote?.progress;
  let note=remote?.error||'';
  if(!note){
   if(collectionRemote?.waiting)note='TMDB asked us to wait. Checking will resume automatically.';
   else if(checking&&progress?.total)note='Checking missing titles… '+progress.checked+' of '+progress.total+' checked.';
   else if(remote?.refreshing)note=includeTV?'Checking TMDB for new movies and TV shows…':'Checking TMDB for new movies…';
   else if(remote?.loading)note=linked?(links.length?'Loading collection credits from TMDB…':'Loading saved titles…'):'Loading directing credits from TMDB…';
   else if(loadingVotes)note='Loading TMDB vote counts…';
   else if(remote?.unverified)note='TMDB could not verify '+countLabel(remote.unverified,'title')+'. Refresh to try again.';
   else if(remote?.stale)note='TMDB could not update this list. Showing saved results.';
   else if(highlights&&list.length>1&&shelfVoteCount(list[0],shelfLibrary.artwork)==null)note='TMDB vote counts are unavailable. Showing titles A–Z.';
   else if(remote?.notice)note=remote.notice;
   else if(discover&&folder&&!allowMissing||showCollectionMissing&&!includeCollectionMissing)note='Choose All or Unwatched to include missing titles.';
  }
  if(collectionRemote?.unavailableSources?.length)note=[note,'Could not load credits for '+collectionRemote.unavailableSources.join(', ')+'.'].filter(Boolean).join(' ');
  if(collectionRemote?.truncated)note=[note,'TMDB limits each studio search to 10,000 results.'].filter(Boolean).join(' ');
  if(!note&&seasonStatus)note=seasonStatus.error||(seasonStatus.loading?'Checking season premiere dates…':seasonStatus.stale?'Some season dates are unavailable. Showing saved information.':'');
  const status=$('#filmographyStatus');status.hidden=!note;status.classList.toggle('checking',checking&&!collectionRemote.waiting||!!seasonStatus?.loading||loadingVotes);
  if(status.textContent!==note)status.textContent=note;
  const refresh=$('#refreshFilmography');refresh.hidden=!directorRemote;refresh.disabled=!!directorRemote?.loading;
  const cr=$('#refreshCollectionMovies');cr.hidden=!links.length;cr.disabled=!!collectionRemote?.loading;cr.title=(includeTV?'Check TMDB for new movies and TV shows now':'Check TMDB for new movies now')+(collectionRemote?.checkedAt?' · Last checked '+new Date(collectionRemote.checkedAt).toLocaleString():'');
  const context=JSON.stringify([view,movieLayout,openedCollectionId,overview&&$('#collectionSort').value,folder,$('#search').value,$('#status').value,$('#sort').value,$('#missingCovers').checked,split,missingSeasons,discover,showCollectionMissing,showHidden,includeTV,includeTV&&tvScope,(discover||showCollectionMissing)&&scope,(discover||showCollectionMissing)&&releasedOnly]);
  const contextKey=context+'|'+(saved?$('#favoriteKind').value:overview?browse.collectionSource:'');
  if(contextKey!==browseContext){browseContext=contextKey;resetCataloguePosition();}
  $('main').dataset.section=view;$('main').dataset.row=row;$('#catalogueToolbar').hidden=home;
  $('#gridViewport').classList.toggle('continue-viewport',home);$('#grid').classList.toggle('continue-track',home);$('#grid').style.transform='';
  $('#continueControls').hidden=!home||list.length<=pageSize();$('.hero').hidden=!home;
  $('.layout-bar').hidden=$('#movieLayouts').hidden=!movie;$('.filters').hidden=home||overview||saved&&!list.length;
  $('#folderBack').hidden=!folderMode||!folder;$('#collectionField').hidden=folderMode||mixed||saved;
  $('#sortField').hidden=cinematic();$('#sortControl').hidden=home||overview;
  $('#showFilters').hidden=saved;
  $('#singleDirectorField').hidden=!movie;
  $('#missingDirectorField').hidden=!folderMode;$('#discoveryOptions').hidden=!discover;
  $('#collectionTVFields').hidden=!hasTV;$('#collectionTVOptions').hidden=!includeTV;
  $('#collectionDiscoveryFields').hidden=!canDiscover;$('#collectionDiscoveryOptions').hidden=!showCollectionMissing;
  $('#collectionMovieScopeField').hidden=!hasMovieCredits;
  $('#collectionReleaseField').hidden=$('#collectionReleaseHint').hidden=!linked;
  $('#collectionActions').hidden=!mixed;$('#collectionTabs').hidden=$('#collectionSortControl').hidden=$('#newCollection').hidden=!overview;$('#allCollections').hidden=$('#editOpenCollection').hidden=!record;
  $('#search').placeholder=saved?'Search favorites':overview?'Search collections':record?'Search this collection':!cinematic()?'Search library':folderOverview?'Search directors':'Search';
  $('#search').setAttribute('aria-label',$('#search').placeholder);
  document.querySelectorAll('[data-layout]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.layout===movieLayout)));
  const extra=Number(!$('#collectionField').hidden&&!!folder)+Number(!$('#sortField').hidden&&$('#sort').value!==browse.defaultSort)+Number($('#missingCovers').checked)+Number(movie&&$('#singleMovieDirectors').checked!==browse.defaultShowSingles);
  const cp=browse.collectionDiscovery;
  const filterCount=extra+Number(canSplit&&split!==browse.defaultSplitSeasons)+Number(showHidden)+Number(hasTV&&showCollectionMissing&&(tv.enabled!==cp.tv.enabled||tv.enabled&&tv.scope!==cp.tv.scope))+Number(canDiscover&&(cp.showMissing!==showCollectionMissing||linked&&showCollectionMissing&&(scope!==cp.scope||releasedOnly!==cp.hideUnreleased)))+Number(folderMode&&(discover!==browse.defaultShowMissing||discover&&(scope!==browse.defaultDiscoveryScope||releasedOnly!==browse.defaultHideUnreleased)));
  $('#filterCount').textContent=filterCount;$('#filterCount').hidden=!filterCount;
  $('#grid').classList.toggle('folder-grid',overview||folderOverview);
  $('#playbackMessage').textContent=library.playback?.message||'Reading playback history…';
  $('.section-head').hidden=!home;
  renderBanners(view,overview||folderOverview?[]:list,{row,groups,library:shelfLibrary,progressFor,detail});
  if(overview){
   const all=library.customCollections||[],visible=paintCollections({collections:all,source:browse.collectionSource,groups,order:browse.sortCollections,artwork:library.artwork,query:$('#search').value,esc,cinema:cinematic()});
   showPageHeading('Collections',visible===all.length?countLabel(visible,'collection'):`${visible} of ${countLabel(all.length,'collection')}`);return;
  }
  const folderCount=folderOverview?renderFolders(list):null;
  if(cinematic()&&!home&&!saved){
   const context=record?.name||(folderMode?folder||'Directors':movie?'Movies':'TV Shows');
   const results=folderOverview?countLabel(folderCount,'director'):countLabel(list.length,split?'item':'title');
   cinema.filters(context,results,list,shelfLibrary);
  }
  if(folderOverview){showPageHeading(cinematic()?'Directors':'Movies',countLabel(folderCount,'director'));return;}
  const lengthOrder=movie&&runtimeSort($('#sort').value)?$('#sort').value:null;
  if(home){
   const label=row==='search'?'Search Results':cinematic()?'Continue Watching':'Continue watching';
   $('#continueControls').setAttribute('aria-label',label+' pages');
   showPageHeading('Home');$('#heading').innerHTML=`${label} <span>${countLabel(list.length,'title')}</span>`;
  }else if(saved){
   showPageHeading('Favorites',savedCount+' saved');
  }else{
   const count=(remote?.ready&&(!linked||includeCollectionMissing)||missingSeasons)?(list.length-missingCount)+' in library · '+missingCount+' missing':countLabel(list.length,split?'item':'title');
   const name=movie?'Movies':mixed?'Collections':cinematic()?'TV Shows':'Series';
   showPageHeading(name,count,record?.name||(folderMode?folder:''));
  }
  const titleCard=g=>libraryCard(g,{home,row,mixed,linked,lengthOrder,showHidden,hidden});
  $('#grid').innerHTML=saved?sections.map(({name,kind,items})=>{
   const shelf=kind!=='movie'&&kind!=='series';
   const cards=items.map(shelf?s=>savedCard(s,library.artwork,esc,library.directorFamilies):titleCard).join('');
   return `<section class="favorite-group" aria-labelledby="saved-${kind}"><h2 id="saved-${kind}">${name} <span>${items.length}</span></h2><div class="favorite-grid${shelf?' saved-shelves':''}">${cards}</div></section>`;
  }).join(''):list.map(titleCard).join('');
  if(movie&&!folderMode&&['oldest','newest'].includes($('#sort').value))datedMovies=list;
  if(includeCollectionMissing&&creditObserver)for(const el of document.querySelectorAll('#grid .missing-movie'))creditObserver.observe(el);
  if(home)renderContinuePages(list);
  if(cinematic()){
   const byId=new Map(list.map(g=>[g.id,g]));
   if(!$('#recentShelf').hidden)for(const group of groups)byId.set(group.id,group);
   for(const card of document.querySelectorAll('#grid .landscape-tile,#recentShelf:not([hidden]) .recent-tile')){
    const title=byId.get(card.dataset.id);
    if(title)cardLogos.show(card.querySelector('.poster'),title);
   }
  }
  $('#empty').hidden=saved?!!savedCount:!!list.length;
  if(linked&&!includeCollectionMissing)$('#empty').textContent='No library titles match these filters.';
  else if(remote){
   let message=linked?'No titles match these filters.':'No movies match these filters.';
   if(scope==='features'&&(!linked||hasMovieCredits))message+=' Choose '+(linked?'All movie credits':'All directing credits')+' to include shorts and TV movies.';
   if(releasedOnly)message+=' Turn off '+(linked?'Hide unreleased titles':'Hide unreleased movies')+' to include upcoming or undated titles.';
   $('#empty').textContent=message;
  }else $('#empty').textContent=home?continueEmptyMessage():record?(!record.members.length?'This collection is empty. Choose Edit collection to add movies or TV shows.':!groups.some(g=>record.members.includes(g.id))?'The titles in this collection are unavailable in the current library.':'No titles match these filters. Choose All to include watched and unwatched titles, or clear your search and filters.'):'No titles here yet. Try another filter or connect your drive and rescan.';
  if(hidden.size&&includeCollectionMissing&&!showHidden&&!list.length)$('#empty').textContent+=' Turn on Show hidden in Filters to include titles you hid.';
  if(home&&row==='search')$('#empty').textContent='No titles match your search.';
  if(remote?.loading&&!list.length)$('#empty').hidden=true;
  if(saved&&!savedCount)$('#empty').textContent=!library.favorites.length?'Open a movie, show, director or collection and select the heart to save it here.':$('#search').value?'No favorites match your search.':'No favorites in this category yet.';
 }finally{
  showMovieYears(datedMovies,library.artwork);
  const movies=view==='home'&&cinematic()&&row!=='search'?groups.filter(g=>g.kind==='movie'):[];
  if(!movies.length)daily.hidden=true;
  categories.update(!!movies.length,JSON.stringify([library.artworkStatus?.configured,movies.map(g=>[g.id,library.artwork?.[g.id]?.tmdbId])]));
  if(cinematic()&&(folderOverview||view==='collections'||saved))decorateShelves($('#grid'),favoriteTargets,favorites.targets);
  restore();restoreRecent();
 }
}
function letterboxdLink(g){
 if(g.kind!=='movie')return '';
 const art=library.artwork?.[g.id],direct=art?.media==='movie'&&Number.isSafeInteger(art.tmdbId)&&art.tmdbId>0;
 const url=direct?'https://letterboxd.com/tmdb/'+art.tmdbId:'https://letterboxd.com/search/films/'+encodeURIComponent(g.title+' '+g.year)+'/';
 return `<a class="secondary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${direct?'View on Letterboxd':'Search Letterboxd'} &#8599;</a>`;
}
let seasonChoices=new Map();
const pendingSeasonMarks=new Set();
const updateEpisodes=connectEpisodes($('#details'),post);
const seasonRequestKey=(profile,group,key)=>JSON.stringify([profile,group,key]);
function movieVersionHeading(id, label) {
  return `<form class="version-name" data-file="${id}">
    <strong>${esc(label)}</strong>
    <input type="text" aria-label="Version name" autocomplete="off" hidden>
    <button type="submit" class="version-action" title="Edit version name" aria-label="Edit version name, ${esc(label)}"><svg class="icon" aria-hidden="true"><use href="/icons.svg#edit"></use></svg></button>
  </form>`;
}
function editVersionName(form, editing) {
  const name = form.querySelector('strong'), input = form.querySelector('input'), button = form.querySelector('button');
  name.hidden = editing;
  input.hidden = !editing;
  button.title = editing ? 'Save version name' : 'Edit version name';
  button.setAttribute('aria-label',button.title+', '+name.textContent);
  button.querySelector('use').setAttribute('href',editing ? '/icons.svg#check' : '/icons.svg#edit');
  if (editing) {
    input.value = name.textContent;
    input.focus();
    input.select();
  } else if ($('#details').open && (form.contains(document.activeElement) || document.activeElement === document.body)) {
    button.focus({preventScroll:true});
  }
}
$('#detailContent').addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('.version-name')) return;
  event.preventDefault();
  const input = form.querySelector('input'), button = form.querySelector('button');
  if (input.hidden) { editVersionName(form,true); return; }
  if (input.readOnly) return;
  input.readOnly = true;
  button.setAttribute('aria-disabled','true');
  try {
    await post('movies/edition-labels',{labels:[{id:form.dataset.file,label:input.value}]});
    await load();
    if (form.isConnected) {
      const file = library.items.find(f=>f.id === form.dataset.file);
      form.querySelector('strong').textContent = file?.edition || 'Original version';
      editVersionName(form,false);
    }
  } catch (err) {
    toast(err.message);
    if (form.isConnected && $('#details').open) input.focus();
  } finally {
    input.readOnly = false;
    button.removeAttribute('aria-disabled');
  }
});
// Handle the editor keys before the TV remote's dialog navigation.
window.addEventListener('keydown', event => {
  const input = event.target;
  if (event.isComposing || !input.matches?.('.version-name input') || !['Enter','Escape'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (input.readOnly || event.repeat) return;
  if (event.key === 'Enter') input.form.requestSubmit();
  else editVersionName(input.form,false);
},true);
function fileRow(g,f,resumeId){
 const episode=g.kind==='series',progress=f.id===resumeId||library.playback?.positions?.[f.id]?.inProgress,seen=library.states[f.id]?.watched===true;
 const label=episode?[f.episode!=null?String(f.episode).padStart(2,'0'):'',f.episodeTitle||(f.episode!=null?'Episode '+f.episode:'Episode')].filter(Boolean).join(' · '):f.edition||'Original version';
 const id=esc(f.id);
 return `<div class="file-row" data-file="${id}"><div class="row-info">${episode ? '<strong>'+esc(label)+'</strong>' : movieVersionHeading(id,label)}<small title="${esc(f.relative)}">${(f.size/1e9).toFixed(1)} GB · ${esc(f.relative)}</small></div>${episode?`<button type="button" class="secondary episode-watched" id="episode-watched-${id}" data-id="${id}" aria-label="Watched, ${esc(label)}" aria-pressed="${seen}">${seen?'✓':'○'}</button>`:''}${episode&&progress?`<button type="button" class="secondary episode-reset" id="episode-reset-${id}" data-id="${id}" aria-label="Reset position for ${esc(label)}">Reset position</button>`:''}<button type="button" class="primary play" id="file-play-${id}" data-id="${id}">${progress?'▶ Continue':'▶ Play'}</button></div>`;
}
function seasonActions(groupId,key,seen,total,name){
 const pending=pendingSeasonMarks.has(seasonRequestKey(library.profile.id,groupId,key));
 const button=(watched,alternate=false)=>{
  const label=watched?'Mark watched':'Mark unwatched';
  return `<button type="button" role="menuitem" tabindex="-1" class="season-mark" id="season-mark-${alternate?'alt-':''}${esc(key)}" data-set-watched="${watched}" aria-disabled="${pending}" aria-label="${label} for all ${total} ${total===1?'episode':'episodes'} in ${esc(name)}">${label}</button>`;
 };
 const suffix=esc(key),label='Options for '+esc(name);
 return `<div class="season-actions" aria-busy="${pending}"><button type="button" class="secondary season-more" id="season-more-${suffix}" title="${label}" aria-label="${label}" aria-haspopup="menu" aria-controls="season-menu-${suffix}" aria-expanded="false" aria-disabled="${pending}"><svg class="icon" aria-hidden="true"><use href="/icons.svg#more"></use></svg></button><div class="season-menu" id="season-menu-${suffix}" role="menu" aria-labelledby="season-more-${suffix}" hidden>${button(seen<total)}${seen>0&&seen<total?button(false,true):''}</div></div>`;
}
const activeSeasonMenu=()=>$('#detailContent .season-more[aria-expanded="true"]');
function closeSeasonMenu(restoreFocus=false){
 const trigger=activeSeasonMenu();if(!trigger)return false;
 trigger.setAttribute('aria-expanded','false');
 document.getElementById(trigger.getAttribute('aria-controls')).hidden=true;
 if(restoreFocus)trigger.focus({preventScroll:true});
 return true;
}
function openSeasonMenu(trigger,focusFirst=true){
 if(!trigger||trigger.getAttribute('aria-disabled')==='true')return;
 closeSeasonMenu();
 const menu=document.getElementById(trigger.getAttribute('aria-controls'));
 trigger.setAttribute('aria-expanded','true');menu.hidden=false;
 const box=trigger.getBoundingClientRect(),dialog=$('#details').getBoundingClientRect();
 const below=Math.min(dialog.bottom,innerHeight)-box.bottom,above=box.top-Math.max(dialog.top,0);
 menu.classList.toggle('opens-up',below<menu.offsetHeight+10&&above>below);
 if(focusFirst)menu.querySelector('[role="menuitem"]').focus({preventScroll:true});
}
// Owned recommendations share one dialog. Leave the original grid opener intact.
const detailHistory=[];
function openTitleCard(card){
 const listed=shelfCards.get(card);
 if(listed?.missing)return showMissingDetails(listed,false,null);
 if(card.closest('#details .related')){
  detailHistory.push({id:current,selected:card.dataset.id,top:$('#details').scrollTop,
   options:$('#detailContent .title-options')?.open,seasonChoices});
 }
 detail(card.dataset.id);
}
function backFromDetails(){
 if(closeSeasonMenu(true))return true;
 while(detailHistory.length){
  const previous=detailHistory.pop();
  if(!groups.some(g=>g.id===previous.id))continue;
  detail(previous.id,false,previous);
  return true;
 }
 return false;
}
$('#details').addEventListener('cancel',e=>{if(backFromDetails())e.preventDefault();});
// Consecutive native cancels can be non-cancelable or dismiss both dialogs.
for(const dialog of [$('#details'),$('#missingMovieDialog')]){
 dialog.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||!cardMenu.hidden||e.target.matches('input,select,textarea'))return;
  e.preventDefault();
  if(!e.repeat&&(dialog.id!=='details'||!backFromDetails()))dialog.close();
 });
}
$('#details').addEventListener('close',()=>{
 if($('#details').open)return;
 detailHistory.length=0;
 if($('#details').contains(cardMenu))closeCardMenu();
});
for(const type of ['click','focusin'])document.addEventListener(type,e=>{
 const trigger=activeSeasonMenu();
 if(trigger&&!trigger.parentElement.contains(e.target))closeSeasonMenu(type==='click'&&trigger.parentElement.contains(document.activeElement));
},true);
$('#detailContent').addEventListener('keydown',e=>{
 const action=e.target.closest('.season-mark');if(!action)return;
 if(e.key==='Tab'){closeSeasonMenu(true);return;}
 if(e.key==='Home'||e.key==='End'){
  e.preventDefault();const items=action.parentElement.querySelectorAll('.season-mark');
  (e.key==='Home'?items[0]:items[items.length-1]).focus({preventScroll:true});
 }
});
function seasonList(g,ordered,current){
 const seasons=new Map();
 for(const f of ordered){
  const key=f.season==null?'other':String(f.season);
  if(!seasons.has(key))seasons.set(key,[]);
  seasons.get(key).push(f);
 }
 const cinema=cinematic();
 const renderFile=f=>{
  if(!cinema)return fileRow(g,f,current?.inProgress?current.file.id:null);
  const position=current?.file.id===f.id?current:library.playback?.positions?.[f.id];
  return episodeRow(f,library.states[f.id]?.watched===true,position,esc,tools.fresh(f));
 };
 const list='<div class="season-list">'+[...seasons].map(([key,files])=>{
  const total=files.length,seen=files.filter(f=>library.states[f.id]?.watched===true).length;
  const complete=seen===total,open=seasonChoices.get(key)??!complete;
  const name=key==='other'?'Other episodes':key==='0'?'Season 0 · Specials':'Season '+key;
  const suffix=esc(key);
  const gaps=missingEpisodes(files);
  const gapNote=gaps.length?'<span class="episode-gap">Check E'+gaps.slice(0,8).join(', E')+(gaps.length>8?'…':'')+'</span>':'';
  return `<section class="season-block" data-season="${suffix}"><div class="season-bar"><h3 class="season-heading"><button type="button" class="season-toggle" id="season-toggle-${suffix}" aria-expanded="${open}" aria-controls="season-files-${suffix}"><svg class="icon season-chevron" aria-hidden="true"><use href="/icons.svg#arrow"></use></svg><span class="season-name">${esc(name)}</span><span class="season-count">${complete?'<svg class="icon" aria-hidden="true"><use href="/icons.svg#check"></use></svg>':''}${seen} of ${total} watched</span>${gapNote}</button></h3>${seasonActions(g.id,key,seen,total,name)}</div><div class="season-files" id="season-files-${suffix}"${open?'':' hidden'}>${files.map(renderFile).join('')}</div></section>`;
 }).join('')+'</div>';
 return cinema?'<div class="episode-browser">'+episodeHeading(seasons,current?.file,library.states,seasonChoices)+list+'</div>':list;
}
async function markSeason(button){
 const block=button.closest('.season-block'),content=$('#detailContent'),profile=content.dataset.viewer,group=content.dataset.group;
 if(profile!==library.profile.id)return;
 const key=block.dataset.season,requestKey=seasonRequestKey(profile,group,key),watched=button.dataset.setWatched==='true';
 if(pendingSeasonMarks.has(requestKey))return;
 const name=block.querySelector('.season-name').textContent,actions=block.querySelector('.season-actions');
 pendingSeasonMarks.add(requestKey);actions.setAttribute('aria-busy','true');actions.querySelectorAll('button').forEach(b=>b.setAttribute('aria-disabled','true'));
 try{
  const result=await post('state/season',{groupId:group,season:key==='other'?null:Number(key),watched});
  if(library.profile.id!==profile)return;
  for(const id of result.episodeIds)library.states[id]={...library.states[id],watched};
  if(library.states[group])delete library.states[group].watched;
  if(watched&&library.playback?.confirmations){
   const ids=new Set(result.episodeIds);library.playback.confirmations=library.playback.confirmations.filter(p=>!ids.has(p.id));
  }
  render();toast(`${name} marked ${watched?'watched':'unwatched'}.`);
 }catch(error){toast(error.message);}
 finally{
  pendingSeasonMarks.delete(requestKey);
  if($('#details').open&&current===group&&library.profile.id===profile)detail(group);
 }
}
$('#detailContent').addEventListener('click',e=>{
 if(e.target.closest('#viewWholeSeries')){detail(current,true);return;}
 const more=e.target.closest('.season-more');
 if(more){if(more.getAttribute('aria-expanded')==='true')closeSeasonMenu(true);else openSeasonMenu(more);return;}
 const mark=e.target.closest('.season-mark');if(mark){if(!mark.closest('.season-menu').hidden&&mark.getAttribute('aria-disabled')!=='true'){closeSeasonMenu(true);markSeason(mark);}return;}
 const button=e.target.closest('.season-toggle');if(!button)return;
 const open=button.getAttribute('aria-expanded')!=='true';
 seasonChoices.set(button.closest('.season-block').dataset.season,open);
 button.setAttribute('aria-expanded',String(open));
 document.getElementById(button.getAttribute('aria-controls')).hidden=!open;
});
let detailSeason=null;
function addDirectorActions(container,g,names=g.directors){
 if(g.kind!=='movie'||!names?.length)return;
 const menu=container===cardMenu,credits=library.movieDirectors?.[g.id]||[];
 const targets=names.map(name=>({name,shelf:credits.find(d=>d.name===name)?.shelf||name}));
 const available=targets.filter(d=>shelfCounts.has(d.shelf));
 if(!menu)container.replaceChildren();
 for(const {name,shelf} of menu?available:targets){
  if(!menu&&container.hasChildNodes())container.append(' · ');
  if(!shelfCounts.has(shelf)){container.append(name);continue;}
  const button=document.createElement('button');
  button.textContent=menu?(available.length===1?'Go to director':'Go to director · '+name):name;
  if(menu)button.setAttribute('role','menuitem');
  else {button.className='director-link';button.title='Go to director';}
  button.onclick=()=>{
   if(menu)closeCardMenu();
   else container.closest('dialog').close();
   if($('#details').open)$('#details').close();
   navigateTo('movie',{type:'director',name:shelf});
  };
  container.append(button);
 }
}
function addMissingToCollection(g){
 // A season card has the season premiere date. Pick its parent show instead.
 if(g.missingFromOwned)return collectionEditor.open({mode:'choose',titleId:g.seriesId});
 const title=g.seriesId?collectionFilms.title(g.seriesId):g;
 if(title)collectionEditor.open({mode:'choose',tmdbTitle:title.art});
}
function showMissingDetails(g,loadDirectors,target){
  const dialog=$('#missingMovieDialog'),show=g.kind==='series',lookup=!show&&loadDirectors;
  const names=lookup?creditData.known(g.art.tmdbId):g.directors;
  const heading=g.seriesId?'TV show · '+seasonName(g.season):show?'TV show':names?.length?names.join(' · '):lookup?(names?'Director unavailable':'Loading director…'):'';
  const date=dateLabel(g,g.art);
  $('#missingMovieContent').innerHTML=`<div class="detail-top">${poster(g)}<div class="detail-copy"><div id="missingMovieDirectors" class="eyebrow">${esc(heading)}</div><h2 id="missingMovieTitle">${esc(g.title)}</h2><p class="muted">${esc([show&&date?'First aired '+date:date,'Missing from your library'].filter(Boolean).join(' · '))}</p><p>${esc(g.art.overview)}</p><div class="actions"></div></div></div>`;
  const actions=$('#missingMovieContent .actions'),searches=document.createElement('div');
  searches.className='title-searches';
  renderSearchLinks(searches,g);
  actions.append(searches);
  if(target){
   const button=document.createElement('button');button.className='secondary';button.textContent=(target.hidden?'Unhide':'Hide')+(g.missingFromOwned?' missing seasons':g.seriesId?' show':'');
   button.onclick=()=>toggleHidden(target,button);
   actions.append(button);
  }
  const add=document.createElement('button');add.className='secondary';add.textContent=g.seriesId?'Add show to collection':'Add to collection';
  add.onclick=()=>{dialog.close();addMissingToCollection(g);};
  actions.append(add);
  if(!show)addDirectorActions($('#missingMovieDirectors'),g,names);
  tools.watch(actions,g);
  if(!dialog.open)dialog.showModal();
  if(lookup&&names===undefined){
   const label=$('#missingMovieDirectors');
   creditData.request(g.art.tmdbId).then(people=>{
    if(!label.isConnected||!dialog.open)return;
    label.textContent=people?.length?people.join(' · '):'Director unavailable';
    addDirectorActions(label,g,people);
   });
  }
}
function detail(id,wholeShow=false,previous=null){
 const card=seasonCards.get(id);
 const missing=card?.missing?card:filmography.title(id)||collectionFilms.title(id);
 if(missing)return showMissingDetails(missing,collectionFilms.title(id)===missing,missingTarget(missing));
 id=card?.seriesId||id;
 const g=groups.find(g=>g.id===id);if(!g)return;
 const dialog=$('#details'),content=$('#detailContent'),same=dialog.open&&content.dataset.group===id&&content.dataset.viewer===library.profile.id;
 // A focus or artwork refresh must preserve an in-progress version rename.
 if (same && content.querySelector('.version-name input:not([hidden])')) return;
 const active=document.activeElement,restore=keepFocus(content),focusKey=same&&content.contains(active)?active.closest('.season-block')?.dataset.season:null;
 const menuKey=same?activeSeasonMenu()?.closest('.season-block')?.dataset.season:null;
 if(!dialog.open||content.dataset.viewer!==library.profile.id)detailHistory.length=0;
 if(!same||wholeShow||card&&card.id!==detailSeason?.id){seasonChoices=previous?.seasonChoices||new Map();detailSeason=wholeShow?null:card||null;}
 const episode=selectAfterPlayback(g.files,library.playback,seasonChoices);
 if(episode&&detailSeason&&episode.season!==detailSeason.season){
  // A collection can show separate season cards. Fall back to the full show
  // when the next season is outside the current collection filters.
  detailSeason=seasonCards.get(seasonId(id,episode.season))||null;
 }
 const selection=detailSeason,files=selection?g.files.filter(f=>(f.season??'other')===selection.season):g.files;
 if(!files.length&&selection){detail(id,true);return;}
 current=id;const ordered=g.kind==='movie'?movieVersions(files):files.toSorted((a,b)=>(a.season??Infinity)-(b.season??Infinity)||(a.episode??Infinity)-(b.episode??Infinity)||a.path.localeCompare(b.path));
 const seasonQueue=selection?seasonPlayback(g,files,library.playback?.positions):null;
 const firstFile=g.kind==='series'?firstEpisode(ordered):ordered[0],p=selection?seasonQueue.here:progressFor(g),openOptions=previous?.options||same&&content.querySelector('.title-options')?.open;
 content.dataset.group=id;content.dataset.viewer=library.profile.id;
 const fullSeries=view==='series'&&g.kind==='series'&&!selection;
 const seasonNote=fullSeries?'<p class="muted season-lookup-note" role="status" hidden></p>':'';
 const rows=g.kind==='series'?seasonNote+seasonList(g,ordered,p):ordered.map(f=>fileRow(g,f)).join('');
 if(selection){
  const season={...selection,files},date=dateLabel(season,season.art),play=p?.file||firstFile,next=seasonQueue.next;
  const nextButton=next?`<button class="secondary play" data-id="${esc(next.id)}">Up next · S${esc(next.season)} E${esc(next.episode)}</button>`:'';
  content.innerHTML=`<div class="detail-top">${poster(season)}<div class="detail-copy"><div class="eyebrow">${esc(seasonName(season.season))}</div><h2>${esc(g.title)}</h2><p class="muted">${esc([date?'First aired '+date:'',countLabel(files.length,'episode')].filter(Boolean).join(' · '))}</p><div class="actions"><button class="primary play" data-id="${esc(play.id)}">▶ ${p?.inProgress?'Continue':p?.nextUp?'Play next episode':'Play first episode'}</button>${nextButton}<button id="viewWholeSeries" class="secondary">View full show</button></div></div></div>${rows}`;
 }else $('#detailContent').innerHTML=`${library.artwork?.[g.id]?.backdrop?`<img class="detail-backdrop" src="${esc(library.artwork[g.id].backdrop)}" alt="">`:''}<div class="detail-top">${poster(g)}<div class="detail-copy"><div class="eyebrow">${esc(g.kind==='movie'?g.directors.join(' · '):g.collection)}</div><h2>${esc(g.title)}</h2><p class="muted">${detailDate(g)}${g.kind==='movie'?g.files.length+' available version'+(g.files.length>1?'s':''):g.files.length+' episodes'}</p><div class="actions">${p?`<button class="primary play" data-id="${p.file.id}">▶ ${p.nextUp?'Play next episode':'Continue'}</button>`:`<button class="primary play" data-id="${firstFile.id}">▶ ${g.kind==='series'?'Play first episode':'Play movie'}</button>`}<button id="toggleWatched" class="secondary">${watched(g)?'✓ Watched':'Mark watched'}</button></div><details class="title-options"${openOptions?' open':''}><summary id="titleMoreOptions">More options</summary><div>${progressFor(g)&&!progressFor(g).nextUp?`<button class="secondary" id="resetProgress">${g.kind==='series'?'Reset this episode’s position':'Reset playback position'}</button>`:''}${g.kind==='movie'?'<button class="secondary" id="moveMovie">Move to folder</button><button class="secondary" id="editDirectors">Edit directors</button>':''}<button class="secondary" id="titleCollection">Add to collection</button>${letterboxdLink(g)}<button id="fixMatch" class="secondary">Fix cover match</button></div></details><p class="muted">${esc(library.artwork?.[g.id]?.overview || '')}</p></div></div>${rows}`;
 content.dataset.kind=g.kind;
 const cinemaDetails=cinematic()&&!selection;
 if(cinemaDetails)decorateDetails(content,g,library,p,watched(g));
 if(!selection)tools.attach(content,g,p);
 const send=document.createElement('button');
 send.className='secondary send-title';
 send.innerHTML='<svg class="icon" aria-hidden="true"><use href="/icons.svg#phone"></use></svg>Send via USB-C';
 send.onclick=()=>importActivity.openUsb(p?.file?.id||firstFile.id);
 content.querySelector('.detail-copy .actions')?.append(send);
 if(g.kind==='movie'){
  const searches=document.createElement('div');
  searches.id='movieSearches';searches.className='title-searches';
  renderSearchLinks(searches,{title:g.title,year:yearLabel(g,library.artwork?.[g.id])});
  content.querySelector('.title-options .versions').after(searches);
 }
 updateRecommendations(content,cinemaDetails?g:null,library,groups,previous);
 const wasOpen=dialog.open;if(!wasOpen)dialog.showModal();
 if(!same){dialog.scrollTop=0;if(wasOpen)content.querySelector('.primary.play')?.focus({preventScroll:true});}
 if(episode&&cinematic()&&seasonChoices.get('selected')!=='all')dialog.scrollTop=0;
 updateEpisodes(files,library,seasonChoices);
 addDirectorActions(content.querySelector('.detail-copy .eyebrow'),g);
 updateShowSeasons(fullSeries?g:null,library.artwork||{},ownedSeasons);
 if(!wasOpen)return;
 if(episode){
  const play=document.getElementById('file-play-'+episode.id);
  play.focus({preventScroll:true});
  play.scrollIntoView({block:'nearest',behavior:'instant'});
  return;
 }
 if(menuKey!=null)openSeasonMenu(document.getElementById('season-more-'+menuKey),false);
 if(focusKey!=null){
  const toggle=document.getElementById('season-toggle-'+focusKey);
  if(active.closest('.season-files')&&toggle&&toggle.getAttribute('aria-expanded')==='false'){
   toggle.focus({preventScroll:true});toggle.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});return;
  }
  if(active.id&&!document.getElementById(active.id)){
   const fileId=active.closest('.file-row')?.dataset.file;
   const next=(active.matches('.season-mark')&&document.getElementById('season-more-'+focusKey))||(fileId&&document.getElementById('file-play-'+fileId))||toggle;
   if(next){next.focus({preventScroll:true});return;}
  }
 }
 if(same&&active.isConnected&&active.closest('.cast-section'))active.focus({preventScroll:true});
 else restore();
}
// Bridge the gap between episodes above all dialogs, including the rail.
// A normal launch stays on the current page until the player is ready.
function coverEpisodeChange(){
 const cover=document.createElement('div');
 cover.id='playbackCover';cover.popover='manual';
 cover.setAttribute('aria-hidden','true');
 document.body.append(cover);
 cover.showPopover?.();
 // A dropped connection must never strand the viewer on a black page.
 const timeout=setTimeout(()=>cover.remove(),32000);
 return ()=>{clearTimeout(timeout);cover.remove();};
}
let openingPlayer=false,playKey;
async function playFile(button,previousPlayKey){
 if(openingPlayer)return;
 const id=button.dataset.playFile??button.dataset.id;
 const choices=button.closest('#detailContent[data-kind="series"]')?seasonChoices:null;
 let uncover;
 openingPlayer=true;
 button.setAttribute('aria-busy','true');
 try{
  const full=!!document.fullscreenElement||(Math.abs(innerHeight-screen.height)<=2&&Math.abs(innerWidth-screen.width)<=2);
  if(previousPlayKey&&library.experience?.dim)uncover=coverEpisodeChange();
  playKey=crypto.randomUUID();
  const res=await post('play',{
   playKey,previousPlayKey,id,fullscreen:full,fromStart:button.id==='fromStart',
   tvText:document.documentElement.dataset.screen==='tv'?document.documentElement.dataset.tvText:null,
   launcher:new URL(location.href).searchParams.get('launcher')
  });
  choices?.set('played',{id,rank:res.playbackRank});
  // MPC-BE has its own window. Leave the launching page in place, including
  // any open title details, so direct plays also return to their original row.
  if(!res.playerWindow?.dual){
   if(res.playerWindow?.returnShortcut===false)toast('MPC-BE opened. Use Alt+F4 to return.');
   else if(!library.experience?.dim)toast(library.playerOverlay?'Starting playback…':'Opening in MPC-BE');
  }
  await load();
 }finally{
  uncover?.();
  openingPlayer=false;
  button.removeAttribute('aria-busy');
 }
}
document.addEventListener('click',async e=>{
 try{
  const play=e.target.closest('.play,[data-play-file]');
  if(play){await playFile(play);return;}
  const card=e.target.closest('.card');
  if(card)openTitleCard(card);
  const nav=e.target.closest('[data-view]');
  if(nav){
   if(cinematic()&&nav.dataset.view==='movie')movieLayout='movies';
   navigateTo(nav.dataset.view);
  }
  if(e.target.closest('.close')){
   const dialog=e.target.closest('dialog');
   if(dialog.id!=='details'||!backFromDetails())dialog.close();
  }
  const ep=e.target.closest('.episode-watched');
  if(ep){
   const group=current;
   await post('state',{id:ep.dataset.id,watched:!library.states[ep.dataset.id]?.watched});
   await load();
   if($('#details').open&&current===group)detail(group);
  }
  if(e.target.closest('#toggleWatched')){
   const g=groups.find(g=>g.id===current);
   await post('state',{id:g.id,watched:!watched(g)});
   await load();
   if($('#details').open&&current===g.id)detail(g.id);
  }
 }catch(err){toast(err.message);}
});
for(const id of ['search','collection','missingCovers','missingDirectorMovies','directorDiscoveryScope','hideUnreleasedDirectorMovies','missingCollectionMovies','collectionDiscoveryScope','hideUnreleasedCollectionMovies','showCollectionTV','collectionTVScope','showHiddenTitles','splitCollectionSeasons'])$('#'+id).addEventListener(id==='search'?'input':'change',render);
$('#surprise').onclick=()=>{const pool=view==='home'?groups.filter(g=>g.kind==='movie'):filtered();const list=pool.filter(g=>!watched(g));const choices=list.length?list:pool;if(choices.length)detail(choices[Math.floor(Math.random()*choices.length)].id);else toast('No titles match your filters.');};
$('#rescan').onclick=async()=>{const b=$('#rescan');b.disabled=true;b.textContent='Scanning…';try{await post('scan');await load();toast('Library refreshed');}catch(e){toast(e.message);}finally{b.disabled=false;b.textContent='Rescan library';}};
$('#blackScreen').onclick=async()=>{
 try{await post('black-screen');}catch(error){toast(error.message);}
};
$('#closeApp').onclick=()=>{
 window.close();
 setTimeout(()=>{toast('Your browser blocked closing this window. Close this tab manually.');},500);
};
$('#settings').onclick=$('#dualQuickStatus').onclick=e=>{
 if(!library)return;
 browse.open();appearance.open();showBackupStatus();
 for(const [key,value] of Object.entries(library.settings)){
  const input=$('#settingsForm').elements[key];
  if(input.type==='checkbox')input.checked=value;else input.value=value;
 }
 showArtworkStatus();$('#tmdbToken').value='';
 openSettings(e.currentTarget.id==='dualQuickStatus'?$('#dualTV'):null);
};
$('#settingsForm').onsubmit=async e=>{e.preventDefault();try{const f=e.target;await post('settings',{movies:f.movies.value,series:f.series.value,player:f.player.value,fullscreen:f.fullscreen.checked});$('#settingsDialog').close();await post('scan');await load();toast('Settings saved');}catch(e){toast(e.message);}};
$('#phoneAccess').onclick=async()=>{
 const status=$('#phoneAccessStatus');
 if(status.textContent){status.textContent='';return;}
 try{
  const response=await fetch('/api/phone-access');
  if(!response.ok)throw Error();
  const {enabled,url,code,direct,setup,fallback,fingerprint,expires,managed}=await response.json();
  if(!$('#settingsDialog').open)return;
  if(!enabled){status.textContent='Phone access is off on this PC.';return;}
  status.textContent=direct?`Open ${url} on your home Wi-Fi. Everyone on this subnet can watch and update history without a code.`:
   `On your home Wi-Fi, open ${url} and enter ${code}.`;
  if(managed){
   status.append(document.createElement('br'),'Home Wi-Fi only. No certificate installation needed. ',
    'Automatic renewal is enabled. Current certificate expires '+new Date(expires).toLocaleDateString()+'.');
  }else if(fingerprint){
   const print=document.createElement('code');
   print.textContent=fingerprint;
   status.append(document.createElement('br'),`If the name doesn’t work, use ${fallback}.`,
    document.createElement('br'),setup?`Set up iPhone or Android at ${setup}`:'Transfer Lunaflix-Home.cer from this PC.',
    document.createElement('br'),'Check the certificate’s SHA-256 fingerprint before trusting it.',
    document.createElement('br'),print,document.createElement('br'),
    'Renew before '+new Date(expires).toLocaleDateString()+'.');
  }
 }catch{status.textContent='Could not load phone access settings.';}
};
$('#settingsDialog').addEventListener('close',()=>{$('#phoneAccessStatus').textContent='';});
document.addEventListener('keydown',e=>{if(e.key==='/'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)&&!document.querySelector('dialog[open]')){e.preventDefault();($('#shelfSearch')||$('#search')).focus();}});
function navigateTo(section,shortcut=null){
 // A director credit can navigate directly from a title opened over a report.
 const leftPage=tools.leavePage();
 const returning=!leftPage&&section==='favorites'&&fromFavorites;
 fromFavorites=!leftPage&&view==='favorites'&&shortcut?{
  profile:library.profile.id,shortcut,query:$('#search').value,scope:$('#favoriteKind').value,
  order:$('#sort').value,top:$('#catalogueScroll').scrollTop
 }:null;
 enterShelf(null);window.scrollTo({top:0,behavior:'instant'});
 if(view==='collections'||section==='collections'||shortcut||cinematic())$('#search').value='';
 if(section==='favorites'){
  $('#favoriteKind').value=returning?.scope||'all';
  if(returning){
   $('#search').value=returning.query;
   browse.enter('favorites');browse.restoreFavoriteOrder(returning.order);
  }
 }
 view=section;collectionOverviewQuery='';openedCollectionId=shortcut?.type==='collection'?shortcut.id:null;
 if(shortcut?.type==='director')movieLayout='folders';
 collections(shortcut?.type==='director'?shortcut.name:'');render();
 if(returning){
  const {id,type}=returning.shortcut;
  $('#catalogueScroll').scrollTop=returning.top;
  ($('#grid [data-saved="'+CSS.escape(id)+'"][data-kind="'+type+'"]')||$('#favoriteKind')).focus({preventScroll:true});
 }
 if(shortcut)($('#grid .card')||$(shortcut.type==='director'?'#folderBack':'#allCollections')).focus({preventScroll:true});
}
function renderFolders(list){
 const buckets=new Map();
 for(const g of list)for(const name of g.collections){if(!buckets.has(name))buckets.set(name,[]);buckets.get(name).push(g);}
 const entries=browse.sortDirectors([...buckets].filter(([name])=>visibleDirector(name)),shelfCounts,library.directorFamilies);
 // A watch filter changes the count, but the artwork still represents the full shelf.
 const covers=new Map();
 if(cinematic())for(const movie of groups){
  if(movie.kind!=='movie')continue;
  for(const name of movie.collections){
   if(!covers.has(name))covers.set(name,[]);
   covers.get(name).push(movie);
  }
 }
 $('#grid').innerHTML=entries.map(([name,movies])=>folderCard(name,movies,library.artwork,esc,shelfCounts.get(name),cinematic(),covers.get(name),library.directorFamilies)).join('');
 $('#empty').hidden=!!entries.length;$('#empty').textContent=buckets.size&&!entries.length?'Only directors with one movie match. Enable “Show directors with only one movie” in Filters to see them.':'No directors match these filters.';
 return entries.length;
}
bindShelfArtwork($('#grid'));
$('#navDirectors').onclick=()=>{movieLayout='folders';navigateTo('movie');};
document.querySelectorAll('[data-layout]').forEach(button=>button.addEventListener('click',()=>{
 enterShelf(null);
 movieLayout=button.dataset.layout;
 try{localStorage.setItem('reelroom.movieLayout',movieLayout);}catch{}
 collections('');
 render();
}));
$('#folderBack').onclick=()=>{
 if(fromFavorites){navigateTo('favorites');return;}
 const previous=$('#collection').value;collections('');render();
 const target=$('#grid [data-folder="'+CSS.escape(previous)+'"]')||$(cinematic()?'#navDirectors':'#movieLayouts [aria-pressed=true]');
 target?.focus({preventScroll:true});
 if(target?.closest('#grid'))target.scrollIntoView({block:'nearest',behavior:'instant'});
};
document.addEventListener('click',e=>{const folder=e.target.closest('[data-folder]');if(folder){$('#collection').value=folder.dataset.folder;render();($('#grid .card')||$('#folderBack')).focus({preventScroll:true});}});
function enterCollection(id){
 if(!library.customCollections?.some(c=>c.id===id))return;
 if(!openedCollectionId)collectionOverviewQuery=$('#search').value;
 openedCollectionId=id;$('#search').value='';render();($('#grid .card')||$('#allCollections')).focus({preventScroll:true});
}
function leaveCollection(){
 if(fromFavorites){navigateTo('favorites');return;}
 const previous=openedCollectionId;openedCollectionId=null;$('#search').value=collectionOverviewQuery;render();
 const target=previous&&$('#grid [data-collection-id="'+CSS.escape(previous)+'"]')||$('#newCollection');
 target.focus({preventScroll:true});if(target.closest('#grid'))target.scrollIntoView({block:'nearest',behavior:'instant'});
}
const collectionEditor=connectCollectionsEditor({
 data:()=>library.customCollections||[],groups:()=>groups,post,load,esc,toast,
 onSaved:(record,mode)=>{if(view==='collections'&&mode==='create')enterCollection(record.id);},
 onDeleted:()=>{if(view==='collections')$('#newCollection').focus({preventScroll:true});}
});
$('#allCollections').onclick=leaveCollection;
$('#newCollection').onclick=()=>collectionEditor.open();
$('#editOpenCollection').onclick=()=>collectionEditor.open({mode:'edit',collectionId:openedCollectionId});
$('#manageCollections').onclick=()=>{$('nav [data-view=collections]').click();$('#newCollection').focus({preventScroll:true});};
document.addEventListener('click',e=>{
 const tile=e.target.closest('#grid [data-collection-id]');if(tile)enterCollection(tile.dataset.collectionId);
 if(e.target.closest('#titleCollection'))collectionEditor.open({mode:'choose',titleId:current});
});
try{token=(await(await fetch('/api/session')).json()).token;await resolveViewer();await load();}catch(e){$('#notice').textContent='Could not reach the local library. Restart Lunaflix. '+e.message;}

function showArtworkStatus(){const s=library.artworkStatus||{};const summary=s.running?'Updating TMDB details · '+s.done+' / '+s.total:s.configured?s.matched+' covers cached'+(s.unmatched?' · '+s.unmatched+' titles need a closer match':''):'Not connected';$('#tmdbStatus').textContent=tmdbFormError||summary+(s.error?' · '+s.error:'');$('#artworkProgress').textContent=s.running?summary:s.error||'';$('#retryCovers').disabled=!s.configured||s.running;$('#removeTmdb').disabled=!s.configured||s.running;$('#connectTmdb').disabled=!!s.running||tmdbConnecting;$('#tmdbToken').placeholder=s.configured?'Token saved securely — paste only to replace':'Paste your token here';}
$('#tmdbForm').onsubmit=async e=>{e.preventDefault();const b=$('#connectTmdb');tmdbConnecting=true;tmdbFormError='';b.disabled=true;b.textContent='Connecting…';try{await post('tmdb/token',{token:$('#tmdbToken').value});$('#tmdbToken').value='';await load();toast('Connected. Cover art, dates and director credits will update automatically.');}catch(e){tmdbFormError=e.message;$('#tmdbStatus').textContent=e.message;}finally{tmdbConnecting=false;b.textContent='Connect to TMDB';b.disabled=!!library?.artworkStatus?.running;}};
$('#retryCovers').onclick=async()=>{try{await post('tmdb/sync');await load();}catch(e){toast(e.message);}};
$('#removeTmdb').onclick=async()=>{try{await post('tmdb/remove');$('#tmdbToken').value='';await load();toast('Disconnected. Cached covers remain available.');}catch(e){toast(e.message);}};
let artworkPollBusy=false;
setInterval(async()=>{if(artworkPollBusy||!library)return;artworkPollBusy=true;try{const r=await fetch('/api/artwork');if(!r.ok)return;const data=await r.json();const changed=data.scanDate!==library.scanInfo.date||data.formatRevision!==library.formatRevision||data.collectionTVRevision!==library.collectionTVRevision||data.directorRevision!==library.directorRevision||JSON.stringify(data.artwork)!==JSON.stringify(library.artwork);if(changed){await load();if($('#details').open)detail(current);}else{library.artworkStatus=data.status;showArtworkStatus();}}catch{}finally{artworkPollBusy=false;}},2500);

const matchDialog=$('#matchDialog'),matchHelp=matchDialog.querySelector('p');
const coverHelp=matchHelp.textContent;
let matchContext;
matchDialog.addEventListener('close',()=>{if(!matchDialog.open)matchContext=null;});
function openMatchDialog(title,context){
 matchContext=context;
 matchDialog.querySelector('h2').textContent=context.entry?'Fix TMDB match':'Fix cover match';
 matchHelp.textContent=context.entry?'Search by title or paste a TMDB movie link. Your choice updates the filename and suggests a director folder before import.':coverHelp;
 $('#matchQuery').value=title.replace(/\s*\(.+$/,'');
 $('#matchSearch').disabled=false;$('#matchResults').replaceChildren();$('#matchMessage').textContent='';
 matchDialog.showModal();
 $('#matchQuery').select();
 if(context.entry)$('#matchForm').requestSubmit();
}
document.addEventListener('click',e=>{
 if(e.target.id==='fixMatch')openMatchDialog(groups.find(g=>g.id===current).title,{groupId:current});
});
function importMatchArgs({file}){
 return {sourceId:file.sourceId,name:file.name,kind:'movie',action:file.action};
}
async function requestMatch(message,work,button){
 const context=matchContext;
 if(!matchDialog.open||context.busy)return;
 const active=()=>matchDialog.open&&matchContext===context;
 context.busy=true;$('#matchSearch').disabled=true;$('#matchMessage').textContent=message;
 if(button){button.disabled=true;button.textContent=message;}
 try{await work(context,active);}
 catch(err){if(active())$('#matchMessage').textContent=err.message;}
 finally{
  context.busy=false;
  if(active())$('#matchSearch').disabled=false;
  if(button){button.disabled=false;button.textContent='Use this match';}
 }
}
$('#matchForm').onsubmit=e=>{
 e.preventDefault();
 requestMatch('Searching TMDB…',async({entry,groupId},active)=>{
  $('#matchResults').replaceChildren();
  const query=$('#matchQuery').value;
  const {results}=entry?await post('import/search',{...importMatchArgs(entry),query}):await post('tmdb/search',{groupId,query});
  if(!active())return;
  $('#matchMessage').textContent=results.length?'Select the correct title below.':'No results. Try a shorter title or paste a TMDB link.';
  $('#matchResults').innerHTML=results.map(r=>`<div class="match-result">${r.poster?`<img src="${esc(r.poster)}" alt="${esc(r.title)} poster">`:'<div class="no-cover">No poster</div>'}<div><strong>${esc(r.title)}${r.year?' ('+esc(r.year)+')':''}</strong><p class="muted">${esc(r.overview.slice(0,230))}</p><button class="primary" data-match-id="${esc(r.id)}">Use this match</button></div></div>`).join('');
 });
};
$('#matchResults').onclick=e=>{
 const choose=e.target.closest('[data-match-id]');if(!choose)return;
 const tmdbId=Number(choose.dataset.matchId);
 requestMatch(matchContext.entry?'Looking up directors…':'Saving cover…',async({entry,groupId},active)=>{
  if(entry){
   const suggestion=await post('import/suggest',{...importMatchArgs(entry),tmdbId});
   if(!active()||!importDialog.open||!importQueue.includes(entry))return;
   applyImportMatch(entry,suggestion);
   matchDialog.close();
  }else{
   await post('tmdb/select',{groupId,tmdbId});await load();
   if(active()){matchDialog.close();detail(groupId);toast('Cover match saved');}
  }
 },choose);
};
let selectedImportFiles=[];
const importActivity=connectImportJobs({post,toast,load,esc,showInbox,library:()=>library});
let importSubmitting=false,importGeneration=0,importQueue=[],lastApproval=null;
const importDialog=$('#importDialog');
let importFolderOptions=[];
function previewImportTarget(){
 const series=$('#importKind').value==='series';
 $('#importTarget').hidden=!series;
 if(series){const relative=seriesDestination();$('#importTarget').textContent='File in '+library.settings.series+(relative?' / '+relative:'');}
}
function seriesDestination(){
 const mode=$('#importFolder').value;
 return mode.startsWith('folder:')?mode.slice(7):$('#importNew').value.trim();
}
function fillSeriesPath(){
 const show=$('#importShow').value.trim(),season=$('#importSeason').value;
 const existing=importFolderOptions.find(f=>f.split('/')[0]===show&&f.split('/').length===2&&new RegExp('^(?:Season|S|Staffel) ?0*'+Number(season)+'$','i').test(f.split('/')[1]));
 $('#importNew').value=show?(season!==''?(existing||show+'/Season '+season.padStart(2,'0')):show):'';
 previewImportTarget();
}
function importDestination(){
 const mode=$('#importFolder').value,series=$('#importKind').value==='series',creating=series&&(mode==='new'||mode==='unsorted');
 $('#importFolder').closest('label').hidden=!series;
 $('#importFolder').disabled=!series;
 $('#importNewLabel').hidden=!creating;
 $('#importNew').required=creating;
 $('#seriesFolderHelper').hidden=!series||!creating;
 $('#importSeason').disabled=!series||!creating;
 $('#newSeason').hidden=!series||!mode.startsWith('folder:');
 $('#importHint').textContent=series?'Check the suggested show and season before importing. Episode numbers and titles come from the filenames. The year is optional.':'Review the destination for each film. You can change any suggestion before importing.';
 previewImportTarget();
}
$('#importShow').oninput=fillSeriesPath;
$('#importSeason').oninput=fillSeriesPath;
$('#importNew').oninput=previewImportTarget;
$('#newSeason').onclick=()=>{
 const show=$('#importFolder').value.slice(7).split('/')[0];
 $('#importShow').value=show;
 const seasons=importFolderOptions.filter(f=>f.split('/')[0]===show).map(f=>f.split('/')[1]?.match(/^(?:Season|S|Staffel) ?(\d+)$/i)?.[1]).filter(Boolean).map(Number);
 $('#importSeason').value=String(seasons.length?Math.max(...seasons)+1:1);
 $('#importFolder').value='new';fillSeriesPath();importDestination();
};
async function prepareReview(){
 const generation=++importGeneration,kind=$('#importKind').value;
 $('#importSubmit').disabled=true;
 const result=await post('import/folders',{kind});
 if(generation!==importGeneration||!importDialog.open)return;
 importFolderOptions=result.folders;
 $('#existingShows').innerHTML=kind==='series'?[...new Set(result.folders.map(f=>f.split('/')[0]))].map(f=>`<option value="${esc(f)}"></option>`).join(''):'';
 $('#importFolder').innerHTML=kind==='series'?'<option value="unsorted">New series folder (unsorted)</option>'+result.folders.map(f=>`<option value="folder:${esc(f)}">${esc(f)}</option>`).join('')+'<option value="new">Create a new folder…</option>':'';
 importDestination();
 await prepareImports(generation,kind);
}
$('#addMedia').onclick=async()=>{
 if(importSubmitting)return;
 $('#importSubmit').textContent='Approve & import';
 lastApproval=null;$('#importNew').value='';$('#importShow').value='';$('#importSeason').value='';
 selectedImportFiles=[];importQueue=[];$('#importRows').innerHTML='';$('#importMessage').textContent='';$('#importSubmit').disabled=true;
 openDownloads();
};
$('#importFolder').onchange=importDestination;
$('#importKind').onchange=async()=>{$('#importNew').value='';$('#importShow').value='';$('#importSeason').value='';try{await prepareReview();}catch(e){$('#importMessage').textContent=e.message;}};
function movieDestination({file,suggestion},replacePath){
 return filmDestination({root:library.settings.movies,folders:importFolderOptions,suggestion,replacePath,sourceName:file.name,onChange:updateSubtitleNames});
}
function offerImportMatch(entry){
 if(entry.file.action!=='add'||!entry.destination?.needsFolder||!library.artworkStatus?.configured)return;
 const button=document.createElement('button');
 button.type='button';button.className='secondary';button.textContent='Fix TMDB match';
 button.onclick=()=>openMatchDialog(entry.suggestion.title,{entry});
 const note=entry.row.querySelector('[data-import-note]'),actions=document.createElement('div');
 actions.className='import-match';note.replaceWith(actions);actions.append(note,button);
}
function applyImportMatch(entry,suggestion){
 const {row}=entry;
 // Reserve the other rows as they are now, including any hand-edited names.
 const others=importQueue.filter(other=>other!==entry&&!other.subtitle).map(other=>other.row.querySelector('[data-import-name]').value.trim());
 const name=importNames('movie',library.items,others)(suggestion.name,'add');
 const next=movieDestination({file:entry.file,suggestion});
 row.querySelector('[data-import-name]').value=name;
 row.querySelector('[data-import-note]').textContent=suggestion.note+(needsMovieYear('movie',name)?' Year unknown — please add (YYYY).':'');
 row.querySelector('.import-match button').textContent='Change TMDB match';
 entry.destination.element.replaceWith(next.element);
 entry.destination=next;entry.suggestion=suggestion;entry.matchId=suggestion.tmdbId;
 updateSubtitleNames();
}
async function prepareImports(generation,kind){
 importQueue=[];$('#importRows').innerHTML='';$('#importSubmit').disabled=true;$('#importSubmit').textContent='Approve & import';
 const selected=selectedImportFiles;
 if(selected.length>300){$('#importMessage').textContent='Choose up to 300 files at a time.';return;}
 $('#importMessage').textContent=selected.length?(kind==='movie'?'Looking up film titles and directors…':'Looking up series titles…'):'';
 const videos=selected.filter(f=>isVideo(f.name)),subtitles=selected.filter(f=>isSubtitle(f.name));
 if(selected.length&&!videos.length){$('#importMessage').textContent='Select the matching video files together with their subtitles.';return;}
 if(videos.length+subtitles.length!==selected.length){$('#importMessage').textContent='Supported subtitles: SRT, ASS, SSA and VTT.';return;}
 const reserveName=importNames(kind,library.items);
 for(const file of videos){
  try{
   const replacement=file.action==='replace'?file.duplicates.find(d=>d.id===file.replaceId):null;
   const suggestion=replacement&&kind==='movie'?{}:await post('import/suggest',{kind,name:file.name,sourceId:file.sourceId,action:file.action,replaceId:file.replaceId});
   if(replacement){suggestion.name=replacement.name.replace(/\.[^.]+$/,'.'+file.name.split('.').pop().toLowerCase());suggestion.note='Replaces '+replacement.path;}
   const name=reserveName(suggestion.name,file.action);
   if(name!==suggestion.name){
    suggestion.name=name;
    if(file.action!=='second')suggestion.note='Same movie in this import. This copy will be saved as a separate version.';
    else if(kind==='series')suggestion.note='Additional version. Existing files are kept.';
   }
   if(generation!==importGeneration||!importDialog.open)return;
   const index=importQueue.length,entry={file,suggestion};importQueue.push(entry);
   $('#importRows').insertAdjacentHTML('beforeend',`<div class="import-row"><small>${esc(file.name)} · ${(file.size/1e9).toFixed(2)} GB</small><label>Filename on HDD<input data-import-name="${index}" value="${esc(suggestion.name)}" ${file.action==='replace'?'readonly':''} required></label><small data-import-note>${esc(suggestion.note)}${needsMovieYear(kind,name)?' Year unknown — please add (YYYY).':''}</small></div>`);

   if(kind==='movie'){
    entry.row=$('#importRows').lastElementChild;
    entry.destination=movieDestination(entry,replacement?.path);
    entry.row.append(entry.destination.element);
   }
  }catch(e){if(generation!==importGeneration)return;$('#importMessage').textContent=e.message;return;}
 }
 if(kind==='movie')importQueue.forEach(offerImportMatch);
 if(kind==='series'&&importQueue.length){
  const normalize=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const proposed=importQueue[0].suggestion.title;
  const show=importFolderOptions.map(f=>f.split('/')[0]).find(f=>normalize(f)===normalize(proposed))||proposed;
  const seasons=importQueue.map(f=>f.suggestion.episode.match(/^S(\d+)E/i)?.[1]);
  const sameSeason=seasons.every(s=>s!==undefined&&Number(s)===Number(seasons[0]));
  $('#importShow').value=show;$('#importSeason').value=sameSeason?String(Number(seasons[0])):'';
  if(['new','unsorted'].includes($('#importFolder').value))fillSeriesPath();
 }
 for(const file of subtitles){
  const pair=pairSubtitle(file.name,videos.map(v=>v.name),file.webkitRelativePath),index=importQueue.length;
  const entry={file,subtitle:true};importQueue.push(entry);
  $('#importRows').insertAdjacentHTML('beforeend',`<div class="import-row"><small>Subtitle: ${esc(file.webkitRelativePath||file.name)}</small><label>Matching video<select data-sub-video="${index}" required><option value="">Choose matching video…</option>${videos.map((v,i)=>`<option value="${i}" ${pair.index===i?'selected':''}>${esc(v.name)}</option>`).join('')}</select></label><label>Language / variant suffix (optional)<input data-sub-suffix="${index}" value="${esc(pair.suffix)}" placeholder=".en or .de.forced"></label><label>Subtitle filename on HDD<input data-import-name="${index}" readonly required></label></div>`);
  if(kind==='movie'){
   entry.target=document.createElement('output');entry.target.className='import-path';
   $('#importRows').lastElementChild.append(entry.target);
  }
 }
 updateSubtitleNames();
 $('#importMessage').textContent=selected.length?'Review filenames, subtitle pairings and destinations before approving. Verified sources will be deleted from Downloads.':'';
 $('#importSubmit').disabled=!importQueue.length;
}
$('#importForm').onsubmit=async e=>{
 e.preventDefault();if(importSubmitting||$('#importSubmit').disabled||!importQueue.length)return;
 const kind=$('#importKind').value;
 updateSubtitleNames();
 const names=importQueue.map((entry,i)=>$(`[data-import-name="${i}"]`).value.trim());
 for(let i=0;i<importQueue.length;i++)if(importQueue[i].subtitle&&!names[i]){$('#importMessage').textContent='Choose a video for every subtitle and use a suffix such as .en or .de.forced.';return;}
 for(let i=0;i<names.length;i++){
  if(!(isVideo(names[i])||isSubtitle(names[i]))||names[i].split('.').pop().toLowerCase()!==importQueue[i].file.name.split('.').pop().toLowerCase()){$('#importMessage').textContent='Keep each file’s original extension.';return;}
  if(needsMovieYear(kind,names[i])){$('#importMessage').textContent='Please use (Year) Title.ext for each movie, for example (2016) Arrival.mkv.';return;}
 }
 const files=importQueue.map((entry,i)=>{
  const {sourceId,action,replaceId}=entry.file;
  const approved={sourceId,name:names[i]};
  if(entry.subtitle)approved.videoSourceId=importQueue[Number($(`[data-sub-video="${i}"]`).value)].file.sourceId;
  else {
   Object.assign(approved,{action,replaceId});
   if(kind==='movie'&&action!=='replace'){
    approved.folder=entry.destination.folder();
    if(entry.matchId)approved.matchId=entry.matchId;
    const links=entry.destination.directorLinks();
    if(links)approved.directorLinks=links;
   }
  }
  return approved;
 });
 const payload={kind,files,...(kind==='series'?{folder:seriesDestination()}:{})},signature=JSON.stringify(payload);
 if(lastApproval?.signature!==signature)lastApproval={signature,id:crypto.randomUUID()};
 importSubmitting=true;$('#importFields').disabled=true;$('#importSubmit').disabled=true;
 $('#importMessage').textContent='Starting import…';
 try{
  const job=await post('import/jobs',{...payload,requestId:lastApproval.id});
  importActivity.track(job);
  if(importDialog.open)importDialog.close();
  toast(job.status==='queued'?'Import queued. You can add another.':'Import started in the background.');
 }catch(err){if(importDialog.open)$('#importMessage').textContent=err.message;else toast(err.message);}
 finally{importSubmitting=false;$('#importFields').disabled=false;$('#importSubmit').disabled=false;}
};

// Card actions apply to the title group, including every episode of a series.
const cardMenu=document.createElement('div');
cardMenu.id='cardMenu';cardMenu.hidden=true;cardMenu.setAttribute('role','menu');
cardMenu.setAttribute('aria-label','Title actions');document.body.append(cardMenu);
let menuGroup=null,menuCard=null,menuMissing=null,menuRemote=null,menuSeason=null;
function closeCardMenu(restore=false){
 cardMenu.hidden=true;
 if(cardMenu.parentElement!==document.body)document.body.append(cardMenu);
 if(restore&&(menuCard?.isConnected||menuMissing&&sameShelf(menuMissing)))(menuCard.isConnected?menuCard:$('#grid .card[data-id="'+CSS.escape(menuGroup)+'"]'))?.focus({preventScroll:true});
}
function openCardMenu(card,x,y){
 const dialog=card.closest('dialog');
 if(dialog&&(!card.closest('#details .related')||card.matches('.missing-title')))return;
 const g=shelfCards.get(card)||seasonCards.get(card.dataset.id)||groups.find(g=>g.id===card.dataset.id)||collectionFilms.title(card.dataset.id)||filmography.title(card.dataset.id);
 menuSeason=g?.seriesId?g:null;
 menuMissing=shelfCards.has(card)?null:missingTarget(g);menuRemote=g?.missing?g:null;
 if(!g){closeCardMenu();return;}
 menuGroup=g.id;menuCard=card;
 const scope=g.kind==='series'?'entire series':'movie';
 if(menuRemote)cardMenu.innerHTML=`<div class="menu-title">${esc(g.title)}${menuSeason?' · '+esc(seasonName(g.season)):''}</div>${menuMissing?`<button role="menuitem" data-action="visibility">${menuMissing.hidden?'Unhide':'Hide'}${g.missingFromOwned?' missing seasons':menuSeason?' show':''}</button>`:''}<button role="menuitem" data-action="collection">${menuSeason?'Add show to collection':'Add to collection'}</button><button role="menuitem" data-action="details">Open details</button>`;
 else if(menuSeason)cardMenu.innerHTML=`<div class="menu-title">${esc(g.title)} · ${esc(seasonName(g.season))}</div><button role="menuitem" data-action="watched">Mark season watched</button><button role="menuitem" data-action="unwatched">Mark season unwatched</button><button role="menuitem" data-action="details">Open season</button>`;
 else cardMenu.innerHTML=`<div class="menu-title">${esc(g.title)}</div><button role="menuitem" data-action="watched">Mark ${scope} watched</button><button role="menuitem" data-action="unwatched">Mark ${scope} unwatched</button><div class="menu-divider"></div>${g.kind==='movie'?'<button role="menuitem" data-action="move">Move to folder</button>':''}<button role="menuitem" data-action="collection">Add to collection</button><button role="menuitem" data-action="cover">Fix cover match</button>${progressFor(g)&&!progressFor(g).nextUp?`<button role="menuitem" data-action="reset-progress">${g.kind==='series'?'Reset position: '+esc(progressLabel(progressFor(g))):'Reset playback position'}</button>`:''}<button role="menuitem" data-action="details">Open details</button>`;
 if(!menuRemote&&!menuSeason&&progressFor(g))cardMenu.insertAdjacentHTML('beforeend','<button role="menuitem" data-action="dismiss">'+tools.dismissLabel(g,progressFor(g))+'</button>');
 addDirectorActions(cardMenu,g);
 // A modal makes the rest of the page inert, including menus in the body.
 (dialog||document.body).append(cardMenu);
 cardMenu.hidden=false;
 cardMenu.style.left=Math.max(8,Math.min(x,innerWidth-cardMenu.offsetWidth-8))+'px';
 cardMenu.style.top=Math.max(8,Math.min(y,innerHeight-cardMenu.offsetHeight-8))+'px';
 cardMenu.querySelector('button').focus();
}
document.addEventListener('contextmenu',e=>{const card=e.target.closest('.card');if(!card){closeCardMenu();return;}e.preventDefault();openCardMenu(card,e.clientX,e.clientY);});
document.addEventListener('pointerdown',e=>{if(!cardMenu.contains(e.target))closeCardMenu();});
window.addEventListener('resize',()=>closeCardMenu());
window.addEventListener('blur',()=>closeCardMenu());
document.addEventListener('scroll',e=>{if(!cardMenu.contains(e.target))closeCardMenu();},true);
document.addEventListener('keydown',e=>{
 const card=e.target.closest('.card');
 if(card&&(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))){e.preventDefault();const r=card.getBoundingClientRect();openCardMenu(card,r.left+20,r.top+20);return;}
 if(cardMenu.hidden)return;
 if(e.key==='Escape'){e.preventDefault();closeCardMenu(true);}
 else if(e.key==='Tab')closeCardMenu(true);
 else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
  e.preventDefault();const buttons=[...cardMenu.querySelectorAll('button')],i=buttons.indexOf(document.activeElement);
  buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus();
 }
});
cardMenu.addEventListener('click',async e=>{
 const action=e.target.closest('[data-action]')?.dataset.action;if(!action)return;
 closeCardMenu(true);
 if(menuRemote){
  const listed=shelfCards.get(menuCard);
  if(!listed&&(menuMissing&&!sameShelf(menuMissing)||(menuSeason?!seasonCards.get(menuGroup)?.missing:!collectionFilms.title(menuGroup)&&!filmography.title(menuGroup))))return;
  if(action==='collection')addMissingToCollection(menuRemote);
  else if(action==='visibility'&&menuMissing)await toggleHidden(menuMissing);
  else if(action==='details')listed?openTitleCard(menuCard):detail(menuGroup);
  return;
 }
 if(menuSeason){
  if(!seasonCards.has(menuGroup))return;
  if(action==='details'){detail(menuGroup);return;}
  try{await post('state/season',{groupId:menuSeason.seriesId,season:menuSeason.season==='other'?null:menuSeason.season,watched:action==='watched'});await load();toast('Season marked '+action+'.');}catch(err){toast(err.message);}return;
 }
 const g=groups.find(g=>g.id===menuGroup);if(!g)return;
 try{
  if(action==='dismiss'){await tools.dismiss(g,progressFor(g));return;}
  if(action==='reset-progress'){await resetProgress(g);return;}
  if(action==='details'){openTitleCard(menuCard);return;}
  if(action==='move'){await openMovieMove(g);return;}
  if(action==='collection'){collectionEditor.open({mode:'choose',titleId:g.id});return;}
  if(action==='cover'){openTitleCard(menuCard);$('#fixMatch').click();return;}
  await post('state',{id:g.id,watched:action==='watched'});
  await load();
  if($('#details').open)detail(current);
  toast(`${g.kind==='series'?'Entire series':'Movie'} marked ${action}`);
 }catch(err){toast(err.message);}
});

async function showBackupStatus(){
 try{
  const b=await(await fetch('/api/backups')).json();
  const last=b.lastSuccess?'Last successful backup check · '+new Date(b.lastSuccess).toLocaleString():'No successful backup check yet';
  $('#backupStatus').textContent=!b.enabled?'Automatic backups are not configured.':b.running?'Saving backup…':b.error||[last,b.destination].filter(Boolean).join(' · ');
  $('#backupNow').disabled=!b.enabled||b.running;
  if(b.running&&$('#settingsDialog').open)setTimeout(showBackupStatus,1500);
 }catch{$('#backupStatus').textContent='Backup status unavailable.';}
}
$('#backupNow').onclick=async()=>{try{await post('backups/run');await showBackupStatus();}catch(e){toast(e.message);}};

// Close only a backdrop click that starts and ends outside the dialog.
for(const dialog of document.querySelectorAll('dialog')){
 let backdropPress=false;
 const outside=e=>{const r=dialog.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;};
 dialog.addEventListener('pointerdown',e=>{backdropPress=e.button===0&&e.target===dialog&&outside(e);});
 dialog.addEventListener('pointercancel',()=>{backdropPress=false;});
 dialog.addEventListener('click',e=>{
  const dismiss=backdropPress&&e.target===dialog&&outside(e);backdropPress=false;
  if(dismiss&&dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
 });
}

// External destinations open in Brave; the library remains in its app window.
document.addEventListener('click',async e=>{
 const link=e.target.closest('a[target="_blank"],button[data-search-all]');
 if(!link)return;
 const query=link.dataset.searchAll;
 if(!query&&!link.href?.startsWith('https://'))return;
 e.preventDefault();
 if(link.hasAttribute('aria-busy'))return;
 link.setAttribute('aria-busy','true');
 try{await post('open-external',query?{searchAll:query}:{url:link.href});}
 catch(err){toast(err.message);}
 finally{link.removeAttribute('aria-busy');}
});

function storageSize(bytes){return bytes>=1e12?(bytes/1e12).toFixed(2)+' TB':(bytes/1e9).toFixed(1)+' GB';}
function showStorage(){
 const {date,drives}=library.scanInfo;
 $('#drive').textContent=date?'Last scan · '+new Date(date).toLocaleString():'Library not scanned yet';
 if(!drives?.length){
  $('#driveStorage').textContent='Rescan the library to update storage information.';
  return;
 }
 $('#driveStorage').innerHTML=drives.map(d=>{
  if(!d.online)return `<div class="storage-offline">${esc(d.root)} Storage unavailable at last scan</div>`;
  const percent=Math.max(0,Math.min(100,d.used/d.total*100));
  return `<div class="storage-drive"><div class="storage-heading"><span>${esc(d.root)} &middot; ${storageSize(d.total)}</span><span>${percent.toFixed(0)}% used</span></div><progress class="storage-bar" max="100" value="${percent}" aria-label="${esc(d.root)} storage used: ${percent.toFixed(0)} percent"></progress><div class="storage-amounts"><span>${storageSize(d.used)} used</span><span>${storageSize(d.free)} free</span></div></div>`;
 }).join('');
}

function progressFor(g){return continueFor(g,library.playback?.positions);}
function progressLabel(p){return (p.file.kind==='series'?'S'+String(p.file.season??0).padStart(2,'0')+' E'+String(p.file.episode??0).padStart(2,'0')+' · ':'')+(p.nextUp?'Up next':Math.floor(p.position/60)+' min in');}
function progressMarkup(p){
 const timed=!p.nextUp&&p.duration>0;
 const bar=timed?`<progress max="${p.duration}" value="${p.position}" aria-label="Playback progress"></progress>`:'';
 const extra=timed?Math.ceil((p.duration-p.position)/60)+' min left':p.nextUp?p.file.episodeTitle:'';
 return `<div class="playback-progress">${bar}<small>${esc(progressLabel(p))}${extra?' · '+esc(extra):''}</small></div>`;
}
let playbackRequestBusy=false,playbackRefreshAgain=false;
async function refreshPlayback(fresh=false){
 if(playbackRequestBusy){if(fresh)playbackRefreshAgain=true;return;}
 playbackRequestBusy=true;
 try{
  const headers=viewerHeaders();
  const r=await fetch('/api/progress'+(fresh?'?fresh=1':''),{headers});
  if(!r.ok)return;
  const {states,watchlistKeys,...next}=await r.json();
  if(headers['X-Lunaflix-Profile']!==viewerHeaders()['X-Lunaflix-Profile'])return;
  // Replacing the grid would dismiss the preview under the pointer or remote.
  // The next poll picks up any changes once the user leaves the card.
  if(!previewActive()&&library?.profile.id===headers['X-Lunaflix-Profile']){
   const saved=library.experience.watchlist;
   if(watchlistKeys&&(watchlistKeys.length!==saved.length||watchlistKeys.some((key,i)=>key!==saved[i].key))){
    // A finish or a watched mark on another device can remove a saved movie.
    await load();
    if(library.profile.id!==headers['X-Lunaflix-Profile'])return;
    if($('#details').open)detail(current);
    return showWatchedPrompt(library.playback.confirmations||[]);
   }
   if(JSON.stringify(next)!==JSON.stringify(library.playback)||JSON.stringify(states)!==JSON.stringify(library.states)){
    library.playback=next;library.states=states;render();if($('#details').open)detail(current);
   }
  }
  showWatchedPrompt(next.confirmations||[]);
 }catch{}
 finally{playbackRequestBusy=false;if(playbackRefreshAgain){playbackRefreshAgain=false;refreshPlayback(true);}}
}
refreshPlayback();setInterval(()=>refreshPlayback(),15000);
const playbackEvents=new EventSource('/api/playback-events');
playbackEvents.addEventListener('next-episode',e=>{
 const {key,profile,id,countdown,covered}=JSON.parse(e.data);
 if(key!==playKey||profile!==library?.profile.id)return;
 let holding=covered;
 const release=()=>{
  if(!holding)return;
  holding=false;
  post('episode-ready',{playKey:key}).catch(()=>{});
 };
 const file=library.items.find(f=>f.id===id);
 if(!file||$('#profilesDialog').open||openingPlayer){release();return;}
 const dialog=$('#nextPrompt');
 const start=()=>{
  if(dialog.open)dialog.close();
  if(key!==playKey||profile!==library?.profile.id||$('#profilesDialog').open||openingPlayer)return;
  const button=document.getElementById('file-play-'+id)||$('#nextPlay');
  button.dataset.id=id;
  playFile(button,key).catch(error=>toast(error.message));
 };
 if(countdown===0){start();return;}
 const caption=file.title+' · S'+file.season+' E'+file.episode;
 $('#nextLabel').textContent=caption;
 $('#nextPlay').onclick=start;
 dialog.querySelector('.close-next').onclick=()=>dialog.close();
 dialog.classList.toggle('continuing',!!library.experience?.dim);
 dialog.showModal();
 // The outgoing player owns the black screen until the opaque backdrop
 // has painted. A fullscreen window can throttle the browser's frame loop.
 if(covered){
  const timeout=setTimeout(release,500);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   clearTimeout(timeout);
   if(dialog.open&&key===playKey)release();
  }));
  dialog.addEventListener('close',()=>{clearTimeout(timeout);release();},{once:true});
 }
 if(!countdown||!library.experience?.autoplay)return;
 let left=countdown*1000,last=performance.now();
 function label(){
  $('#nextLabel').textContent=caption+' · '+Math.ceil(left/1000)+'s';
 }
 label();
 const timer=setInterval(()=>{
  if(!dialog.open||playKey!==key){clearInterval(timer);return;}
  const now=performance.now();
  left=remainingCountdown(left,now-last,!document.hidden&&document.hasFocus()&&dialog.contains(document.activeElement));
  last=now;
  label();if(!left)start();
 },250);
 dialog.onclose=()=>clearInterval(timer);
});
playbackEvents.addEventListener('history-changed',()=>refreshPlayback(true));
playbackEvents.addEventListener('phone-preferences',event=>{
 if(JSON.parse(event.data)===library?.profile.id)load().catch(()=>{});
});
playbackEvents.addEventListener('dual-closed',event=>{
 const {room,id,error}=JSON.parse(event.data);
 if(room!==(roomKey?'remote':'local')||id!==library?.profile.id)return;
 if(error)toast(error);
 refreshPlayback(true);
});
playbackEvents.addEventListener('player-closed',()=>{refreshPlayback(true);setTimeout(()=>refreshPlayback(true),1000);});
let lastViewerRefresh=0;
window.addEventListener('focus',()=>{
 refreshPlayback(true);
 if(library&&!document.hidden&&Date.now()-lastViewerRefresh>1500){lastViewerRefresh=Date.now();load().then(()=>{if($('#details').open)detail(current);}).catch(()=>{});}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshPlayback(true);});


async function resetProgress(g){
 const p=progressFor(g);if(!p)return;
 await resetFileProgress(g,p.file.id);
}
async function resetFileProgress(g,id){
 const profile=library.profile.id;
 const response=await post('progress/reset',{id});
 if(profile!==library.profile.id)return;
 library.playback=response.playback;render();
 if($('#details').open)detail(current);
 toast('Playback position reset for '+library.profile.name+'.');
}
document.addEventListener('click',async e=>{if(e.target.closest('#resetProgress')){const button=e.target.closest('#resetProgress');button.disabled=true;try{await resetProgress(groups.find(g=>g.id===current));}catch(err){toast(err.message);}finally{button.disabled=false;}}});

function continueEmptyMessage(){
 if($('#search').value.trim())return 'No titles in Continue watching match your search and filter.';
 const kind=browse.continueKind;
 if(kind!=='all')return 'No '+(kind==='movie'?'movies':'TV shows')+' to continue. Choose All to see both types.';
 return 'Nothing to continue yet. Start a film or episode and your place will appear here.';
}
function renderContinuePages(list){
 const n=pageSize();
 $('#continueNext').setAttribute('aria-label','Next '+n+' titles');
 $('#continuePrev').setAttribute('aria-label','Previous '+n+' titles');
 const key=[$('main').dataset.row,n,browse.continueKind,$('#continueSort').value].join('|')+'|'+list.map(g=>g.id).join('|');
 if(key!==continueKey){continuePage=0;continueKey=key;}
 buildPages($('#grid'),n);updateContinuePage();
}
function updateContinuePage(){
 const pages=$('#grid').children;
 continuePage=showPage($('#grid'),continuePage,$('#continuePrev'),$('#continueNext'));
 bannerPage(pages[continuePage]);
 $('#continuePage').textContent=pages.length?`${continuePage+1} / ${pages.length}`:'';
}
$('#continuePrev').onclick=()=>{continuePage--;updateContinuePage();};
$('#continueNext').onclick=()=>{continuePage++;updateContinuePage();};

document.addEventListener('click',async e=>{
 const button=e.target.closest('.episode-reset');if(!button)return;
 const g=groups.find(g=>g.id===current);if(!g)return;
 button.disabled=true;
 try{await resetFileProgress(g,button.dataset.id);}catch(err){toast(err.message);}finally{button.disabled=false;}
});

function updateSubtitleNames(){
 const groups=new Map();
 for(let i=0;i<importQueue.length;i++){
  const entry=importQueue[i];if(!entry.subtitle)continue;
  const choice=$(`[data-sub-video="${i}"]`).value,suffix=$(`[data-sub-suffix="${i}"]`).value.trim();
  const video=choice!==''?$(`[data-import-name="${choice}"]`).value.trim():'';
  if(entry.target){
   const dir=choice!==''?importQueue[Number(choice)].destination.directory():'';
   entry.target.textContent=dir?'Follows video to '+dir:'Choose a video and its folder to see the subtitle destination.';
  }
  const output=$(`[data-import-name="${i}"]`);
  if(!video||!validSubtitleSuffix(suffix)){output.value='';continue;}
  if(!groups.has(choice))groups.set(choice,{video,tracks:[]});
  groups.get(choice).tracks.push({suffix,original:entry.file.name,output});
 }
 for(const {video,tracks} of groups.values()){
  const names=subtitleNamesForVideo(video,tracks);
  tracks.forEach(({output},i)=>output.value=names[i]);
 }
}
$('#importRows').addEventListener('input',updateSubtitleNames);
$('#importRows').addEventListener('change',updateSubtitleNames);


let downloadFiles=[],inboxRevision=-1,downloadBusy=false,downloadChoices=new Map(),manualSubtitles=new Set();
connectInboxCleanup({post,esc,refresh:()=>scanDownloads({listOnly:true})});
function visibleDownloadVideos(){
 const kind=$('#downloadsKind').value,showEpisodes=kind==='movie'&&$('#downloadsShowEpisodes').checked;
 return downloadFiles.filter(f=>isVideo(f.name)&&(f.kind===kind||showEpisodes))
  .map(f=>f.kind===kind?f:{...f,kind,duplicates:f.movieDuplicates});
}
function downloadGroups(){
 return inboxGroups(visibleDownloadVideos());
}
function toggleDownloadGroup(index){
 const group=downloadGroups()[index];if(!group)return;
 const selected=group.files.some(f=>downloadChoices.get(f.sourceId)?.action!=='skip');
 if(!$('#downloadsMulti').checked)for(const choice of downloadChoices.values())choice.action='skip';
 for(const f of group.files){const choice=downloadChoices.get(f.sourceId);choice.action=selected?'skip':f.duplicates?.length?'pending':'add';}
 renderDownloads();
}
function renderDownloads(){
 $('#downloadsShowEpisodesLabel').hidden=$('#downloadsKind').value!=='movie';
 const entries=downloadGroups(),videos=entries.flatMap(g=>g.files),multi=$('#downloadsMulti').checked;
 for(const f of videos)if(!downloadChoices.has(f.sourceId))downloadChoices.set(f.sourceId,{action:'skip',replaceId:f.duplicates?.[0]?.id});
 $('#sourceEntries').innerHTML=entries.map((g,index)=>{
  const selected=g.files.some(f=>downloadChoices.get(f.sourceId).action!=='skip');
  const duplicates=g.files.filter(f=>f.duplicates?.length);
  return `<div class="download-entry download-card ${selected?'selected':''}" data-download-card="${index}">
   <div class="download-pick" ${multi?'':`role="button" tabindex="0" aria-pressed="${selected}"`} data-download-pick="${index}">
   ${multi?`<input type="checkbox" data-download-check="${index}" aria-label="Select ${esc(g.name)}" ${selected?'checked':''}>`:''}
   <div><strong>${esc(g.name)}</strong><small>${g.files.length>1?`${g.files.length} episodes · `:''}${(g.files.reduce((sum,f)=>sum+f.size,0)/1e9).toFixed(2)} GB${duplicates.length?` · ${duplicates.length} possible duplicate${duplicates.length>1?'s':''}`:''}</small></div>
   </div>${selected?duplicates.map(f=>{const choice=downloadChoices.get(f.sourceId);return `<div class="download-duplicate"><small>${esc(f.name)} — possible duplicate</small><select data-download-action="${f.sourceId}" aria-label="Duplicate action for ${esc(f.name)}"><option value="pending" ${choice.action==='pending'?'selected':''}>Choose how to import…</option><option value="replace" ${choice.action==='replace'?'selected':''}>Replace existing version</option><option value="second" ${choice.action==='second'?'selected':''}>Add as second version</option></select><select data-download-target="${f.sourceId}" aria-label="Existing version for ${esc(f.name)}">${f.duplicates.map(d=>`<option value="${d.id}" ${choice.replaceId===d.id?'selected':''}>${esc(d.path)}</option>`).join('')}</select></div>`;}).join(''):''}</div>`;
 }).join('');
 const allVideos=downloadFiles.filter(f=>isVideo(f.name));
 const unmatched=downloadFiles.filter(f=>isSubtitle(f.name)&&pairSubtitle(f.name,allVideos.map(v=>v.name),f.webkitRelativePath).index<0);
 if(unmatched.length)$('#sourceEntries').insertAdjacentHTML('beforeend','<h3>Subtitles needing a match</h3>'+unmatched.map(f=>`<label class="download-entry"><input type="checkbox" data-manual-sub="${f.sourceId}" ${manualSubtitles.has(f.sourceId)?'checked':''}> Include for manual matching: ${esc(f.webkitRelativePath)}</label>`).join(''));
 const selected=videos.filter(f=>downloadChoices.get(f.sourceId).action!=='skip').length,pending=videos.some(f=>downloadChoices.get(f.sourceId).action==='pending');
 const next=multi?($('#downloadsKind').value==='movie'?'Choose a destination for each film on the next screen.':'Selected episodes share one series destination.'):'Click a title or episode folder to select it.';
 $('#sourceMessage').textContent=videos.length?`${countLabel(videos.length,'video')} · ${selected} selected. ${pending?'Choose Replace or Second version for the duplicate matches.':next}`:'No verified videos ready in this category.';
 $('#sourceConfirm').disabled=!selected||pending;
}
function showInbox(inbox){
 if(!inbox)return;
 const {current,ready,checking,revision,warnings,reviewMovies=0,reviewSeries=0}=inbox;
 const total=reviewMovies+reviewSeries;
 const titles=[reviewMovies&&countLabel(reviewMovies,'film'),reviewSeries&&countLabel(reviewSeries,'TV download')].filter(Boolean).join(' and ');
 const hint=total?titles+(total===1?' needs':' need')+' review in Import from Downloads.':'';
 $('#filmReviewHint').textContent=hint;
 for(const badge of [$('#filmReviewBadge'),$('#filmReviewCount')]){
  badge.hidden=!total;
  badge.textContent=total?String(total):'';
 }
 const fraction=current?current.bytes/current.size:0;
 const status=current?`${current.phase} · ${Math.floor(fraction*100)}% · ${current.name}`:checking?'Checking Downloads…':countLabel(ready,'file')+' ready in the inbox';
 $('#inboxActivity').textContent=status;
 if(!$('#sourceDialog').open)return;
 $('#inboxStatus').textContent=status;
 $('#inboxProgress').hidden=!current;
 $('#inboxProgress').value=fraction;
 $('#inboxWarnings').textContent=warnings.join(' · ');
 if((revision!==inboxRevision||ready!==downloadFiles.length)&&!downloadBusy)void scanDownloads({listOnly:true});
}
async function scanDownloads({listOnly=false,opening=false}={}){
 if(downloadBusy)return;
 downloadBusy=true;$('#sourceConfirm').disabled=true;$('#scanDownloads').disabled=true;
 if(!listOnly){
  $('#sourceMessage').textContent='Checking the inbox…';
  downloadFiles=[];downloadChoices.clear();manualSubtitles.clear();$('#sourceEntries').replaceChildren();
 }
 try{
  const data=await post('import/downloads',{listOnly,refresh:!opening&&!listOnly});
  downloadFiles=data.files;inboxRevision=data.inbox.revision;
  const {reviewMovies,reviewSeries}=data.inbox;
  const kind=$('#downloadsKind');
  kind.options[0].textContent=reviewMovies?'Movies ('+reviewMovies+')':'Movies';
  kind.options[1].textContent=reviewSeries?'Series ('+reviewSeries+')':'Series';
  if(opening){
   if(reviewSeries&&!reviewMovies)kind.value='series';
   if(reviewMovies&&!reviewSeries)kind.value='movie';
  }
  $('#downloadsPath').textContent=data.path||'';
  showInbox(data.inbox);renderDownloads();
 }catch(e){$('#sourceMessage').textContent='Could not check the inbox. '+e.message;}
 finally{downloadBusy=false;$('#scanDownloads').disabled=false;}
}
function openDownloads(){if(importSubmitting)return;importGeneration++;if(importDialog.open)importDialog.close();$('#downloadsMulti').checked=false;$('#downloadsShowEpisodes').checked=false;$('#downloadsKind').value=$('#importKind').value;$('#downloadsShowEpisodesLabel').hidden=$('#downloadsKind').value!=='movie';$('#sourceDialog').showModal();scanDownloads({opening:true});}
$('#chooseImportSources').onclick=openDownloads;$('#scanDownloads').onclick=()=>scanDownloads();$('#downloadsKind').onchange=()=>{downloadChoices.clear();manualSubtitles.clear();renderDownloads();};
$('#downloadsShowEpisodes').onchange=()=>{
 for(const f of downloadFiles)if(f.kind==='series')downloadChoices.delete(f.sourceId);
 renderDownloads();
};
$('#downloadsMulti').onchange=()=>{
 if(!$('#downloadsMulti').checked){let kept=false;for(const group of downloadGroups()){if(!group.files.some(f=>downloadChoices.get(f.sourceId)?.action!=='skip'))continue;if(kept)for(const f of group.files)downloadChoices.get(f.sourceId).action='skip';else kept=true;}}
 renderDownloads();
};
$('#sourceEntries').onclick=e=>{
 if(e.target.closest('select,option,.download-duplicate'))return;
 const card=e.target.closest('[data-download-card]');if(card)toggleDownloadGroup(Number(card.dataset.downloadCard));
};
$('#sourceEntries').onkeydown=e=>{
 if(!e.target.matches('[data-download-pick]')||!['Enter',' '].includes(e.key))return;
 e.preventDefault();toggleDownloadGroup(Number(e.target.dataset.downloadPick));
};
$('#sourceEntries').onchange=e=>{
 if(e.target.dataset.manualSub){e.target.checked?manualSubtitles.add(e.target.dataset.manualSub):manualSubtitles.delete(e.target.dataset.manualSub);return;}
 const id=e.target.dataset.downloadAction||e.target.dataset.downloadTarget;if(!id)return;
 const choice=downloadChoices.get(id);if(e.target.dataset.downloadAction)choice.action=e.target.value;else choice.replaceId=e.target.value;renderDownloads();
};
$('#sourceConfirm').onclick=async()=>{
 if(downloadBusy||$('#sourceConfirm').disabled)return;
 const kind=$('#downloadsKind').value;
 const videos=visibleDownloadVideos().filter(f=>['add','replace','second'].includes(downloadChoices.get(f.sourceId)?.action)).map(f=>({...f,...downloadChoices.get(f.sourceId)}));
 if(!videos.length){$('#sourceMessage').textContent='Choose at least one video to import.';return;}
 const allVideos=downloadFiles.filter(f=>isVideo(f.name));
 const subtitles=downloadFiles.filter(f=>isSubtitle(f.name)).filter(f=>{const pair=pairSubtitle(f.name,allVideos.map(v=>v.name),f.webkitRelativePath);return manualSubtitles.has(f.sourceId)||pair.index>=0&&videos.some(v=>v.sourceId===allVideos[pair.index].sourceId);});
 selectedImportFiles=[...videos,...subtitles];$('#importKind').value=kind;$('#sourceSummary').textContent=countLabel(videos.length,'video')+' and '+countLabel(subtitles.length,'matched subtitle')+' selected';
 lastApproval=null;$('#sourceDialog').close();importDialog.showModal();$('#importSubmit').disabled=true;$('#importRows').innerHTML='';$('#importMessage').textContent='Preparing import…';try{await prepareReview();}catch(e){$('#importMessage').textContent=e.message;}
};

let movingGroup=null;
const chooseDirectors=connectDirectorChoices();
async function editDirectors(g){
 const options=await post('movies/director-choices',{id:g.id});
 const directors=await chooseDirectors(g.title,options);if(!directors)return;
 await post('movies/director-links',{id:g.id,directors});await load();
 if($('#details').open&&current===g.id)detail(g.id);toast('Director listings saved.');
}
async function prepareDirectorMove(movie,folder,stillOpen,review=false){
 if(!folder||(review&&movie.directors?.length<2))return {};
 let options;
 try{options=await post('movies/director-choices',{id:movie.id});}
 catch(e){if(review)throw e;return {warning:'Co-director credits could not be checked.'};}
 if(!stillOpen())return null;
 const same=s=>s.trim().normalize('NFC').toLowerCase(),primary=same(folder.split('/')[0]);
 if(options.directors.length<2||!options.directors.some(d=>same(d.folder||d.name)===primary))return {};
 const directors=await chooseDirectors(movie.title,options,folder);if(!directors||!stillOpen())return null;
 const also=options.directors.filter(d=>directors.selected.includes(d.key)).map(d=>d.name);
 return {directors,also};
}
async function movieFolderOptions(){const data=await post('import/folders',{kind:'movie'});return data.folders;}
async function openMovieMove(g){
 movingGroup=g;const options=await movieFolderOptions();$('#moveTitle').textContent='Move '+g.title;
 $('#moveFolder').value='';$('#moveFolders').innerHTML=options.map(f=>`<option value="${esc(f)}"></option>`).join('');$('#moveMessage').textContent=`Moves ${g.files.length} version(s) with their subtitles, external audio and associated extras. Leave it empty to use the movie library root.`;
 $('#moveDialog').showModal();
}
document.addEventListener('click',e=>{if(e.target.closest('#moveMovie'))openMovieMove(groups.find(g=>g.id===current)).catch(e=>toast(e.message));});
document.addEventListener('click',e=>{if(e.target.closest('#editDirectors'))editDirectors(groups.find(g=>g.id===current)).catch(err=>toast(err.message));});
$('#moveForm').onsubmit=async e=>{
 e.preventDefault();const button=$('#moveConfirm');button.disabled=true;
 const g=movingGroup,folder=$('#moveFolder').value.trim().replaceAll('\\','/');
 try{const plan=await prepareDirectorMove(g,folder,()=>$('#moveDialog').open&&movingGroup===g);if(!plan||!$('#moveDialog').open)return;
  const moved=await post('movies/move',{id:g.id,folder,directors:plan.directors});$('#moveDialog').close();await load();if($('#details').open)detail(current);
  toast(['Movie moved.',moved.warning||plan.warning||(plan.also?.length?'Also listed under '+plan.also.join(', ')+'.':'')].filter(Boolean).join(' '));}
 catch(e){$('#moveMessage').textContent=e.message;}finally{button.disabled=false;}
};
connectDirectorReview({post,prepareDirectorMove,refresh:load,configured:()=>!!library?.artworkStatus?.configured,toast});

let activeWatchedPrompt=null,watchedPromptBusy=false;
function showWatchedPrompt(entries){
 if(openingPlayer||$('#nextPrompt').open||activeWatchedPrompt||watchedPromptBusy||importSubmitting||!library||$('#profilesDialog').open)return;
 const entry=entries.find(e=>library.items.some(f=>f.id===e.id));if(!entry)return;
 const file=library.items.find(f=>f.id===entry.id);activeWatchedPrompt=entry;
 $('#watchedPromptTitle').textContent=file.title+(file.kind==='series'?` — S${String(file.season).padStart(2,'0')}E${String(file.episode).padStart(2,'0')}${file.episodeTitle?' · '+file.episodeTitle:''}`:'');$('#watchedPromptError').textContent='';$('#watchedPrompt').showModal();
}
async function answerWatchedPrompt(watched){
 if(!activeWatchedPrompt||watchedPromptBusy)return;watchedPromptBusy=true;$('#watchedPromptYes').disabled=true;$('#watchedPromptNo').disabled=true;
 try{await post('progress/confirm-watched',{key:activeWatchedPrompt.key,watched});activeWatchedPrompt=null;$('#watchedPrompt').close();await load();if($('#details').open)detail(current);if(watched)toast('Marked as watched.');}
 catch(e){$('#watchedPromptError').textContent=e.message;}finally{watchedPromptBusy=false;$('#watchedPromptYes').disabled=false;$('#watchedPromptNo').disabled=false;}
}
$('#profilesDialog').addEventListener('close',()=>{if(library?.profile.id===viewerHeaders()['X-Lunaflix-Profile'])refreshPlayback(true);});
$('#watchedPromptYes').onclick=()=>answerWatchedPrompt(true);
$('#watchedPromptNo').onclick=()=>answerWatchedPrompt(false);
$('#watchedPrompt').addEventListener('cancel',e=>{e.preventDefault();answerWatchedPrompt(false);});
connectTV(()=>{if(library){render();if($('#details').open)detail(current);}});
if(library)connectViewers(post,next=>{
 if(next)applyLibrary(next,cinema.revision);
 cinema.resetHome();
 continueKey='';
 resetCataloguePosition();
 navigateTo('home');
});
