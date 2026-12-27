import {applyDownloadHistory} from './phone-storage.js';

export const refreshTag='lunaflix-download-progress';
const store=()=>caches.open(refreshTag);
const snapshot=viewer=>'/progress/'+encodeURIComponent(viewer);
const locked=run=>navigator.locks.request(refreshTag,run);

// The service worker cannot read localStorage. Share just the selected ID
// and a small mailbox, separate from both the app shell and the video.
export async function backgroundViewer(){
 return (await (await store()).match('/viewer'))?.text();
}
export function rememberViewer(viewer){
 return locked(async()=>{
  const cache=await store();
  if(viewer)await cache.put('/viewer',new Response(viewer));
  else await cache.delete('/viewer');
 });
}
export function saveRefresh(viewer,copies,points,when){
 return locked(async()=>{
  if(await backgroundViewer()!==viewer)return false;
  const cache=await store();
  // An open player temporarily omits its file. Retain the last settled
  // position until the window can consume it, even across repeated wakes.
  const previous=await (await cache.match(snapshot(viewer)))?.json();
  const old=new Map(previous?.entries.map(entry=>[entry.id,entry]));
  const entries=[];
  for(const file of copies){
   const {id,downloadedAt}=file,point=points.get(file);
   if(point)entries.push({id,downloadedAt,point});
   else if(old.has(id)&&old.get(id).downloadedAt===downloadedAt)entries.push(old.get(id));
  }
  await cache.put(snapshot(viewer),Response.json({viewer,entries,when:when||previous?.when}));
  return true;
 });
}
export function readRefresh(viewer,copies,canApply){
 return locked(async()=>{
  const cache=await store(),name=snapshot(viewer);
  const response=await cache.match(name);
  if(!response)return;
  const data=await response.json();
  if(data.viewer!==viewer)return;
  const files=new Map(copies.map(f=>[f.id,f])),changes=new Set();
  let deferred=false;
  for(const {id,downloadedAt,point} of data.entries){
   const file=files.get(id);
   if(!file||file.downloadedAt!==downloadedAt)continue;
   if(!canApply(file)){deferred=true;continue;}
   if(applyDownloadHistory(file,viewer,point))changes.add(id);
  }
  if(!deferred)await cache.delete(name);
  return {changes,when:deferred?0:data.when};
 });
}

export async function scheduleRefresh(registration,enabled){
 const manager=registration.periodicSync;
 if(!manager)return false;
 const scheduled=(await manager.getTags()).includes(refreshTag);
 if(!enabled){
  if(scheduled)await manager.unregister(refreshTag);
  return false;
 }
 if(!scheduled){
  const {state}=await navigator.permissions.query({name:'periodic-background-sync'});
  if(state!=='granted')return false;
  // Chrome chooses the actual interval based on usage and network conditions.
  await manager.register(refreshTag,{minInterval:60*60*1000});
 }
 return true;
}

async function pushRequest(route,viewer,value){
 const response=await fetch('/api/history/'+route,{
  method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(6500),
  headers:{'Content-Type':'application/json','X-Lunaflix-Profile':viewer},body:JSON.stringify(value)
 });
 if(!response.ok)throw Object.assign(Error('Cannot register phone'),{status:response.status});
 return response.json();
}

export async function updateSubscription(registration,viewer,copies){
 const subscription=await registration.pushManager?.getSubscription();
 if(!subscription)return false;
 return navigator.locks.request(refreshTag+'-subscription',async()=>{
  if(await backgroundViewer()!==viewer)return false;
  await pushRequest('push',viewer,{endpoint:subscription.endpoint,ids:copies.map(f=>f.id).sort()});
  return true;
 });
}

export function refreshSettings(profile,downloads){
 const panel=document.getElementById('background-sync'),status=document.getElementById('background-status');
 const label=document.getElementById('player-alert'),toggle=label.querySelector('input');
 const note=document.getElementById('alert-status');
 let registration,selected,registered,busy=false,again=false,changing=false;
 const unavailable='Scheduled checks are unavailable. Progress syncs when Lunaflix is open on home Wi-Fi.';
 const denied='Notifications are blocked. Allow them in your phone’s settings to sync when the player closes.';
 async function configure(){
  if(!downloads.loaded||!navigator.serviceWorker)return;
  if(busy||changing){again=true;return;}
  busy=true;
  try{
   const viewer=profile.value,copies=downloads.copies(),active=!!viewer&&!!copies.length;
   if(selected!==viewer){
    await rememberViewer(viewer);
    selected=viewer;
   }
   registration=await navigator.serviceWorker.ready;
   const periodic=await scheduleRefresh(registration,active).catch(()=>false);
   const supported=!!(registration.pushManager&&window.Notification);
   status.textContent=periodic?'Automatic checks are on. Your browser decides how often to sync on home Wi-Fi.':
    supported?'Use player notifications to refresh downloads while Lunaflix is closed.':unavailable;
   panel.hidden=!active&&!toggle.checked;
   if(!supported)return;
   const current=await registration.pushManager.getSubscription();
   if(changing)return;
   panel.hidden=!active&&!current;
   label.hidden=false;
   toggle.disabled=!active&&!current;
   toggle.checked=!!current;
   if(Notification.permission==='denied'){note.textContent=denied;return;}
   if(!current){registered=undefined;return;}
   const signature=JSON.stringify([current.endpoint,viewer,...copies.map(f=>f.id)]);
   if(registered===signature)return;
   if(await updateSubscription(registration,viewer,copies))registered=signature;
   note.textContent='';
  }catch{
   if(toggle.checked)note.textContent='Reconnect at home to update notifications for this profile.';
  }finally{
   busy=false;
   if(again){again=false;void configure();}
  }
 }
 toggle.onchange=async()=>{
  const enable=toggle.checked;
  changing=true;
  toggle.disabled=true;
  note.textContent='';
  try{
   if(enable){
    // iOS requires the permission prompt to start directly from the tap.
    if(await Notification.requestPermission()!=='granted')throw Error();
    const {key}=await pushRequest('push-key',profile.value,{});
    const applicationServerKey=Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
    try{
     const viewer=profile.value,copies=downloads.copies();
     if(!await updateSubscription(registration,viewer,copies))throw Error();
     registered=JSON.stringify([subscription.endpoint,viewer,...copies.map(f=>f.id)]);
    }
    catch(error){await subscription.unsubscribe();throw error;}
    note.textContent='Player notifications are on for this phone.';
   }else{
    const current=await registration.pushManager.getSubscription();
    if(current){
     if(!await current.unsubscribe())throw Error();
     await pushRequest('push',profile.value,{endpoint:current.endpoint,ids:[]}).catch(()=>{});
    }
   }
   changing=false;
   await configure();
  }catch(error){
   toggle.checked=!enable;
   note.textContent=Notification.permission==='denied'?denied:error.status===400?'This notification service is not supported.':
    'Couldn’t change notifications. Check home Wi-Fi and internet access, then retry.';
  }finally{changing=false;toggle.disabled=false;}
 };
 return configure;
}
