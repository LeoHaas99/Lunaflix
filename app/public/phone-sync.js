// Only IDs, playback times and explicit watched choices go in the queue.
// Both the installed window and the background worker can deliver it.
export const historyTag='lunaflix-offline-history';
const stagingKey=historyTag+'.';
// Keep a completion if the viewer starts a replay before reconnecting.
const key=change=>change.viewer+'.'+change.id+(change.watched!==undefined?'.mark':change.ended?'.end':'.play');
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
 return deliverHistory(pending,changes=>records(changes,true));
}

export function phoneSync({profile,onViewer,onSynced}){
 const picker=document.getElementById('saved-viewer'),status=document.getElementById('history-sync');
 let people=[],skew=0,last=0,timer,working=false,again=false;
 function message(text){status.textContent=text;}
 function display(){
  picker.replaceChildren(...people.map(person=>new Option(person.name,person.id)));
  picker.value=profile.value;
  picker.disabled=people.length<2;
  picker.hidden=!picker.value;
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
  onViewer(person.id);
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
 }
 function background(){
  // Some mobile browsers can wake a closed app. Others retry on next open.
  navigator.serviceWorker?.ready.then(reg=>reg.sync?.register(historyTag)).catch(()=>{});
 }
 function schedule(delay=0){
  clearTimeout(timer);
  timer=setTimeout(sync,delay);
 }
 async function sync(){
  if(working){again=true;return;}
  working=true;
  let retry=false;
  try{
   const backup=staged();
   let pending,acknowledge=changes=>records(changes,true);
   try{
    await persist(backup);
    pending=await records();
   }catch(error){
    // Storage pressure can block a write even with enough space to keep
    // the last pause in localStorage. Deliver that copy directly.
    if(!backup.length)throw error;
    pending=backup;
    acknowledge=clearStaged;
   }
   if(!pending.length)return;
   if(navigator.onLine===false){retry=true;message('Waiting for home Wi-Fi');return;}
   message('Syncing progress…');
   const result=await deliverHistory(pending,acknowledge);
   retry=result.retry;
   received(result);
  }catch(error){
   retry=true;
   message(error.status===401?'Unlock the library to sync':'Waiting for home Wi-Fi');
  }finally{
   working=false;
   if(again){again=false;schedule();}
   else if(retry){schedule(30000);background();}
  }
 }
 function record(viewer,entry){
  if(!viewer){message('Choose a profile at home to sync');return;}
  last=Math.max(last+1,Date.now()+skew);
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
 }
 function received({updated,retry,removed,conflict}){
  message(retry?'Waiting for the PC':removed?'Profile removed':conflict?'Kept newer progress':'Progress synced');
  if(updated.has(profile.value))onSynced();
 }
 const wake=()=>schedule();
 window.addEventListener('online',wake);
 window.addEventListener('pageshow',wake);
 navigator.connection?.addEventListener('change',wake);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)wake();});
 navigator.serviceWorker?.addEventListener('message',({data})=>{
  if(data?.type===historyTag)received(data);
 });
 wake();
 return {select,record,wake};
}
