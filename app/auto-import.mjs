import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {duplicateCandidates} from './downloads.mjs';
import {folders,suggest} from './importer.mjs';
import {planImport} from './import-jobs.mjs';
import {parseFile} from './library.mjs';
import {filmFolderChoices} from './public/film-destination.js';
import {subtitleNamesForVideo,validSubtitleSuffix} from './public/subtitles.js';

// Only new movies are eligible. Replacements and additional versions always
// go through the inbox's explicit duplicate choices.
export function automaticMovieImport({art,directorReview,downloads,jobs,items,root,waitForScan}){
 return async (file,tracks)=>{
  const {sourceId,webkitRelativePath}=file,library=root();
  if(!art.status().configured||duplicateCandidates(file.name,items(),webkitRelativePath,'movie').length)return;
  const {name,year,tmdbId,directors}=await suggest(file.name,'movie',art,async id=>(await directorReview.creditOptions(id)).directors);
  if(!tmdbId||!year||!directors.length)return;
  const {credited,suggested:folder}=filmFolderChoices(directors,await folders(library,'movie',0));
  if(!folder||!parseFile(path.join(library,folder,name),library,'movie',file.size))return;
  if(tracks.some(t=>!validSubtitleSuffix(t.suffix)))return;

  // Include jobs whose files haven't reached the catalogue yet, and check
  // the matched title as well as the original download (e.g. a translation).
  await waitForScan();
  if(downloads.busy||library!==root())return;
  const catalogue=[...items(),...jobs.pendingMovies()];
  if(catalogue.some(f=>f.kind==='movie'&&art.metadata[f.groupId]?.tmdbId===tmdbId)||
     duplicateCandidates(name,catalogue,undefined,'movie').length)return;

  const video={sourceId,name,folder};
  if(credited.length>1){
   downloads.entries.get(sourceId).filmMatch={tmdbId,directors};
   video.directorLinks={tmdbId,selected:credited.filter(d=>d.folder!==folder).map(d=>d.key)};
  }
  const names=subtitleNamesForVideo(name,tracks);
  const files=[video,...tracks.map(({file},i)=>({sourceId:file.sourceId,videoSourceId:sourceId,name:names[i]}))];
  jobs.add(randomUUID(),planImport({kind:'movie',files},library,downloads,catalogue));
 };
}
