// The installed mobile app owns a small directory per edition or episode.
// A file becomes playable only after the writer flushes it and records its size.
export function installedMobile(win){
 const nav=win.navigator;
 const mobile=nav.userAgentData?.mobile||/Android|iPhone|iPad|iPod/i.test(nav.userAgent)||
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
  return entries.filter(entry=>idPattern.test(entry?.id)&&['480','720','1080'].includes(entry.quality));
 }catch{return [];}
}

export function saveQueue(jobs){
 const entries=Array.from(jobs).filter(job=>!job.cancelled).map(({file,quality})=>({id:file.id,quality}));
 try{
  if(entries.length)localStorage.setItem(queueKey,JSON.stringify(entries));
  else localStorage.removeItem(queueKey);
  return true;
 }catch{return false;}
}

const artCache='lunaflix-saved-posters';
const artKey=id=>'/saved-poster/'+id;

// Only explicitly downloaded titles get artwork. One poster per show.
export async function savePoster({poster,groupId}){
 if(!idPattern.test(groupId)||!/^\/artwork\/(movie|tv)-\d+-poster\.(jpg|png)$/.test(poster))return;
 const cache=await caches.open(artCache);
 if(await cache.match(artKey(groupId)))return;
 const response=await fetch(poster,{signal:AbortSignal.timeout(4000)});
 if(response.ok&&response.headers.get('Content-Type')?.startsWith('image/'))
  await cache.put(artKey(groupId),response);
}

export async function loadPoster(groupId){
 const response=await (await caches.open(artCache)).match(artKey(groupId));
 return response?.blob();
}

export async function removePoster(groupId){
 await (await caches.open(artCache)).delete(artKey(groupId));
}
export async function downloadFolder(){
 const root=await navigator.storage.getDirectory();
 return root.getDirectoryHandle('lunaflix-downloads',{create:true});
}

const readFile=async(folder,name)=>(await folder.getFileHandle(name)).getFile();

export async function readDownload(root,id){
 if(!idPattern.test(id))throw Error('Invalid download.');
 const folder=await root.getDirectoryHandle(id);
 const file=JSON.parse(await (await readFile(folder,'title.json')).text());
 if(file.id!==id||!file.size||!['mp4','webm'].includes(file.format))throw Error('Incomplete download.');
 const video=await readFile(folder,'video.'+file.format);
 if(video.size!==file.size)throw Error('Incomplete download.');
 return {file,video};
}

// A reload can kill the writer before it flushes the video and publishes
// title.json. Only the next writer holding the same lock can reclaim it.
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
  await root.removeEntry(id,{recursive:true});
  return;
 }
 throw Error('Remove the incomplete copy and try again.');
}

export async function savedTitles(){
 const root=await downloadFolder(),titles=[];
 for await(const [id,entry] of root.entries()){
  if(!idPattern.test(id)||entry.kind!=='directory')continue;
  try{titles.push((await readDownload(root,id)).file);}
  catch{
   // An interrupted download can occupy space. Let the owner clear or retry it.
   titles.push({id,title:'Incomplete download',incomplete:true});
  }
 }
 return titles;
}

export function withDownloadLock(id,action){
 if(!idPattern.test(id))throw Error('Invalid download.');
 return navigator.locks.request('lunaflix-'+id,{ifAvailable:true},lock=>{
  if(!lock)throw Error('This download is open in another window.');
  return action();
 });
}

export async function deleteDownload(id){
 await withDownloadLock(id,async()=>{
  const root=await downloadFolder();
  await root.removeEntry(id,{recursive:true});
 });
 try{localStorage.removeItem('lunaflix-position-'+id);}catch{}
}

export function savedPosition(id){
 try{return Number(localStorage.getItem('lunaflix-position-'+id))||0;}catch{return 0;}
}

export function savePosition(id,position){
 try{localStorage.setItem('lunaflix-position-'+id,String(position));}catch{}
}

async function writeFile(folder,name,source,size,signal,progress){
 const file=await folder.getFileHandle(name,{create:true});
 const handle=await file.createSyncAccessHandle();
 let bytes=0;
 try{
  handle.truncate(0);
  const reader=source.getReader();
  for(;;){
   signal.throwIfAborted();
   const {value,done}=await reader.read();
   if(done)break;
   if(bytes+value.length>size)throw Error('The video size changed. Try again.');
   const written=handle.write(value,{at:bytes});
   if(written!==value.length)throw Error('Could not save the complete file. Check free space.');
   bytes+=written;
   progress?.(bytes,size);
  }
  if(bytes!==size)throw Error('Transfer interrupted. Reconnect to home Wi-Fi and retry.');
  handle.flush();
 }finally{handle.close();}
}

export async function saveDownload(file,response,signal,progress){
 if(!idPattern.test(file.id))throw Error('Invalid download.');
 const size=Number(response.headers.get('Content-Length'));
 const format={'video/mp4':'mp4','video/webm':'webm'}[response.headers.get('Content-Type')?.split(';')[0]];
 if(response.status!==200||!Number.isSafeInteger(size)||size<=0||!format||!response.body)
  throw Error('Could not get a complete video from the PC. Try again at home.');
 const space=await navigator.storage.estimate?.();
 if(space&&space.quota-space.usage<size)throw Error('Not enough room. Free some phone storage and retry.');
 const root=await downloadFolder();
 // Never truncate a previously completed download, even on a stale retry.
 const exists=await root.getDirectoryHandle(file.id).then(()=>true,error=>{
  if(error.name!=='NotFoundError')throw error;
  return false;
 });
 if(exists)throw Error('Remove the previous copy in Downloads first.');
 const folder=await root.getDirectoryHandle(file.id,{create:true});
 try{
  await writeFile(folder,'video.'+format,response.body,size,signal,progress);
  signal.throwIfAborted();
  const {id,groupId,kind,title,year,season,episode,episodeTitle,edition}=file;
  const saved={id,groupId,kind,title,year,season,episode,episodeTitle,edition,size,format,playable:true};
  const metadata=new Blob([JSON.stringify(saved)]);
  await writeFile(folder,'title.json',metadata.stream(),metadata.size,signal);
  return saved;
 }catch(error){
  // Only this writer's uncommitted directory is removed on failure.
  await root.removeEntry(file.id,{recursive:true}).catch(()=>{});
  throw error;
 }
}
