import {applyDownloadHistory,writeJSON} from './phone-storage.js';
import {refreshTag,readRefresh,refreshSettings} from './phone-refresh.js';

// Only IDs, playback times and explicit watched choices go in the queue.
// Both the installed window and the background worker can deliver it.
export const historyTag='lunaflix-offline-history';
const stagingKey=historyTag+'.';
// Coalesce checkpoints within one movie play. A second offline finish
// must not overwrite the first one while waiting for a connection.
const key=change=>change.viewer+'.'+change.id+(change.watched!==undefined?'.mark':change.ended?'.end':'.play')+
 (change.movieRun?'.'+change.movieRun:change.timing?'.'+change.timing.run:'');
const playerKey='lunaflix-phone-profile';
const rosterKey='lunaflix-download-viewers';
let database;
function openQueue(){
 if(!database)database=new Promise((resolve,reject)=>{
  const request=indexedDB.open(historyTag,1);
  request.onupgradeneeded=()=>request.result.createObjectStore('pending');
  request.onsuccess=()=>{
   const db=request.result;
   db.onversionchange=()=>{db.close();database=null;};
   db.onclose=()=>{database=null;};
   resolve(db);
  };
  request.onerror=()=>reject(request.error);
 }).catch(error=>{database=null;throw error;});
 return database;
}

// Compare in the same transaction as the write. A slow acknowledgment for
// 20:00 must never erase a 22:00 checkpoint made while the request was out.
async function records(changes,acknowledge=false){
 const db=await openQueue();
 return new Promise((resolve,reject)=>{
  const transaction=db.transaction('pending',changes?'readwrite':'readonly');
  const store=transaction.objectStore('pending');
  const all=changes?null:store.getAll();
  for(const change of changes||[]){
   const name=key(change),read=store.get(name);
   read.onsuccess=()=>{
    if(acknowledge){
     if(read.result?.at===change.at)store.delete(name);
    }else if(!read.result||read.result.at<change.at)store.put(change,name);
   };
  }
  transaction.oncomplete=()=>resolve(all?.result);
  transaction.onabort=()=>reject(transaction.error);
 });
}

// localStorage is synchronous, so the last pause survives a page close even
// if the browser freezes the page before the IndexedDB transaction commits.
function staged(){
 const changes=[];
 try{
  for(let i=0;i<localStorage.length;i++){
   const name=localStorage.key(i);
   if(!name?.startsWith(stagingKey))continue;
   const change=JSON.parse(localStorage.getItem(name));
   if(name===stagingKey+key(change))changes.push(change);
  }
 }catch{}
 return changes;
}
async function persist(changes){
 if(!changes.length)return;
 await records(changes);
 clearStaged(changes);
}
function clearStaged(changes){
 for(const change of changes){
  const name=stagingKey+key(change);
  try{
   if(localStorage.getItem(name)===JSON.stringify(change))localStorage.removeItem(name);
  }catch{}
 }
}

export async function deliverHistory(pending,acknowledge,send=fetch){
 const groups=new Map(),updated=new Set();
 let retry=false,conflict=false,removed=false;
 for(const change of pending.sort((a,b)=>a.at-b.at)){
  if(!groups.has(change.viewer))groups.set(change.viewer,[]);
  groups.get(change.viewer).push(change);
 }
 for(const [viewer,entries] of groups){
  for(let i=0;i<entries.length;i+=16){
   const batch=entries.slice(i,i+16);
   const response=await send('/api/history/offline',{
    method:'POST',credentials:'same-origin',redirect:'error',keepalive:true,signal:AbortSignal.timeout(7000),
    headers:{'Content-Type':'application/json','X-Lunaflix-Profile':viewer},
    body:JSON.stringify({changes:batch.map(({viewer,...change})=>change)})
   });
   if(response.status===410){
    // A deleted viewer has no successor. Never use the newly selected one.
    await acknowledge(entries.slice(i));
    removed=true;
    break;
   }
   if(!response.ok)throw Object.assign(Error('History unavailable'),{status:response.status});
   const {results}=await response.json();
   if(!Array.isArray(results)||results.length!==batch.length)throw Error('Missing history receipt');
   const done=batch.filter((_,index)=>['saved','newer','duplicate'].includes(results[index]));
   if(done.length){
    await acknowledge(done);
    updated.add(viewer);
   }
   if(results.includes('newer'))conflict=true;
   if(done.length<batch.length)retry=true;
  }
 }
 return {retry,conflict,removed,updated};
}

export async function flushHistory(){
 const pending=await records();
 const result=await deliverHistory(pending,changes=>records(changes,true));
 const held=result.retry?await records():[];
 return {result,held};
}

export async function downloadHistory(viewer,ids,send=fetch){
 const response=await send('/api/history/downloads',{
  method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(6000),
  headers:{'Content-Type':'application/json','X-Lunaflix-Profile':viewer},
  body:JSON.stringify({ids})
 });
 if(!response.ok)throw Object.assign(Error('History unavailable'),{status:response.status});
 const result=await response.json();
 if(result.viewer!==viewer||!result.history)throw Error('Unexpected profile history');
 return result;
}

// Workers cannot access localStorage. Keep the requesting viewer's position
// with a finished copy until the app first opens it, even without Wi-Fi.
export async function saveInitialHistory(folder,viewer,id){
 if(!viewer)return;
 const {history}=await downloadHistory(viewer,[id]);
 if(history[id])await writeJSON(folder,'progress.json',{viewer,point:history[id]});
}

export async function fetchPoints(viewer,copies,receive=downloadHistory){
 const points=new Map();
 let playing=false;
 for(let i=0;i<copies.length;i+=128){
  const batch=copies.slice(i,i+128);
  const result=await receive(viewer,batch.map(file=>file.id));
  playing||=result.playing;
  for(const file of batch)if(result.history[file.id])points.set(file,result.history[file.id]);
 }
 return {points,playing};
}

// Look up only completed downloads. Re-check membership after every request
// so a late response cannot recreate a deleted copy or interrupt playback.
export async function refreshCopies(viewer,copies,canApply,receive=downloadHistory){
 const {points,playing}=await fetchPoints(viewer,copies,receive);
 const changes=new Set();
 for(const [file,point] of points){
  if(canApply(file)&&applyDownloadHistory(file,viewer,point))changes.add(file.id);
 }
 return {changes,playing};
}

export function phoneSync({profile,downloads,playingId,onViewer,onSynced,onChanges}){
 const picker=document.getElementById('saved-viewer'),status=document.getElementById('history-sync');
 const refresh=document.getElementById('sync-history');
 const configure=refreshSettings(profile,downloads);
 let people=[],skew=0,last=0,timer,working=false,again=false,manual=false;
 function message(text){status.textContent=text;}
 function checked(viewer,when=0){
  let time=when;
  try{
   const name='lunaflix-history-sync.'+viewer;
   time=Math.max(time,Number(localStorage.getItem(name))||0);
   if(when)localStorage.setItem(name,String(time));
  }catch{}
  if(!time)return message('Sync progress');
  const date=new Date(time),today=date.toDateString()===new Date().toDateString();
  const stamp=today?date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):
   date.toLocaleDateString([],{month:'short',day:'numeric'});
  message('Synced '+stamp);
 }
 function display(){
  picker.replaceChildren(...people.map(person=>new Option(person.name,person.id)));
  picker.value=profile.value;
  picker.disabled=people.length<2;
  picker.hidden=!picker.value;
  checked(profile.value);
 }
 try{
  profile.value=localStorage.getItem(playerKey)||'';
  const saved=JSON.parse(localStorage.getItem(rosterKey));
  people=saved?.people||[];
  skew=saved?.skew||0;
  display();
 }catch{}
 picker.onchange=()=>{
  const person=people.find(person=>person.id===picker.value);
  if(!person)return;
  profile.value=person.id;
  try{localStorage.setItem(playerKey,person.id);}catch{}
  checked(person.id);
  onViewer(person.id);
  wake();
 };
 function select(person,profiles,serverTime){
  profile.value=person.id;
  people=profiles.map(({id,name})=>({id,name}));
  if(Number.isSafeInteger(serverTime))skew=serverTime-Date.now();
  try{
   localStorage.setItem(playerKey,person.id);
   localStorage.setItem(rosterKey,JSON.stringify({people,skew}));
  }catch{}
  display();
  wake();
 }
 function background(tag=historyTag){
  navigator.serviceWorker?.ready.then(reg=>reg.sync?.register(tag)).catch(()=>{});
 }
 function schedule(delay=0){
  if(working){again=true;return;}
  clearTimeout(timer);
  timer=setTimeout(sync,delay);
 }
 // The phone may already be in airplane mode when it first sees a worker
 // update. Apply it before testing connectivity and before the first render.
 async function restore(viewer=profile.value,copies=downloads.copies(),pending,generation=last){
  pending??=viewer&&copies.length?staged().concat(await records().catch(()=>[])):[];
  const held=new Set(pending.filter(c=>c.viewer===viewer).map(c=>c.id));
  const canApply=file=>generation===last&&profile.value===viewer&&downloads.contains(file)&&!held.has(file.id)&&playingId()!==file.id;
  if(viewer&&copies.length){
   const saved=await readRefresh(viewer,copies,canApply).catch(()=>null);
   if(saved?.changes.size&&downloads.loaded)onChanges(saved.changes);
   if(saved?.when&&profile.value===viewer)checked(viewer,saved.when);
  }
  return {held,canApply};
 }
 async function sync(){
  working=true;
  const viewer=profile.value,requested=manual;
  const generation=last;
  manual=false;
  let retry=false,poll=15000;
  try{
   const backup=staged();
   let pending,acknowledge=changes=>records(changes,true);
   try{
    await persist(backup);
    pending=await records();
   }catch{
    // Storage pressure can block a write even with enough space to keep
    // the last pause in localStorage. Deliver that copy directly.
    pending=backup;
    acknowledge=clearStaged;
   }
   const copies=viewer&&downloads.loaded?downloads.copies():[];
   if(downloads.loaded)refresh.parentElement.hidden=!pending.length&&!copies.length;
   if(!pending.length&&!copies.length){
    if(requested)message('No downloads to sync');
    return;
   }
   retry=!!pending.length;
   const {held,canApply}=await restore(viewer,copies,pending,generation);
   if(navigator.onLine===false&&!requested){
    if(retry)message('Waiting for home Wi-Fi');
    return;
   }
   if(requested||pending.length)message('Syncing progress…');
   let pushed;
   if(pending.length){
    pushed=await deliverHistory(pending,acknowledge);
    retry=pushed.retry;
    if(!retry)held.clear();
    received(pushed);
    if(!retry&&!copies.length&&downloads.loaded)refresh.parentElement.hidden=true;
   }
   if(!copies.length||profile.value!==viewer)return;
   // If a write couldn't be acknowledged, leave that copy untouched. Also
   // protect checkpoints made during this request, even on a skewed clock.
   const {changes,playing}=await refreshCopies(viewer,copies,canApply);
   if(profile.value!==viewer)return;
   if(changes.size)onChanges(changes);
   if(playing)poll=4000;
   if(!retry&&!pushed?.removed&&generation===last){
    if(playing)message('Waiting for player to close');
    else checked(viewer,Date.now());
   }
  }catch(error){
   poll=30000;
   if(error.status===401)message('Unlock the library to sync');
   else if(error.name==='QuotaExceededError')message('Free space to sync');
   else if(retry||requested)message('Waiting for home Wi-Fi');
   else checked(profile.value);
  }finally{
   working=false;
   if(again){again=false;schedule();}
   else if(retry){schedule(30000);background();}
   else if(profile.value&&navigator.onLine!==false&&downloads.copies().length)schedule(document.hidden?60000:poll);
  }
 }
 function record(viewer,entry){
  if(!viewer){message('Choose a profile at home to sync');return;}
  last=Math.max(last+1,Date.now()+skew);
  if(downloads.localOnly?.(entry.id))return last;
  const change={...entry,viewer,at:last};
  let buffered=false;
  try{localStorage.setItem(stagingKey+key(change),JSON.stringify(change));buffered=true;}catch{}
  persist([change]).then(()=>{
   if(navigator.onLine===false||document.hidden)background();
   schedule(120);
  }).catch(()=>{
   if(buffered)schedule(120);
   else message('Couldn’t save progress');
  });
  return last;
 }
 function received({updated,retry,removed,conflict}){
  message(retry?'Waiting for the PC':removed?'Profile removed':conflict?'Kept newer progress':'Progress synced');
  if(updated.has(profile.value))onSynced();
 }
 function wake(){void configure();schedule();}
 refresh.onclick=()=>{manual=true;wake();};
 window.addEventListener('online',wake);
 window.addEventListener('pageshow',wake);
 navigator.connection?.addEventListener('change',wake);
 document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)wake();
  else if(profile.value&&downloads.copies().length)background(refreshTag);
 });
 navigator.serviceWorker?.addEventListener('message',({data})=>{
  if(data?.type===historyTag){
   if(data.updated.size||data.removed)received(data);
   wake();
  }
 });
 wake();
 return {select,record,wake,restore};
}
