// The browser can wake just this module after a download, with no window open.
import './phone-worker.js';
import {historyTag,flushHistory,saveInitialHistory} from './phone-sync.js';
import {downloadFolder,readJSON,writeJSON,readDownload,partialDownload,fetchExtras,saveExtras} from './phone-storage.js';
import {saveSubtitles,subtitleRequest} from './phone-subtitles.js';

self.addEventListener('sync',event=>{
 if(event.tag!==historyTag)return;
 event.waitUntil((async()=>{
  const result=await flushHistory();
  if(result.updated.size||result.removed){
   for(const client of await self.clients.matchAll({type:'window'}))client.postMessage({type:historyTag,...result});
  }
  if(result.retry)throw Error('History still pending');
 })());
});

async function collect(registration,root,job){
 const {file,offset,parts}=job;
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
   const format={'video/mp4':'mp4','video/webm':'webm'}[headers.get('Content-Type')];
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
   await writeJSON(root,name,{...job,state:'cancelled'});
   return;
  }
  try{
   await collect(registration,root,job);
   await root.removeEntry(name);
  }catch(error){
   const full=error.name==='QuotaExceededError'||registration.failureReason==='quota-exceeded';
   await writeJSON(root,name,{...job,state:full?'full':'retry'});
  }
 });
}

for(const type of ['backgroundfetchsuccess','backgroundfetchfail','backgroundfetchabort']){
 self.addEventListener(type,event=>event.waitUntil(finish(event.registration,type==='backgroundfetchabort')));
}
self.addEventListener('backgroundfetchclick',event=>{
 if(event.registration.id.startsWith('lunaflix-'))event.waitUntil((async()=>{
  const [client]=await self.clients.matchAll({type:'window'});
  if(client)return client.focus();
  return self.clients.openWindow('/');
 })());
});
