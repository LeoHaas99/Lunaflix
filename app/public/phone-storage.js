import {deleteSubtitles} from './phone-subtitles.js';
import {finished} from './continue.js';
import {downloadFormat,mediaTypes,validDownloadQuality} from './phone-formats.js';

// The installed mobile app owns a small directory per edition or episode.
// A file becomes playable only after the writer flushes it and records its size.
export function installedMobile(win){
 if(win.lunaApp)return true;
 const nav=win.navigator;
 const mobile=nav.userAgentData?.mobile||nav.userAgentData?.platform==='Android'||/Android|iPhone|iPad|iPod/i.test(nav.userAgent)||
  (nav.platform==='MacIntel'&&nav.maxTouchPoints>1);
 return !!(win.isSecureContext&&mobile&&(nav.standalone||win.matchMedia('(display-mode: standalone)').matches));
}

const idPattern=/^[a-f0-9]{24}$/;
const queueKey='lunaflix-download-queue';

// Restore against the current, authenticated catalogue. Do not cache the
// catalogue, PC addresses or credentials in the queue.
export function pendingDownloads(){
 try{
  const entries=JSON.parse(localStorage.getItem(queueKey)||'[]');
  return entries.filter(entry=>idPattern.test(entry?.id)&&validDownloadQuality(entry.quality));
 }catch{return [];}
}

export function saveQueue(jobs){
 const entries=Array.from(jobs).filter(job=>!job.cancelled).map(({file,id,quality,viewer,audio,download,foreground})=>
  ({id:file?.id??id,quality,viewer,audio:/^[a-z]{2,3}$/.test(audio)?audio:undefined,download,foreground:foreground||undefined}));
 try{
  if(entries.length)localStorage.setItem(queueKey,JSON.stringify(entries));
  else localStorage.removeItem(queueKey);
  return true;
 }catch{return false;}
}

const artCache='lunaflix-saved-posters';
const artKey=(kind,id)=>'/saved-'+kind+'/'+id;
const artKinds=['poster','backdrop','still'];
const artId=(file,kind)=>kind==='still'?file.id:file.groupId;

// Small, replaceable extras live apart from the published video. Older
// downloads can acquire these without rewriting title.json or the media.
export async function savedExtras(file){
 const cache=await caches.open(artCache);
 const data=await cache.match(artKey('info',file.id));
 const result=data?await data.json():{};
 for(const kind of artKinds){
  const key=artKey(kind,artId(file,kind));
  const image=await cache.match(key);
  if(image)result[kind]=globalThis.lunaApp?URL.createObjectURL(await image.blob()):key;
 }
 return result;
}

// Save only the selected episode's entry, never the season guide, related
// titles, network URLs or the viewer's catalogue. Artwork is shared by group.
export async function fetchExtras(file,previews){
 const {id,groupId,kind,episode}=file;
 if(!idPattern.test(id)||!idPattern.test(groupId))return [];
 const series=kind==='series',cache=await caches.open(artCache);
 const parts=[];
 async function image(type){
  const key=artKey(type,artId(file,type));
  const url=type==='still'?series&&previews&&'/episode-preview/'+id:file[type];
  if(!url||type!=='still'&&!new RegExp('^/artwork/(movie|tv)-[0-9]+-'+type+'\\.(jpg|png)$').test(url))return;
  if(await cache.match(key))return;
  const response=await fetch(url,{signal:AbortSignal.timeout(6000)});
  if(response.ok&&response.headers.get('Content-Type')?.startsWith('image/')){
   const blob=await response.blob();
   if(blob.size)parts.push([key,new Response(blob)]);
  }
 }
 async function info(){
  const key=artKey('info',id);
  if(await cache.match(key))return;
  const response=await fetch((series?'/api/season/':'/api/movie/')+id,{signal:AbortSignal.timeout(6000)});
  if(!response.ok)return;
  const data=await response.json(),entry=data.episodes?.[episode];
  const details=series?{seriesYear:file.seriesYear,episodeTitle:entry?.title||file.episodeTitle,
   summary:entry?.summary,duration:entry?.duration||file.duration}:
   {year:data.year||file.year,directors:data.directors,duration:data.duration||file.duration};
  parts.push([key,Response.json({...details,overview:data.overview})]);
 }
 await Promise.allSettled([info(),...artKinds.map(image)]);
 return parts;
}

export async function saveExtras(parts){
 if(!parts.length)return;
 const cache=await caches.open(artCache);
 await Promise.allSettled(parts.map(([key,data])=>cache.put(key,data)));
}

export async function removeArtwork(groupId){
 const cache=await caches.open(artCache);
 await Promise.all(['poster','backdrop'].map(kind=>cache.delete(artKey(kind,groupId))));
}
export async function downloadFolder(){
 const root=await navigator.storage.getDirectory();
 return root.getDirectoryHandle('lunaflix-downloads',{create:true});
}

const gib=1024**3;
// Chromium can report usage plus a fixed 10 GiB (or rounded disk size on
// smaller devices). This reveals neither free space nor the enforced quota.
export async function estimatedSpace(storage=navigator.storage){
 if(globalThis.lunaApp)return globalThis.lunaApp.free();
 try{
  const {quota,usage}=await storage.estimate();
  if(!Number.isFinite(quota)||!Number.isFinite(usage))return;
  const free=Math.max(0,quota-usage);
  if(free>0&&free<=10*gib&&free%gib===0)return;
  return free;
 }catch{} // Some browsers allow saving files without reporting a quota.
}

// Background Fetch keeps a second copy until the final file is written.
// With no reliable estimate, prefer a single copy for large files.
export const preferDirectSave=(size,free,offset=0)=>2*size-offset>(free??10*gib);

const readFile=async(folder,name)=>(await folder.getFileHandle(name)).getFile();
export const readJSON=async(folder,name)=>JSON.parse(await (await readFile(folder,name)).text());

export async function writeJSON(folder,name,value){
 const file=await folder.getFileHandle(name,{create:true});
 const text=JSON.stringify(value);
 // Only dedicated workers have sync access handles. Service workers publish
 // browser-managed downloads with an atomic asynchronous write instead.
 if(file.createWritable){
  const stream=await file.createWritable();
  await stream.write(text);
  await stream.close();
 }else{
  const blob=new Blob([text]);
  await writeFile(folder,name,blob.stream(),blob.size,new AbortController().signal);
 }
}

export function offlineMetadata({id,groupId,kind,title,year,seriesYear,season,episode,episodeTitle,edition,originalLanguage,audioLanguage,duration,quality}){
 return {id,groupId,kind,title,year,seriesYear,season,episode,episodeTitle,edition,originalLanguage,audioLanguage,duration,quality};
}

export async function partialDownload(root,id){
 if(!idPattern.test(id))throw Error('Invalid download.');
 try{
  const folder=await root.getDirectoryHandle(id);
  const {size,etag,format,part}=await readJSON(folder,'partial.json');
  if(Number.isInteger(part)&&part>=0&&part<=240&&format==='mp4'&&/^"[a-f0-9]{32}"$/.test(etag)){
   const video=await readFile(folder,'video.mp4');
   return {etag,format,part,offset:video.size};
  }
  if(!Number.isSafeInteger(size)||size<1||!/^"[^"]+"$/.test(etag)||!Object.hasOwn(mediaTypes,format))return;
  const video=await readFile(folder,'video.'+format);
  if(video.size>size)return;
  return {size,etag,format,offset:Math.min(video.size,size-1)};
 }catch(error){
  if(error.name!=='NotFoundError'&&!(error instanceof SyntaxError))throw error;
 }
}

export async function readDownload(root,id){
 if(!idPattern.test(id))throw Error('Invalid download.');
 const folder=await root.getDirectoryHandle(id);
 const file=await readJSON(folder,'title.json');
 if(file.id!==id||!file.size||!Object.hasOwn(mediaTypes,file.format))throw Error('Incomplete download.');
 const video=await readFile(folder,'video.'+file.format);
 if(video.size!==file.size)throw Error('Incomplete download.');
 const type=file.format==='m4v'?mediaTypes.mp4:mediaTypes[file.format];
 return {file,video:video.type===type?video:video.slice(0,video.size,type)};
}

// Never reclaim a completed copy. A partial with an entity tag is safe to
// resume. Only an unidentified, unpublished file needs a fresh start.
export async function resumeDownload(root,id){
 try{return (await readDownload(root,id)).file;}
 catch(error){
  if(error.name!=='NotFoundError')throw Error('Remove the incomplete copy and try again.');
 }
 const folder=await root.getDirectoryHandle(id).catch(error=>{
  if(error.name!=='NotFoundError')throw error;
 });
 if(!folder)return;
 try{await folder.getFileHandle('title.json');}
 catch(error){
  if(error.name!=='NotFoundError')throw error;
  if(await partialDownload(root,id))return;
  await root.removeEntry(id,{recursive:true});
  return;
 }
 throw Error('Remove the incomplete copy and try again.');
}

export async function savedTitles(){
 if(globalThis.lunaApp)return globalThis.lunaApp.saved();
 const root=await downloadFolder(),titles=[];
 for await(const [id,entry] of root.entries()){
  if(!idPattern.test(id)||entry.kind!=='directory')continue;
  try{titles.push((await readDownload(root,id)).file);}
  catch{
   // A writer may have run out of space before publishing its metadata.
   // Count the files actually on disk, even without a resume marker.
   let size=0;
   for(const format of Object.keys(mediaTypes)){
    try{size+=(await readFile(entry,'video.'+format)).size;}catch{}
   }
   titles.push({id,title:'Incomplete download',incomplete:true,size});
  }
 }
 return titles;
}

export async function loadInitialHistory(file){
 const folder=await (await downloadFolder()).getDirectoryHandle(file.id);
 const {viewer,point}=await readJSON(folder,'progress.json');
 applyDownloadHistory(file,viewer,point);
 await folder.removeEntry('progress.json');
}

export function withDownloadLock(id,action){
 if(!idPattern.test(id))throw Error('Invalid download.');
 return navigator.locks.request('lunaflix-'+id,{ifAvailable:true},lock=>{
  if(!lock)throw Error('This download is open in another window.');
  return action();
 });
}

async function deleteLocalFile(id,incomplete){
  if(globalThis.lunaApp)return globalThis.lunaApp.remove(id);
  const root=await downloadFolder();
  if(incomplete){
   // An earlier scan can be stale after the background worker closes.
   const completed=await readDownload(root,id).catch(error=>{
    if(error.name!=='NotFoundError'&&error.message!=='Incomplete download.')throw error;
   });
   if(completed)throw Error('The download finished. Refresh Downloads first.');
  }
  await root.removeEntry(id,{recursive:true});
}

export async function deleteDownload(id,incomplete=false){
 await withDownloadLock(id,async()=>{
  await deleteLocalFile(id,incomplete);
  await deleteSubtitles(id).catch(()=>{});
  if(globalThis.caches)await caches.open(artCache).then(cache=>Promise.all(['info','still'].map(kind=>cache.delete(artKey(kind,id))))).catch(()=>{});
 });
 // Pending profile updates are stored separately. Removing a download
 // before coming home must not discard that viewer's last checkpoint.
 try{
  const key=progressKey(id);
  localStorage.removeItem(key);
  for(let i=localStorage.length-1;i>=0;i--){
   const name=localStorage.key(i);
   if(name?.startsWith(key+'.'))localStorage.removeItem(name);
  }
 }catch{}
}

const progressKey=(id,viewer)=>'lunaflix-position-'+id+(viewer?'.'+viewer:'');
export function savedProgress(id,viewer){
 try{
  const key=progressKey(id,viewer);
  let data=localStorage.getItem(key);
  // A legacy resume point has no known author. Keep it locally for the
  // first viewer who opens it, without sending a speculative history update.
  if(viewer&&data==null){
   data=localStorage.getItem(progressKey(id));
   if(data!=null){
    localStorage.setItem(key,data);
    localStorage.removeItem(progressKey(id));
   }
  }
  const entry=JSON.parse(data);
  // The first release saved only a number of seconds.
  if(Number.isFinite(entry))return {position:entry};
  if(Number.isFinite(entry?.position))return entry;
 }catch{}
 return {position:0};
}

export const savedPosition=(id,viewer)=>savedProgress(id,viewer).position;

export function savePosition(id,position,duration,completed=false,viewer,updated=Date.now()){
 const previous=savedProgress(id,viewer);
 const entry={position,duration,completed,updated,watched:completed||previous.watched,watchedAt:previous.watchedAt};
 try{localStorage.setItem(progressKey(id,viewer),JSON.stringify(entry));}catch{}
}

export function markDownload(id,watched,viewer,watchedAt=Date.now()){
 const entry={...savedProgress(id,viewer),watched,watchedAt};
 if(!watched)entry.completed=false;
 try{localStorage.setItem(progressKey(id,viewer),JSON.stringify(entry));}catch{}
}

// Playback and explicit watched choices have independent clocks. Import a
// newer rewind or reset as-is, and never send an imported point back as a play.
export function applyDownloadHistory(file,viewer,point){
 if(!viewer||!point)return false;
 const old=savedProgress(file.id,viewer),next={...old};
 const {position,updated,watched,watchedAt}=point;
 if(Number.isFinite(position)&&position>=0&&Number.isSafeInteger(updated)&&updated>=0&&
    updated>=(old.updated??0)&&(updated||!old.position||old.updated===0)){
  const duration=point.duration||file.duration||old.duration;
  const completed=finished({...point,duration});
  Object.assign(next,{position:completed?0:position,duration,completed,updated,
   rank:point.rank,exitedAtStart:point.exitedAtStart});
  if(!old.watchedAt&&watched===undefined)delete next.watched;
 }
 if(typeof watched==='boolean'&&Number.isSafeInteger(watchedAt)&&watchedAt>=(old.watchedAt??0)){
  Object.assign(next,{watched,watchedAt});
 }
 const data=JSON.stringify(next);
 if(data===JSON.stringify(old))return false;
 localStorage.setItem(progressKey(file.id,viewer),data);
 return true;
}

async function writeFile(folder,name,source,size,signal,progress,offset=0){
 const file=await folder.getFileHandle(name,{create:true});
 const handle=await file.createSyncAccessHandle();
 let bytes=offset,flushed=offset;
 try{
  handle.truncate(offset);
  const reader=source.getReader();
  for(;;){
   signal.throwIfAborted();
   const {value,done}=await reader.read();
   if(done)break;
   if(bytes+value.length>size)throw Error('The video size changed. Try again.');
   const written=handle.write(value,{at:bytes});
   if(written!==value.length)throw Error('Could not save the complete file. Check free space.');
   bytes+=written;
   if(bytes-flushed>=8*1024*1024){handle.flush();flushed=bytes;}
   progress?.(bytes,size);
  }
  if(bytes!==size)throw Error('Transfer interrupted. Reconnect to home Wi-Fi and retry.');
 }finally{
  try{handle.flush();}finally{handle.close();}
 }
}

export async function saveDownload(file,response,signal,progress,partial){
 if(!idPattern.test(file.id))throw Error('Invalid download.');
 const length=Number(response.headers.get('Content-Length'));
 const etag=response.headers.get('ETag');
 const offset=response.status===206?partial?.offset:0;
 const size=offset+length;
 const format=downloadFormat(response.headers);
 if(response.status===206&&(!offset||partial.etag!==etag||partial.format!==format||partial.size!==size||
    response.headers.get('Content-Range')!=='bytes '+offset+'-'+(size-1)+'/'+size))
  throw Error('Could not resume a complete video safely.');
 if(![200,206].includes(response.status)||!Number.isSafeInteger(size)||length<=0||!format||!response.body)
  throw Error('Could not get a complete video from the PC. Try again at home.');
 // Only a write can establish whether the video fits. An estimate may be
 // smaller than this response even when there is plenty of space.
 const root=await downloadFolder();
 // Never truncate a previously completed download, even on a stale retry.
 const exists=await root.getDirectoryHandle(file.id).then(()=>true,error=>{
  if(error.name!=='NotFoundError')throw error;
  return false;
 });
 if(exists){
  if(!partial||await resumeDownload(root,file.id))throw Error('Remove the previous copy in Downloads first.');
  // If-Range returns 200 when the source changed. Discard only stale bytes.
  if(!offset)await root.removeEntry(file.id,{recursive:true});
 }
 const folder=await root.getDirectoryHandle(file.id,{create:true});
 const resumable=/^"[^"]+"$/.test(etag);
 try{
  if(resumable&&!offset)await writeJSON(folder,'partial.json',{etag,size,format});
  if(offset)progress?.(offset,size);
  await writeFile(folder,'video.'+format,response.body,size,signal,progress,offset);
  signal.throwIfAborted();
  const saved={...offlineMetadata(file),size,format,playable:true,downloadedAt:Date.now()};
  await writeJSON(folder,'title.json',saved);
  await folder.removeEntry('partial.json').catch(()=>{});
  return saved;
 }catch(error){
  // Only this writer's uncommitted directory is removed on failure.
  if(!resumable||signal.aborted)await root.removeEntry(file.id,{recursive:true}).catch(()=>{});
  throw error;
 }
}
