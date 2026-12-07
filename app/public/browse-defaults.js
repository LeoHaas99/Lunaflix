export const browseViews=['titles','directors','series','collections'];
export function browseView(section,movieLayout){
 if(section==='movie')return movieLayout==='folders'?'directors':'titles';
 return section==='series'||section==='collections'?section:null;
}
const validPair=p=>p&&['','unwatched','watched'].includes(p.status)&&['title','oldest','newest'].includes(p.sort);
const pair=({status,sort})=>({status,sort});
export function readBrowseDefaults(record){
 const fallback=validPair(record)?record:{status:'unwatched',sort:'oldest'};
 const views=Object.fromEntries(browseViews.map(key=>[key,pair(validPair(record?.views?.[key])?record.views[key]:fallback)]));
 // The flat fields keep already-open older clients working.
 return {...views.titles,views,showSingleMovieDirectors:record?.showSingleMovieDirectors===true,showMissingDirectorMovies:record?.showMissingDirectorMovies===true,directorDiscoveryScope:record?.directorDiscoveryScope==='all'?'all':'features',hideUnreleasedDirectorMovies:record?.hideUnreleasedDirectorMovies!==false};
}
export function updateBrowseDefaults(stored,patch){
 const invalid=()=>{throw new TypeError('Choose a valid view, watched status and sort order.');};
 if(!patch||typeof patch!=='object'||Array.isArray(patch))invalid();
 if(patch.showSingleMovieDirectors!==undefined&&typeof patch.showSingleMovieDirectors!=='boolean')throw new TypeError('Choose whether to show directors with one movie.');
 if(patch.showMissingDirectorMovies!==undefined&&typeof patch.showMissingDirectorMovies!=='boolean')throw new TypeError('Choose whether to show movies missing from your library.');
 if(patch.directorDiscoveryScope!==undefined&&!['all','features'].includes(patch.directorDiscoveryScope))throw new TypeError('Choose Feature films or All directing credits.');
 if(patch.hideUnreleasedDirectorMovies!==undefined&&typeof patch.hideUnreleasedDirectorMovies!=='boolean')throw new TypeError('Choose whether to hide unreleased movies.');
 const current=readBrowseDefaults(stored),options={showSingleMovieDirectors:patch.showSingleMovieDirectors??current.showSingleMovieDirectors,showMissingDirectorMovies:patch.showMissingDirectorMovies??current.showMissingDirectorMovies,directorDiscoveryScope:patch.directorDiscoveryScope??current.directorDiscoveryScope,hideUnreleasedDirectorMovies:patch.hideUnreleasedDirectorMovies??current.hideUnreleasedDirectorMovies};
 if(!Object.hasOwn(patch,'views')){
  if(!validPair(patch))invalid();
  if(!stored?.views)return {...pair(patch),...options};
  current.views.titles=pair(patch);
 }else{
  if(!patch.views||typeof patch.views!=='object'||Array.isArray(patch.views))invalid();
  for(const [key,value] of Object.entries(patch.views)){
   if(!browseViews.includes(key)||!validPair(value))invalid();
   current.views[key]=pair(value);
  }
 }
 return {views:current.views,...options};
}
