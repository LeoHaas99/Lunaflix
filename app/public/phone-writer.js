import {downloadFolder,resumeDownload,saveDownload,savePoster,withDownloadLock} from './phone-storage.js';

// The PC prepares one complete, seekable H.264/AAC file at a time. Keep the
// network stream and synchronous filesystem writes off the phone's UI thread.
let active;
async function download({file,conversion,quality},signal){
 const existing=await resumeDownload(await downloadFolder(),file.id);
 if(existing)return existing;
 let url='/video/'+file.id;
 if(conversion){
  let retry=true;
  for(;;){
   const request=AbortSignal.any?AbortSignal.any([signal,AbortSignal.timeout(30000)]):signal;
   const result=await fetch(url,{method:'POST',signal:request,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({hevc:false,quality,retry})});
   if(!result.ok)throw Error('Could not prepare this title. Reconnect to your library and retry.');
   const {state,percent,seconds,minutes}=await result.json();
   if(state==='ready')break;
   if(state!=='busy'&&state!=='pending')throw Error('The PC couldn’t prepare this title.');
   const elapsed=seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'';
   if(state==='busy')self.postMessage({status:'Waiting for PC'});
   else if(percent==null&&elapsed)self.postMessage({status:'Prepared '+elapsed});
   else self.postMessage({status:'Preparing',percent:percent??0,minutes});
   retry=false;
   await new Promise(resolve=>setTimeout(resolve,2000));
  }
  url+='?prepared=1&quality='+quality;
 }
 const response=await fetch(url,{signal});
 let last=-1;
 const saved=await saveDownload(file,response,signal,(bytes,size)=>{
  const percent=Math.floor(100*bytes/size);
  if(last!==percent)self.postMessage({status:'Downloading',percent,size});
  last=percent;
 });
 await savePoster(file).catch(()=>{});
 return saved;
}

self.onmessage=async({data})=>{
 if(data.cancel){active?.abort();return;}
 if(active)return;
 const job=active=new AbortController();
 try{
  const saved=await withDownloadLock(data.file.id,()=>download(data,job.signal));
  self.postMessage({saved});
 }catch(error){
  const message=error.name==='QuotaExceededError'?'Storage full. Free space and retry.':
   error.name==='TimeoutError'||error instanceof TypeError?'Connection lost. Check home Wi-Fi and retry.':error.message;
  self.postMessage(job.signal.aborted?{cancelled:true}:{error:message});
 }finally{job.abort();active=null;}
};
