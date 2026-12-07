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
 return {...views.titles,views,showSingleMovieDirectors:record?.showSingleMovieDirectors===true};
}
export function updateBrowseDefaults(stored,patch){
 const invalid=()=>{throw new TypeError('Choose a valid view, watched status and sort order.');};
 if(!patch||typeof patch!=='object'||Array.isArray(patch))invalid();
 if(patch.showSingleMovieDirectors!==undefined&&typeof patch.showSingleMovieDirectors!=='boolean')throw new TypeError('Choose whether to show directors with one movie.');
 const current=readBrowseDefaults(stored),showSingleMovieDirectors=patch.showSingleMovieDirectors??current.showSingleMovieDirectors;
 if(!Object.hasOwn(patch,'views')){
  if(!validPair(patch))invalid();
  if(!stored?.views)return {...pair(patch),showSingleMovieDirectors};
  current.views.titles=pair(patch);
 }else{
  if(!patch.views||typeof patch.views!=='object'||Array.isArray(patch.views))invalid();
  for(const [key,value] of Object.entries(patch.views)){
   if(!browseViews.includes(key)||!validPair(value))invalid();
   current.views[key]=pair(value);
  }
 }
 return {views:current.views,showSingleMovieDirectors};
}
