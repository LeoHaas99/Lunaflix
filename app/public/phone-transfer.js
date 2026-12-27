import {downloadFolder,offlineMetadata,partialDownload,resumeDownload,readJSON,writeJSON,withDownloadLock} from './phone-storage.js';
import {subtitleRequest} from './phone-subtitles.js';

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
  body:JSON.stringify({hevc:false,quality:job.quality,audio:job.audio,retry})});
 if(response.status>=500)throw new TypeError('PC unavailable.');
 if(!response.ok)throw Error('Could not prepare this title. Reconnect to your library and retry.');
 const result=await response.json();
 if(!['ready','busy','pending'].includes(result.state))throw Error('The PC couldn’t prepare this title.');
 return result;
}

function preparing({state,seconds,percent,minutes}){
 if(state==='busy')return {status:'Waiting for PC'};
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
async function schedule(manager,root,job,url,partial,size){
 const {file}=job,offset=partial?.offset||0;
 const token='lunaflix-'+file.id+'-'+crypto.randomUUID();
 const parts=Math.max(1,Math.min(256,Math.ceil(((size||file.sourceBytes||0)-offset)/(32*1024*1024))));
 const requests=Array.from({length:parts},(_,index)=>{
  const part=new URL(url,location.origin);
  part.searchParams.set('part',[index,parts,offset].join('-'));
  return new Request(part,{headers:partial?{'If-Match':partial.etag}:{}});
 });
 // The subtitle bundle is part of the browser-owned transfer too. Its
 // size is unknown until extraction, so do not impose a video-only byte cap.
 requests.push(new Request(new URL(subtitleRequest(file.id),location.origin)));
 const record={file:offlineMetadata(file),viewer:job.viewer,poster:file.poster,backdrop:file.backdrop,token,parts,offset,etag:partial?.etag,size,state:'running'};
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
  }else{
   if(!size&&Date.now()-lastCheck>1800){
    lastCheck=Date.now();
    try{
     const state=registration.downloaded?{state:'ready'}:await prepare(job,signal,false);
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
  if(state==='full')throw Error('Storage full. Free space and retry.');
  throw new TypeError('Background download interrupted.');
 });
}

async function transfer(job,conversion,signal,report,manager){
 job={...job,file:{...job.file,quality:conversion?job.quality:'original'}};
 const {id}=job.file,root=await downloadFolder();
 const url='/video/'+id+(conversion?'?prepared=1&quality='+job.quality:'');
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
  // Keep the language of the actual converted track with the offline copy.
  if(state.audioLanguage)job={...job,file:{...job.file,audioLanguage:state.audioLanguage}};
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
   const record=await schedule(manager,root,job,url,partial,size);
   if(record)return follow(manager,root,job,record,url,signal,report);
  }
 }
 signal.throwIfAborted();
 report({status:'Downloading'});
 return foreground(job,url,signal,report);
}

export async function runDownload(job,conversion,signal,report){
 const registration=await navigator.serviceWorker.ready;
 let manager=registration.active?.scriptURL.endsWith('/phone-background.js')&&registration.backgroundFetch;
 let delay=2000;
 while(!signal.aborted){
  try{
   const file=await transfer(job,conversion,signal,report,manager);
   if(file)return file;
   break;
  }catch(error){
   if(signal.aborted)break;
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
