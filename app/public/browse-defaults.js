export const browseViews=['titles','directors','series','collections'];
export function browseView(section,movieLayout){
 if(section==='movie')return movieLayout==='folders'?'directors':'titles';
 return section==='series'||section==='collections'?section:null;
}
export const movieView=key=>key==='titles'||key==='directors';
export const canShuffleTitles=key=>browseViews.includes(key);
export const canHighlightTitles=key=>key==='directors'||key==='collections';
const directorSorts=['name','nameDesc','mostMovies','fewestMovies','random'];
const collectionSorts=['name','nameDesc','mostTitles','fewestTitles','random'];
const validPair=(p,key)=>p&&['','unwatched','watched'].includes(p.status)&&
 (['title','oldest','newest'].includes(p.sort)||canShuffleTitles(key)&&p.sort==='random'||
  canHighlightTitles(key)&&p.sort==='highlights'||movieView(key)&&['shortest','longest','lastAdded','firstAdded'].includes(p.sort));
export const watchlistFilters=['all','available','missing','upcoming'];
export const defaultFilmography=Object.freeze({
 tab:'highlights',media:'',status:'',highlightsSort:'prominence',allSort:'newest',
 owned:false,released:false,features:false,roles:false
});
export const actorSortView=media=>media==='movie'||media==='features'?'titles':'series';
export function validActorSort(sort,media){
 return sort==='prominence'||validPair({status:'',sort},actorSortView(media));
}
function validFilmography(p){
 return ['highlights','all'].includes(p?.tab)&&['','movie','features','tv'].includes(p.media)&&
  ['','watched','unwatched'].includes(p.status)&&validActorSort(p.highlightsSort,p.media)&&validActorSort(p.allSort,p.media)&&
  [p.owned,p.released,p.roles].every(v=>typeof v==='boolean')&&
  (p.features===undefined||typeof p.features==='boolean');
}
function filmographyDefaults(p){
 if(!validFilmography(p))return {...defaultFilmography};
 // Earlier profiles stored the feature filter as a title type. Restore TV
 // alongside the movies, keeping any sort that works for mixed credits.
 if(p.media==='features'){
  p={...p,media:'',features:true};
  for(const key of ['highlightsSort','allSort']){
   if(!validActorSort(p[key],p.media))p[key]=defaultFilmography[key];
  }
 }
 return Object.fromEntries(Object.keys(defaultFilmography).map(k=>[k,p[k]??defaultFilmography[k]]));
}
const pair=({status,sort})=>({status,sort});
const tvScopes=['scripted','noTalk','all'];
// Preserve the 0.44.0 TV-grid flags for older open clients. Only Collections still uses a split view.
const seasonPrefs=['splitCollectionSeasons','splitSeriesSeasons','showMissingSeriesSeasons'];
const enabledSeasonPrefs=p=>Object.fromEntries(seasonPrefs.filter(k=>p?.[k]===true).map(k=>[k,true]));
export const validCollectionTV=value=>typeof value?.enabled==='boolean'&&tvScopes.includes(value.scope);
export function collectionDiscoveryDefaults(value){
 const tv={enabled:value?.tv?.enabled===true,scope:tvScopes.includes(value?.tv?.scope)?value.tv.scope:'scripted'};
 return {showMissing:value?.showMissing!==false,scope:value?.scope==='features'?'features':'all',hideUnreleased:value?.hideUnreleased!==false,tv};
}
const validContinue=p=>['all','movie','series'].includes(p?.kind)&&['recent','remaining','oldest','title'].includes(p.sort);
const continuePair=({kind,sort})=>({kind,sort});
export function readBrowseDefaults(record){
 const fallback=validPair(record)?record:{status:'unwatched',sort:'oldest'};
 const views=Object.fromEntries(browseViews.map(key=>[key,pair(validPair(record?.views?.[key],key)?record.views[key]:fallback)]));
 // The flat fields keep already-open older clients working.
 return {...views.titles,views,
  directorSort:directorSorts.includes(record?.directorSort)?record.directorSort:'name',
  collectionSort:collectionSorts.includes(record?.collectionSort)?record.collectionSort:'name',
  filmography:filmographyDefaults(record?.filmography),
  watchlistFilter:watchlistFilters.includes(record?.watchlistFilter)?record.watchlistFilter:'all',
  continueWatching:validContinue(record?.continueWatching)?continuePair(record.continueWatching):{kind:'all',sort:'recent'},
  ...enabledSeasonPrefs(record),...(record?.collectionDiscovery?{collectionDiscovery:collectionDiscoveryDefaults(record.collectionDiscovery)}:{}),showSingleMovieDirectors:record?.showSingleMovieDirectors===true,showMissingDirectorMovies:record?.showMissingDirectorMovies===true,directorDiscoveryScope:record?.directorDiscoveryScope==='all'?'all':'features',hideUnreleasedDirectorMovies:record?.hideUnreleasedDirectorMovies!==false};
}
export function updateBrowseDefaults(stored,patch){
 const invalid=()=>{throw new TypeError('Choose a valid view, watched status and sort order.');};
 if(!patch||typeof patch!=='object'||Array.isArray(patch))invalid();
 if(patch.showSingleMovieDirectors!==undefined&&typeof patch.showSingleMovieDirectors!=='boolean')throw new TypeError('Choose whether to show directors with one movie.');
 if(patch.showMissingDirectorMovies!==undefined&&typeof patch.showMissingDirectorMovies!=='boolean')throw new TypeError('Choose whether to show movies missing from your library.');
 if(patch.directorDiscoveryScope!==undefined&&!['all','features'].includes(patch.directorDiscoveryScope))throw new TypeError('Choose Feature films or All directing credits.');
 if(patch.hideUnreleasedDirectorMovies!==undefined&&typeof patch.hideUnreleasedDirectorMovies!=='boolean')throw new TypeError('Choose whether to hide unreleased movies.');
 for(const k of seasonPrefs)if(Object.hasOwn(patch,k)&&typeof patch[k]!=='boolean')throw new TypeError('Choose valid TV season display preferences.');
 const current=readBrowseDefaults(stored),options={showSingleMovieDirectors:patch.showSingleMovieDirectors??current.showSingleMovieDirectors,showMissingDirectorMovies:patch.showMissingDirectorMovies??current.showMissingDirectorMovies,directorDiscoveryScope:patch.directorDiscoveryScope??current.directorDiscoveryScope,hideUnreleasedDirectorMovies:patch.hideUnreleasedDirectorMovies??current.hideUnreleasedDirectorMovies};
 if(Object.hasOwn(patch,'directorSort')&&!directorSorts.includes(patch.directorSort))invalid();
 options.directorSort=patch.directorSort??current.directorSort;
 if(Object.hasOwn(patch,'collectionSort')&&!collectionSorts.includes(patch.collectionSort))invalid();
 options.collectionSort=patch.collectionSort??current.collectionSort;
 if(Object.hasOwn(patch,'filmography')&&!validFilmography(patch.filmography))throw new TypeError('Choose valid filmography filters and sort orders.');
 options.filmography=filmographyDefaults(patch.filmography??current.filmography);
 if(Object.hasOwn(patch,'watchlistFilter')&&!watchlistFilters.includes(patch.watchlistFilter))throw new TypeError('Choose a valid watchlist filter.');
 options.watchlistFilter=patch.watchlistFilter??current.watchlistFilter;
 if(Object.hasOwn(patch,'continueWatching')&&!validContinue(patch.continueWatching))throw new TypeError('Choose a valid Continue watching type and sort order.');
 options.continueWatching=continuePair(patch.continueWatching??current.continueWatching);
 Object.assign(options,enabledSeasonPrefs({...current,...patch}));
 if(Object.hasOwn(patch,'collectionDiscovery')){
  const p=patch.collectionDiscovery;
  if(typeof p?.showMissing!=='boolean'||typeof p?.hideUnreleased!=='boolean'||!['features','all'].includes(p.scope))throw new TypeError('Choose valid actor and studio collection defaults.');
  if(Object.hasOwn(p,'tv')&&!validCollectionTV(p.tv))throw new TypeError('Choose valid defaults for missing TV shows.');
  // Older clients save the movie controls without sending the TV preference.
  options.collectionDiscovery=collectionDiscoveryDefaults({...p,tv:p.tv??current.collectionDiscovery?.tv});
 }else if(current.collectionDiscovery)options.collectionDiscovery=current.collectionDiscovery;
 if(!Object.hasOwn(patch,'views')){
  if(!validPair(patch))invalid();
  if(!stored?.views)return {...pair(patch),...options};
  current.views.titles=pair(patch);
 }else{
  if(!patch.views||typeof patch.views!=='object'||Array.isArray(patch.views))invalid();
  for(const [key,value] of Object.entries(patch.views)){
   if(!browseViews.includes(key)||!validPair(value,key))invalid();
   current.views[key]=pair(value);
  }
 }
 return {views:current.views,...options};
}
