import {partialDownload,resumeDownload,writeJSON,offlineMetadata,fetchExtras,saveExtras} from './phone-storage.js';
import {saveInitialHistory} from './phone-sync.js';
import {saveSubtitles} from './phone-subtitles.js';

export const partURL=(url,index)=>url+'&piece='+index;
export const firstPart=(layout,partial)=>partial?.etag===layout.etag&&partial.offset?partial.part??0:0;

export function signalPC(download,action){
 if(!/^[a-f0-9]{32}$/.test(download))return;
 return fetch('/api/downloads/'+download,{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},
  body:JSON.stringify({action}),signal:AbortSignal.timeout(4000)}).catch(()=>{});
}

// Both browser-managed transfers and foreground downloads use the same
// commit path. The server sends the leading MP4 block last, once FFmpeg
// has finalized the media length and the PC has verified the output.
export async function saveParts(root,file,layout,read,signal,progress){
 const {id}=file,{parts,etag}=layout;
 if(!Number.isInteger(parts)||parts<3||parts>241||!/^"[a-f0-9]{32}"$/.test(etag))throw Error('Invalid download plan.');
 const saved=await resumeDownload(root,id);
 if(saved)return saved;
 const partial=await partialDownload(root,id);
 let index=firstPart(layout,partial),bytes=index?partial.offset:0;
 const folder=await root.getDirectoryHandle(id,{create:true});
 const handle=await folder.getFileHandle('video.mp4',{create:true});
 const checkpoint=()=>writeJSON(folder,'partial.json',{format:'mp4',etag,part:index});
 if(!index)await checkpoint();
 const writer=await handle.createWritable({keepExistingData:!!index});
 try{
  for(;index<parts;index++){
   signal?.throwIfAborted();
   const response=await read(index);
   if(response?.status===410)throw new DOMException('Cancelled on PC.','AbortError');
   if(response?.status===422)throw Error('The PC couldn’t finish preparing this video. Retry in Downloads.');
   if(response?.status===409)throw new TypeError('PC stopped preparing.');
   const headers=response?.headers,final=index===parts-1;
   const start=Number(headers?.get('X-Video-Offset')),length=Number(headers?.get('Content-Length'));
   const total=Number(headers?.get('X-Video-Size'));
   const first=total?Math.min(total,65536):65536;
   if(response?.status!==200||headers.get('ETag')!==etag||!headers.has('X-Video-Offset')||
      !headers.has('Content-Length')||!Number.isSafeInteger(length)||length<0||
      start!==(final?0:index?bytes:first)||final&&(!Number.isSafeInteger(total)||total<=0||bytes!==total||length!==first))
    throw new TypeError('Incomplete download part.');
   const blob=await response.blob();
   if(blob.size!==length)throw new TypeError('Incomplete download part.');
   signal?.throwIfAborted();
   if(length)await writer.write({type:'write',position:start,data:blob});
   if(!final)bytes=start+length;
   progress?.(bytes,total);
  }
 }finally{
  await writer.close();
  if(index<parts)await checkpoint();
 }
 signal?.throwIfAborted();
 if((await handle.getFile()).size!==bytes)throw Error('Could not save the complete movie.');
 const title={...offlineMetadata(file),size:bytes,format:'mp4',playable:true,downloadedAt:Date.now()};
 await writeJSON(folder,'title.json',title);
 await folder.removeEntry('partial.json').catch(()=>{});
 return title;
}

export async function partExtras(root,file,viewer,subtitles){
 const folder=await root.getDirectoryHandle(file.id);
 await Promise.all([fetchExtras(file,true).then(saveExtras).catch(()=>{}),
  saveInitialHistory(folder,viewer,file.id).catch(()=>{}),
  subtitles?.then(response=>saveSubtitles(file.id,response)).catch(()=>{})]);
}
