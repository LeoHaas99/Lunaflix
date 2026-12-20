// Keep one atomic, replaceable subtitle bundle per saved edition or episode.
// These private entries are separate from the versioned public shell cache.
const cacheName='lunaflix-saved-subtitles';
const key=id=>'/saved-subtitles/'+id;
export const subtitleRequest=id=>'/subtitles/'+id+'/offline';
const lookup=async id=>(await caches.open(cacheName)).match(key(id));

export async function deleteSubtitles(id){
 await (await caches.open(cacheName)).delete(key(id));
}

function info(response){
 if(!response)return;
 const h=response.headers;
 return {count:Number(h.get('X-Subtitle-Count')),size:Number(h.get('Content-Length')),
  incomplete:h.has('X-Subtitle-Incomplete'),etag:h.get('ETag')};
}

export async function subtitleInfo(id){
 return info(await lookup(id));
}

export async function fetchSubtitles(id,etag,signal=AbortSignal.timeout(900000)){
 return fetch(subtitleRequest(id),{headers:etag?{'If-None-Match':etag}:{},signal});
}

// The caller holds the title lock, including when Background Fetch finishes
// with no window open. Never replace a good copy with an interrupted update.
export async function saveSubtitles(id,response,body){
 const details=info(response);
 if(response?.status!==200||response.headers.get('Content-Type')!=='application/octet-stream'||
    !Number.isSafeInteger(details.size)||details.size<6||!Number.isInteger(details.count)||details.count<0)throw Error('Subtitles unavailable.');
 if(details.incomplete){
  const previous=await subtitleInfo(id);
  if(!details.count||previous&&(!previous.incomplete||previous.count>=details.count))throw Error('Incomplete subtitles.');
 }
 const blob=body??await response.blob();
 if(blob.size!==details.size)throw Error('Subtitle transfer interrupted.');
 await (await caches.open(cacheName)).put(key(id),new Response(blob,{headers:response.headers}));
 return details;
}

export async function localSubtitles(id){
 const response=await lookup(id);
 if(!response)return {tracks:[]};
 const blob=await response.blob();
 const length=new DataView(await blob.slice(0,4).arrayBuffer()).getUint32(0);
 let offset=4+length;
 if(offset>blob.size)throw Error('Incomplete subtitle index.');
 const tracks=JSON.parse(await blob.slice(4,offset).text());
 for(const track of tracks){
  if(!Number.isSafeInteger(track.size)||track.size<1)throw Error('Invalid subtitle size.');
  track.blob=blob.slice(offset,offset+track.size,track.overlay?'application/octet-stream':'text/vtt');
  offset+=track.size;
 }
 if(offset!==blob.size)throw Error('Incomplete subtitles.');
 return {tracks};
}

// Image tracks are sparse transparent frames. Keep a single object URL alive
// and schedule the next change on the playback clock, including after a seek.
export function showSubtitleImages(video,image,track){
 let offset=0;
 const frames=track.frames.map(([time,size])=>{
  const start=offset;
  offset+=size;
  return {time,start,end:offset};
 });
 let timer,url,current;
 const events=['timeupdate','seeking','seeked','playing','pause','ratechange'];
 function update(){
  clearTimeout(timer);
  const now=video.currentTime*1000;
  let lo=0,hi=frames.length;
  while(lo<hi){
   const mid=(lo+hi)>>>1;
   if(frames[mid].time<=now)lo=mid+1;
   else hi=mid;
  }
  const frame=frames[lo-1];
  if(frame!==current){
   current=frame;
   if(url)URL.revokeObjectURL(url);
   image.hidden=!frame;
   if(frame)image.src=url=URL.createObjectURL(track.blob.slice(frame.start,frame.end,'image/png'));
  }
  const delay=(frames[lo]?.time-now)/video.playbackRate;
  if(!video.paused&&delay>0&&delay<1000)timer=setTimeout(update,Math.max(16,delay));
 }
 for(const event of events)video.addEventListener(event,update);
 update();
 return ()=>{
  clearTimeout(timer);
  for(const event of events)video.removeEventListener(event,update);
  image.hidden=true;
  image.removeAttribute('src');
  if(url)URL.revokeObjectURL(url);
 };
}
