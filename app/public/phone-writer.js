import {downloadFolder,resumeDownload,partialDownload,saveDownload,fetchExtras,saveExtras,withDownloadLock} from './phone-storage.js';
import {fetchSubtitles,saveSubtitles} from './phone-subtitles.js';
import {saveInitialHistory} from './phone-sync.js';

// A dedicated worker keeps synchronous, resumable writes off the UI thread.
const controller=new AbortController();
async function download({file,viewer,url}){
 const root=await downloadFolder();
 const existing=await resumeDownload(root,file.id);
 if(existing)return existing;
 const partial=await partialDownload(root,file.id);
 const headers=partial?.offset?{Range:'bytes='+partial.offset+'-','If-Range':partial.etag}:{};
 const {signal}=controller;
 const network=new AbortController();
 signal.addEventListener('abort',()=>network.abort(),{once:true});
 let last=-1,timer;
 function heartbeat(){
  clearTimeout(timer);
  timer=setTimeout(()=>network.abort(),45000);
 }
 try{
  heartbeat();
  const response=await fetch(url,{headers,signal:network.signal});
  if(response.status>=500)throw new TypeError('PC unavailable.');
  const subtitles=fetchSubtitles(file.id,null,network.signal).catch(()=>null);
  const extras=fetchExtras(file,file.quality!=='original').catch(()=>[]);
  const saved=await saveDownload(file,response,signal,(bytes,size)=>{
   heartbeat();
   const percent=Math.floor(100*bytes/size);
   if(last!==percent)self.postMessage({status:'Downloading',percent,size});
   last=percent;
  },partial);
  clearTimeout(timer);
  self.postMessage({status:'Saving artwork and subtitles…'});
  timer=setTimeout(()=>network.abort(),900000);
  await Promise.all([extras.then(saveExtras).catch(()=>{}),subtitles.then(response=>saveSubtitles(file.id,response)).catch(()=>{}),
   root.getDirectoryHandle(file.id).then(folder=>saveInitialHistory(folder,viewer,file.id)).catch(()=>{})]);
  return saved;
 }finally{clearTimeout(timer);network.abort();}
}

self.onmessage=async({data})=>{
 if(data.cancel){controller.abort();return;}
 try{
  const saved=await withDownloadLock(data.file.id,()=>download(data));
  self.postMessage({saved});
 }catch(error){
  const retry=error instanceof TypeError||error.name==='AbortError'||error.message.startsWith('Transfer interrupted');
  self.postMessage({retry,error:error.name==='QuotaExceededError'?'Storage full. Free space and retry.':error.message});
 }
};
