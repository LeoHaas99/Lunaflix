import {downloadFolder,offlineMetadata,partialDownload,resumeDownload,readJSON,writeJSON,withDownloadLock} from './phone-storage.js';
import {subtitleRequest,fetchSubtitles} from './phone-subtitles.js';
import {dolbyCodecs,hdrQuality,rtxQuality} from './phone-formats.js';
import {partURL,firstPart,saveParts,partExtras,signalPC} from './phone-parts.js';

export function supportedAudio(){
 const audio=document.createElement('audio');
 return Object.entries({...dolbyCodecs,dts:'dtsc',flac:'fLaC',opus:'opus',alac:'alac',mp3:'mp4a.6B'})
  .filter(([,codec])=>audio.canPlayType('audio/mp4; codecs="'+codec+'"')).map(([name])=>name);
}

function pause(ms,signal,reconnect=false){
 return new Promise(resolve=>{
  function done(){
   clearTimeout(timer);
   signal.removeEventListener('abort',done);
   window.removeEventListener('online',done);
   document.removeEventListener('visibilitychange',visible);
   resolve();
  }
  const visible=()=>{if(!document.hidden)done();};
  const timer=setTimeout(done,ms);
  signal.addEventListener('abort',done,{once:true});
  if(reconnect){
   window.addEventListener('online',done);
   document.addEventListener('visibilitychange',visible);
  }
  if(signal.aborted)done();
 });
}

async function prepare(job,signal,retry){
 const request=AbortSignal.any?AbortSignal.any([signal,AbortSignal.timeout(30000)]):signal;
 const response=await fetch('/video/'+job.file.id,{method:'POST',signal:request,headers:{'Content-Type':'application/json','X-Lunaflix-Profile':job.viewer||''},
  body:JSON.stringify({hevc:false,quality:job.quality,audio:job.audio,supportedAudio:job.supportedAudio,retry,
   download:job.download,progressive:!!globalThis.FileSystemFileHandle?.prototype.createWritable})});
 if(response.status===410)return {state:'cancelled'};
 if(response.status>=500)throw new TypeError('PC unavailable.');
 if(!response.ok)throw Error('Could not prepare this title. Reconnect to your library and retry.');
 const result=await response.json();
 if(result.state==='failed'&&rtxQuality(job.quality))throw Error('Couldn’t prepare RTX video. Check for an SDR source, a working RTX encoder and free PC space.');
 if(result.state==='failed'&&hdrQuality(job.quality))throw Error('Couldn’t prepare HDR10. Check the source, FFmpeg Full and free PC space.');
 if(!['ready','busy','pending'].includes(result.state))throw Error('The PC couldn’t prepare this title.');
 return result;
}

function preparing({state,seconds,percent,minutes}){
 if(state==='busy')return {status:'Waiting for another PC conversion or transfer',minutes};
 if(percent==null&&seconds)return {status:'Prepared '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')};
 return {status:'Preparing',percent:percent??0,minutes};
}

function foreground({file,viewer},url,signal,report){
 return new Promise((resolve,reject)=>{
  const worker=new Worker('/phone-writer.js',{type:'module'});
  const cancel=()=>worker.postMessage({cancel:true});
  signal.addEventListener('abort',cancel,{once:true});
  const finish=({saved,retry,error})=>{
   signal.removeEventListener('abort',cancel);
   worker.terminate();
   if(error)reject(retry?new TypeError(error):Error(error));
   else resolve(saved);
  };
  worker.onmessage=({data})=>data.status?report(data):finish(data);
  worker.onerror=()=>finish({error:'Could not start the download. Reopen the app at home.'});
  worker.postMessage({file,viewer,url});
 });
}

const manifest=(root,id)=>readJSON(root,id+'.job').catch(error=>{
 if(error.name!=='NotFoundError')throw error;
});

// Schedule the transfer while the window is active. Background Fetch owns
// the requests through screen lock, page suspension and app restarts.
async function schedule(manager,root,job,url,partial,size,layout){
 const {file}=job,offset=partial?.offset||0;
 const token='lunaflix-'+file.id+'-'+crypto.randomUUID();
 const parts=Math.max(1,Math.min(256,Math.ceil(((size||file.sourceBytes||0)-offset)/(32*1024*1024))));
 const first=layout?firstPart(layout,partial):0;
 const requests=layout?Array.from({length:layout.parts-first},(_,i)=>
  new Request(new URL(partURL(url,i+first),location.origin),{headers:{'If-Match':layout.etag}})):
 Array.from({length:parts},(_,index)=>{
  const part=new URL(url,location.origin);
  part.searchParams.set('part',[index,parts,offset].join('-'));
  return new Request(part,{headers:partial?{'If-Match':partial.etag}:{}});
 });
 // The subtitle bundle is part of the browser-owned transfer too. Its
 // size is unknown until extraction, so do not impose a video-only byte cap.
 requests.push(new Request(new URL(subtitleRequest(file.id),location.origin)));
 const record={file:offlineMetadata(file),viewer:job.viewer,poster:file.poster,backdrop:file.backdrop,token,parts,offset,etag:partial?.etag,size,state:'running',layout,download:job.download};
 try{
  await writeJSON(root,file.id+'.job',record);
  await manager.fetch(token,requests,{title:'Lunaflix · '+file.title});
  return record;
 }catch{
  await root.removeEntry(file.id+'.job').catch(()=>{});
  return null;
 }
}

async function follow(manager,root,job,record,url,signal,report){
 let {size,offset,token}=record;
 let lastCheck=0,missing=0;
 for(;;){
  const registration=await manager.get(token);
  if(signal.aborted){
   await registration?.abort().catch(()=>{});
   return;
  }
  const current=await manifest(root,job.file.id);
  if(!current||current.state!=='running')break;
  if(current.token!==token)throw Error('This download is open in another window.');
  if(!registration){
   // The browser releases the registration before the service worker finishes
   // committing the file. A Web Lock also covers slow copies on large films.
   if(++missing>4)break;
  }else if(registration.result){
   report({status:registration.result==='success'?'Saving on phone':'Finishing transfer',background:true});
  }else if(!record.layout){
   if(!size&&Date.now()-lastCheck>1800){
    lastCheck=Date.now();
    try{
     const state=registration.downloaded||job.quality==='original'?{state:'ready'}:await prepare(job,signal,false);
     if(state.state!=='ready')report({...preparing(state),background:true});
     else{
      const head=await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(5000)});
      if(head.ok)size=Number(head.headers.get('Content-Length'));
     }
    }catch{} // The browser may still be retrying while the phone is offline.
   }
   if(size)report(offset+registration.downloaded>=size?{status:'Finishing download',background:true}:
    {status:'Downloading',percent:Math.floor((offset+registration.downloaded)/size*100),size,background:true});
  }
  await pause(450,signal);
 }
 return navigator.locks.request('lunaflix-'+job.file.id,async()=>{
  const file=await resumeDownload(root,job.file.id);
  const state=(await manifest(root,job.file.id))?.state;
  await root.removeEntry(job.file.id+'.job').catch(()=>{});
  if(file)return file;
  if(state==='cancelled'||signal.aborted)return;
  if(state==='full')throw Error('Storage full. Retry to save directly with Lunaflix open, or choose a smaller download.');
  throw new TypeError('Background download interrupted.');
 });
}

async function transfer(job,signal,report,manager){
 const conversion=job.quality!=='original';
 job={...job,file:{...job.file,quality:job.quality}};
 const {id}=job.file,root=await downloadFolder();
 const url='/video/'+id+(conversion?'?prepared=1&quality='+job.quality:'?original=1')+(job.download?'&download='+job.download:'');
 const current=await manifest(root,id);
 if(current&&manager)return follow(manager,root,job,current,url,signal,report);
 const existing=await withDownloadLock(id,()=>resumeDownload(root,id));
 if(existing)return existing;
 const partial=await partialDownload(root,id);
 let retry=true;
 while(conversion){
  signal.throwIfAborted();
  const state=await prepare(job,signal,retry);
  retry=false;
  if(state.state==='cancelled')return;
  // Keep the language of the actual converted track with the offline copy.
  if(state.audioLanguage)job={...job,file:{...job.file,audioLanguage:state.audioLanguage}};
  if(state.layout&&(state.state!=='ready'||partial?.part!=null)){
   const {layout}=state;
   report({status:'Preparing and downloading',percent:state.percent??0});
   if(manager){
    const record=await schedule(manager,root,job,url,partial,undefined,layout);
    if(record){
     report({status:'Preparing and downloading',percent:state.percent??0,background:true});
     return follow(manager,root,job,record,url,signal,report);
    }
   }
   return withDownloadLock(id,async()=>{
    const result=await saveParts(root,job.file,layout,index=>fetch(partURL(url,index),
     {headers:{'If-Match':layout.etag},signal}),signal);
    report({status:'Saving artwork and subtitles…'});
    await partExtras(root,job.file,job.viewer,fetchSubtitles(id,null,signal));
    return result;
   });
  }
  if(state.state==='ready')break;
  report(preparing(state));
  if(manager&&state.state==='pending'&&!partial){
   const record=await schedule(manager,root,job,url);
   if(record)return follow(manager,root,job,record,url,signal,report);
   manager=null;
  }
  await pause(2000,signal);
 }
 signal.throwIfAborted();
 if(manager){
  const head=await fetch(url,{method:'HEAD',signal});
  const size=Number(head.headers.get('Content-Length'));
  if(head.ok&&size>0&&(!partial||partial.etag===head.headers.get('ETag'))){
   // Background Fetch retains its parts while the worker writes the final
   // file. Stream large originals directly into storage when space is tight.
   const space=await navigator.storage.estimate?.();
   if(!space||space.quota-space.usage>=2*size-(partial?.offset||0)){
    const record=await schedule(manager,root,job,url,partial,size);
    if(record)return follow(manager,root,job,record,url,signal,report);
   }
  }
 }
 signal.throwIfAborted();
 report({status:'Downloading'});
 return foreground(job,url,signal,report);
}

export async function runDownload(job,signal,report){
 if(!job.download)return runTransfer(job,signal,report);
 const controller=new AbortController(),url='/api/downloads/'+job.download;
 const cancel=()=>{void signalPC(job.download,'cancel');controller.abort();};
 signal.addEventListener('abort',cancel,{once:true});
 if(signal.aborted)cancel();
 let checking=false,background=false;
 const timer=setInterval(async()=>{
  if(checking||controller.signal.aborted)return;
  checking=true;
  try{
   const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
   if(!response.ok)return;
   const state=await response.json();
   if(state.state==='cancelled'){
    job.pcCancelled=true;
    controller.abort();
   }else if(state.state==='preparing'&&state.bytes){
    const received=state.bytes>=1e9?(state.bytes/1e9).toFixed(2)+' GB':Math.ceil(state.bytes/1e6)+' MB';
    report({status:received+' sent · Preparing',percent:state.percent,minutes:state.minutes,background});
   }else if(state.state==='preparing')report({...preparing(state),background});
   else if(state.state==='sending'&&state.total)report({status:'Downloading',percent:state.percent,size:state.total,background});
  }catch{}finally{checking=false;}
 },2000);
 try{
  return await runTransfer(job,controller.signal,data=>{background=!!data.background;report(data);});
 }finally{
  clearInterval(timer);
  signal.removeEventListener('abort',cancel);
  if(!controller.signal.aborted)void signalPC(job.download,'finish');
 }
}

async function runTransfer(job,signal,report){
 if(hdrQuality(job.quality))job={...job,supportedAudio:supportedAudio()};
 const registration=await navigator.serviceWorker.ready;
 let manager=!job.foreground&&registration.active?.scriptURL.endsWith('/phone-background.js')&&registration.backgroundFetch;
 let delay=2000;
 while(!signal.aborted){
  try{
   const file=await transfer(job,signal,report,manager);
   if(file)return file;
   break;
  }catch(error){
   if(signal.aborted)break;
   if(error.name==='QuotaExceededError')throw Error('Storage full. Free space or choose a smaller download.');
   if(!(error instanceof TypeError)&&!['TimeoutError','AbortError'].includes(error.name))throw error;
   report({status:'Reconnecting…'});
   await pause(delay,signal,true);
   delay=Math.min(delay*2,30000);
   // A browser may deny or drop background work. The foreground writer
   // resumes from the last committed byte with the same entity validator.
   manager=null;
  }
 }
 const id=job.file.id;
 return navigator.locks.request('lunaflix-'+id,async()=>{
  const root=await downloadFolder();
  await root.removeEntry(id+'.job').catch(()=>{});
  const saved=await resumeDownload(root,id);
  if(!saved)await root.removeEntry(id,{recursive:true}).catch(()=>{});
  return saved;
 });
}
