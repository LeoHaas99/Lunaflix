// The browser can wake just this module after a download, with no window open.
import './phone-worker.js';
import {downloadFormat} from './phone-formats.js';
import {saveParts,partExtras,signalPC} from './phone-parts.js';
import {historyTag,flushHistory,saveInitialHistory,fetchPoints} from './phone-sync.js';
import {downloadFolder,readJSON,writeJSON,readDownload,partialDownload,fetchExtras,saveExtras,savedTitles} from './phone-storage.js';
import {refreshTag,backgroundViewer,saveRefresh,scheduleRefresh,updateSubscription} from './phone-refresh.js';
import {saveSubtitles,subtitleRequest} from './phone-subtitles.js';

const completed=async()=>(await savedTitles()).filter(f=>!f.incomplete);
async function refresh(){
 // Finish outgoing edits first. Never replace an unacknowledged checkpoint.
 const {result,held}=await flushHistory();
 let saved=false;
 try{
  const viewer=await backgroundViewer();
  if(!viewer)return;
  const copies=await completed();
  // A viewer switch or removal may have happened away from home. Repair
  // the device subscription the next time the worker can reach the PC.
  const registration=(await self.clients.matchAll({type:'window'})).length?null:
   updateSubscription(self.registration,viewer,copies).catch(()=>{});
  if(!copies.length){await registration;return;}
  const pending=new Set(held.filter(c=>c.viewer===viewer).map(c=>c.id));
  const {points,playing}=await fetchPoints(viewer,copies.filter(file=>!pending.has(file.id)));
  saved=await saveRefresh(viewer,copies,points,playing||pending.size?0:Date.now());
  await registration;
  return saved&&!playing;
 }finally{
  if(saved||result.updated.size||result.removed){
   for(const client of await self.clients.matchAll({type:'window'}))client.postMessage({type:historyTag,...result});
  }
  if(result.retry)throw Error('History still pending');
 }
}
async function sync(){
 return navigator.locks.request('lunaflix-worker-sync',refresh);
}
self.addEventListener('sync',event=>{
 if(event.tag===historyTag||event.tag===refreshTag)event.waitUntil(sync());
});
self.addEventListener('periodicsync',event=>{
 if(event.tag===refreshTag)event.waitUntil(sync());
});

// Web Push requires a user-visible notification, including on a failed
// connection. A single tag replaces earlier notices without disclosing titles.
self.addEventListener('push',event=>event.waitUntil((async()=>{
 const update=sync().then(saved=>saved?'Your downloads are ready to resume offline.':'Your player closed. Progress will refresh on the next sync.',
  async error=>{
   if(error.status===401)return 'Unlock your library on home Wi-Fi to sync progress.';
   await self.registration.sync?.register(refreshTag).catch(()=>{});
   return 'Couldn’t reach your PC. Reconnect to home Wi-Fi to sync progress.';
  });
 let timer;
 const slow=new Promise(resolve=>{timer=setTimeout(()=>resolve('Player closed. Checking progress on home Wi-Fi…'),3000);});
 const body=await Promise.race([update,slow]);
 clearTimeout(timer);
 await self.registration.showNotification('Lunaflix',{body,icon:'/icon-192.png',tag:refreshTag});
 await update;
})()));
self.addEventListener('notificationclick',event=>{
 if(event.notification.tag!==refreshTag)return;
 event.notification.close();
 event.waitUntil(openApp());
});

async function collect(registration,root,job){
 const {file,offset,parts}=job;
 if(job.layout){
  const records=await registration.matchAll();
  const byIndex=new Map(records.map(record=>[new URL(record.request.url).searchParams.get('piece'),record]));
  await saveParts(root,file,job.layout,index=>byIndex.get(String(index))?.responseReady);
  const subtitles=records.find(record=>new URL(record.request.url).pathname===subtitleRequest(file.id));
  await partExtras(root,{...file,poster:job.poster,backdrop:job.backdrop},job.viewer,subtitles?.responseReady);
  return;
 }
 const partial=await partialDownload(root,file.id);
 if(offset!==(partial?.offset||0)||job.etag!==partial?.etag)throw Error('Download changed.');
 const folder=await root.getDirectoryHandle(file.id,{create:true});
 // Never overwrite a published file, even after the window was closed.
 const saved=await readDownload(root,file.id).catch(error=>{
  if(error.name!=='NotFoundError')throw error;
 });
 if(saved)return;
 const records=await registration.matchAll();
 const byIndex=new Map(records.map(record=>{
  const part=new URL(record.request.url).searchParams.get('part');
  return [part,record];
 }));
 let writer,bytes=offset,info=partial;
 try{
  for(let i=0;i<parts;i++){
   const record=byIndex.get(i+'-'+parts+'-'+offset);
   if(!record)break;
   // A failed registration can still contain successfully completed parts.
   const response=await record.responseReady.catch(()=>null);
   if(response?.status!==200)break;
   const headers=response.headers,size=Number(headers.get('X-Video-Size'));
   const etag=headers.get('ETag'),start=Number(headers.get('X-Video-Offset'));
   const format=downloadFormat(headers);
   if(!Number.isSafeInteger(size)||size<=bytes||!format||!/^"[^"]+"$/.test(etag)||
      !headers.has('X-Video-Offset')||start!==bytes||
      (info&&(info.etag!==etag||info.format!==format||info.size!==size)))break;
   const blob=await response.blob();
   if(!blob.size||blob.size!==Number(headers.get('Content-Length'))||bytes+blob.size>size)break;
   if(!writer){
    info={size,etag,format};
    if(!offset)await writeJSON(folder,'partial.json',info);
    const handle=await folder.getFileHandle('video.'+format,{create:true});
    writer=await handle.createWritable({keepExistingData:!!offset});
    if(offset){await writer.truncate(offset);await writer.seek(offset);}
   }
   await writer.write(blob);
   bytes+=blob.size;
  }
 }finally{if(writer)await writer.close();}
 if(!info||bytes!==info.size)throw Error('Interrupted transfer.');
 await writeJSON(folder,'title.json',{...file,size:info.size,format:info.format,playable:true,downloadedAt:Date.now()});
 await folder.removeEntry('partial.json').catch(()=>{});
 const subtitles=records.find(record=>new URL(record.request.url).pathname===subtitleRequest(file.id));
 const extras=fetchExtras({...file,poster:job.poster,backdrop:job.backdrop},file.quality!=='original');
 await Promise.all([extras.then(saveExtras).catch(()=>{}),saveInitialHistory(folder,job.viewer,file.id).catch(()=>{}),
  subtitles?.responseReady.then(response=>saveSubtitles(file.id,response)).catch(()=>{})]);
}

async function finish(registration,cancelled){
 const match=/^lunaflix-([a-f0-9]{24})-/.exec(registration.id);
 if(!match)return;
 const id=match[1],name=id+'.job',root=await downloadFolder();
 await navigator.locks.request('lunaflix-'+id,async()=>{
  const job=await readJSON(root,name).catch(()=>null);
  if(job?.token!==registration.id||job.file.id!==id)return;
  if(cancelled){
   await signalPC(job.download,'cancel');
   await writeJSON(root,name,{...job,state:'cancelled'});
   return;
  }
  try{
   await collect(registration,root,job);
   await root.removeEntry(name);
   await signalPC(job.download,'finish');
  }catch(error){
   const full=error.name==='QuotaExceededError'||registration.failureReason==='quota-exceeded';
   await writeJSON(root,name,{...job,state:full?'full':'retry'});
  }
 });
 // This may be the first finished copy, with no page left to register it.
 if(!cancelled&&self.registration){
  const viewer=await backgroundViewer();
  if(!viewer)return;
  const copies=await completed();
  await Promise.allSettled([scheduleRefresh(self.registration,!!copies.length),updateSubscription(self.registration,viewer,copies)]);
 }
}

for(const type of ['backgroundfetchsuccess','backgroundfetchfail','backgroundfetchabort']){
 self.addEventListener(type,event=>event.waitUntil(finish(event.registration,type==='backgroundfetchabort')));
}
async function openApp(){
 const [client]=await self.clients.matchAll({type:'window'});
 if(client)return client.focus();
 return self.clients.openWindow('/');
}
self.addEventListener('backgroundfetchclick',event=>{
 if(event.registration.id.startsWith('lunaflix-'))event.waitUntil(openApp());
});
