import {glyph} from './avatar-presets.js';
import {runDownload} from './phone-transfer.js';
import {fetchSubtitles,saveSubtitles,subtitleInfo} from './phone-subtitles.js';
import {installedMobile,savedTitles,downloadFolder,readDownload,deleteDownload,savedPosition,loadPoster,removePoster,pendingDownloads,saveQueue} from './phone-storage.js';

const $=id=>document.getElementById(id);
const bytes=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.max(1,Math.round(n/1e6))+' MB';
const order=(a,b)=>a.title.localeCompare(b.title)||(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0);
const downloadQuality=value=>['480','720','1080'].includes(value)?value:value==='original'?'1080':'720';
const seasonKey=file=>String(file.season??'');
const direct=file=>file.playable&&!file.prepareFirst;
const sourceBytes=files=>files.reduce((sum,file)=>sum+file.sourceBytes,0);
const node=(tag,text,cls)=>{
 const el=document.createElement(tag);
 if(text)el.textContent=text;
 if(cls)el.className=cls;
 return el;
};

export function downloadSelection(files,scope,season,episode,saved,jobs){
 const selected=files.filter(file=>scope==='show'||(scope==='season'?seasonKey(file)===season:file.id===episode));
 return {selected,missing:selected.filter(file=>!saved.has(file.id)&&!jobs.has(file.id))};
}

// Probe one representative episode, even for a show with hundreds of files.
// Scale the result by the combined input size of just the missing episodes.
export async function estimateDownload(files,probe){
 const sample=[...files].sort((a,b)=>a.sourceBytes-b.sourceBytes)[Math.floor(files.length/2)];
 const {estimates,ready}=await probe(sample.id);
 if(files.length===1)return {sizes:estimates,ready};
 const total=sourceBytes(files);
 const factor=sample.sourceBytes>0&&total?total/sample.sourceBytes:files.length;
 const sizes=Object.fromEntries(Object.entries(estimates).map(([quality,size])=>[quality,Math.round(size*factor)]));
 return {sizes};
}

function downloadPicker({saved,jobs,label,settings,canConvert,enqueue,show}){
 const sheet=$('download-options'),season=$('download-season'),episode=$('download-episode');
 const quality=$('download-quality'),confirm=$('download-confirm'),view=$('view-downloads');
 const choices=sheet.querySelectorAll('[data-scope]'),radios=quality.querySelectorAll('input');
 let files,scope,request;
 $('close-options').onclick=()=>sheet.close();
 sheet.onclose=()=>request?.abort();
 view.onclick=show;
 async function estimate(missing){
  const controller=request=new AbortController();
  const display=({sizes,ready}={})=>{
   for(const input of radios){
    const size=sizes?.[input.value];
    const prefix=input.value===ready?'':'≈ ';
    input.parentElement.querySelector('span').textContent=!sizes?'…':size?prefix+bytes(size):'—';
   }
   if(ready)$('download-note').textContent=ready+'p is ready on the PC. Other sizes are estimates.';
  };
  display();
  const result=await estimateDownload(missing,async id=>{
   const response=await fetch('/api/download-sizes/'+id,{signal:controller.signal,headers:{'X-Lunaflix-Profile':$('profile').value}});
   if(!response.ok)throw Error();
   return response.json();
  }).catch(()=>({sizes:{}}));
  if(!controller.signal.aborted)display(result);
 }
 function refresh(){
  if(!sheet.open)return;
  request?.abort();
  const series=files[0].kind==='series';
  season.hidden=scope==='show';
  episode.hidden=scope!=='episode';
  for(const button of choices)button.setAttribute('aria-pressed',button.dataset.scope===scope);
  const {selected,missing}=downloadSelection(files,scope,season.value,episode.value,saved,jobs);
  const count=missing.length,convert=canConvert(),supported=convert||missing.every(direct);
  const skipped=selected.length-count;
  $('download-summary').textContent=series?
   (count?count+(count===1?' episode':' episodes')+' to download':'')+
   (skipped?(count?' · ':'')+skipped+' saved or queued':''):files[0].edition||'';
  confirm.hidden=!count;
  confirm.disabled=!supported;
  view.hidden=!skipped;
  quality.hidden=!convert||!count;
  if(!quality.hidden)void estimate(missing);
  $('download-note').textContent=!count?'':!supported?'Download unavailable for this format.':
   convert?'Sizes are estimates. Smaller videos keep their resolution.':
   'Original file'+(count>1?'s':'')+(sourceBytes(missing)?' · '+bytes(sourceBytes(missing)):'');
  confirm.onclick=()=>{
   sheet.close();
   enqueue(missing,quality.querySelector(':checked').value);
  };
 }
 function listEpisodes(id){
  const entries=files.filter(file=>seasonKey(file)===season.value);
  episode.replaceChildren(...entries.map(file=>new Option(label(file),file.id)));
  episode.value=id??entries.find(f=>!saved.has(f.id)&&!jobs.has(f.id))?.id??entries[0]?.id;
 }
 for(const button of choices)button.onclick=()=>{scope=button.dataset.scope;refresh();};
 season.onchange=()=>{listEpisodes();refresh();};
 episode.onchange=refresh;
 return {refresh,open(all,target){
  files=all;
  const series=files[0].kind==='series';
  $('download-name').textContent=files[0].title;
  $('download-series').hidden=!series;
  scope=series?(target?'episode':'season'):'show';
  if(series){
   season.replaceChildren(...Array.from($('season').options,option=>option.cloneNode(true)));
   season.value=target?seasonKey(target):$('season').value;
   listEpisodes(target?.id);
  }
  for(const input of radios)input.checked=input.value===downloadQuality(settings.quality);
  sheet.showModal();
  refresh();
  sheet.scrollTop=0;
 }};
}

export function phoneDownloads({openGroup,label,settings,canConvert,notify,onSubtitles}){
 if(!installedMobile(window))return null;
 const dialog=$('downloads'),titleButton=$('download-title'),queue=$('download-queue');
 const saved=new Map(),jobs=new Map(),actions=new WeakMap();
 const picker=downloadPicker({saved,jobs,label,settings,canConvert,enqueue,show});
 let pending=pendingDownloads(),catalogue;
 const sync=$('sync-subtitles'),syncStatus=$('sync-status');
 sync.onclick=()=>syncSubtitles(true);
 async function syncSubtitles(manual=false){
  if(!catalogue||sync.disabled)return;
  const files=[...saved.values()].filter(file=>!file.incomplete&&catalogue.has(file.id)&&
   (manual||!file.subtitles||file.subtitles.incomplete));
  if(!files.length)return;
  sync.disabled=true;
  let failed=0;
  for(const [i,file] of files.entries()){
   if(saved.get(file.id)!==file)continue;
   syncStatus.textContent='Syncing subtitles'+(files.length>1?' · '+(i+1)+' of '+files.length:'…');
   try{
    const response=await fetchSubtitles(file.id,file.subtitles?.etag);
    if(response.status===304)continue;
    if(!response.ok)throw Error('Subtitles unavailable.');
    const blob=await response.blob();
    // Only lock the final write. A user can delete a title while its PC
    // is extracting tracks. A late response must not recreate the entry.
    await navigator.locks.request('lunaflix-'+file.id,async()=>{
     if(saved.get(file.id)!==file)return;
     await readDownload(await downloadFolder(),file.id);
     file.subtitles=await saveSubtitles(file.id,response,blob);
     if(file.subtitles.incomplete)failed++;
     if(file.subtitles.count)onSubtitles(file.id);
    });
    if(dialog.open)render();
   }catch{
    failed++;
    if(!navigator.onLine)break;
   }
  }
  sync.disabled=false;
  syncStatus.textContent=failed?'Some subtitles couldn’t be saved. Retry on home Wi-Fi.':
   manual?'Subtitles up to date.':'';
 }
 const awake=$('download-awake'),keepAwake=awake.querySelector('input');
 let screenLock;
 function syncAwake(){
  awake.hidden=!navigator.wakeLock||!active||!!active.background;
  if(!awake.hidden&&keepAwake.checked)return;
  keepAwake.checked=false;
  screenLock?.release().catch(()=>{});
  screenLock=null;
 }
 keepAwake.onchange=async()=>{
  if(!keepAwake.checked)return syncAwake();
  keepAwake.disabled=true;
  try{
   const lock=screenLock=await navigator.wakeLock.request('screen');
   lock.onrelease=()=>{
    if(screenLock===lock){screenLock=null;keepAwake.checked=false;}
   };
   syncAwake();
  }catch{
   keepAwake.checked=false;
   $('download-status').textContent='This phone couldn’t keep the screen awake. Downloads will resume when you return.';
  }finally{keepAwake.disabled=false;}
 };
 let active,fault='',available=false;
 const posters=new Map();
 $('download-reconnect').onclick=()=>location.reload();
 dialog.onclose=()=>{
  for(const url of posters.values())URL.revokeObjectURL(url);
  posters.clear();
 };
 $('open-downloads').hidden=false;
 $('offline-library').hidden=false;
 $('close-downloads').onclick=()=>dialog.close();
 $('open-downloads').onclick=$('offline-library').onclick=show;

 function show(){
  $('download-options').close();
  if($('detail').open)$('detail').close();
  $('offline-head').hidden=!$('library').hidden||!!$('login');
  dialog.classList.toggle('offline',!$('offline-head').hidden);
  render();
  if(!dialog.open)dialog.showModal();
 }
 function control(text,action,cls){
  const button=node('button',text,cls);
  button.onclick=action;
  return button;
 }
 function cancel(job){
  if(job===active){
   job.cancelled=true;
   job.controller.abort();
   job.status='Cancelling…';
  }else jobs.delete(job.file.id);
  saveQueue(jobs.values());
  update();
 }
 function pump(){
  if(active)return;
  const job=[...jobs.values()].find(entry=>!entry.error);
  if(!job)return;
  active=job;
  job.status=canConvert()?'Preparing':'Downloading';
  job.percent=job.size=job.minutes=null;
  job.background=false;
  update();
  const finish=async({saved:file,error})=>{
   if(file){
    file.subtitles=await subtitleInfo(file.id).catch(()=>null);
    saved.set(file.id,file);
    if(!file.subtitles||file.subtitles.incomplete)syncStatus.textContent='Some subtitles couldn’t be saved. Retry on home Wi-Fi.';
   }
   active=null;
   if(error){
    job.error=error;
    notify('Download stopped. Open Downloads to retry.');
   }else{
    jobs.delete(job.file.id);
    saveQueue(jobs.values());
    if(file&&!jobs.size)notify('Ready to watch offline');
   }
   // Pause the batch on network or storage errors instead of repeatedly
   // starting new transcodes for every episode.
   if(!error)pump();
   if(!active)update();
  };
  try{
   job.controller=new AbortController();
   runDownload(job,canConvert(),job.controller.signal,data=>{
    if(job.cancelled)return;
    job.percent=data.percent;
    job.status=data.status+(data.percent==null?'':' · '+data.percent+'%');
    job.size=data.size;
    job.minutes=data.minutes;
    if(data.background&&!job.background&&!dialog.open)notify('Downloading in the background. You can lock your phone.');
    job.background=data.background;
    syncAwake();
    const status=$('current-download');
    if(status)progress(status,job);
    if(dialog.open)$('download-status').textContent=queueMessage();
    describe(titleButton);
   }).then(saved=>finish({saved}),error=>finish({error:error.message}));
  }catch{finish({error:'Downloads are unavailable. Reopen the app at home.'});}
 }
 function queueMessage(){
  if(active?.background)return 'You can lock your phone. Stay on home Wi-Fi.'+
   (jobs.size>1?' Reopen Lunaflix to start the next item.':'');
  if(active?.status==='Reconnecting…')return 'Waiting for home Wi-Fi. Saved progress will be kept.';
  return 'Keep Lunaflix open on home Wi-Fi. Interrupted downloads resume here.';
 }
 function enqueue(files,quality){
  if(!files.length||!available)return show();
  navigator.storage.persist?.().catch(()=>{});
  for(const file of files)jobs.set(file.id,{file,quality,viewer:$('profile').value,status:'Queued'});
  const persisted=saveQueue(jobs.values());
  if(active)update();else pump();
  notify(persisted?'Added to Downloads.':'Keep Lunaflix open. This phone couldn’t save the queue.');
 }
 function describe(button){
  const files=actions.get(button);
  if(!files)return;
  const compact=button!==titleButton;
  const ready=files.filter(f=>saved.has(f.id)).length;
  const pending=files.map(f=>jobs.get(f.id)).filter(Boolean);
  const done=ready===files.length,waiting=ready+pending.length===files.length;
  const current=pending.includes(active)?active:pending[0];
  const text=done?'Downloaded · View':current?.error?'Retry in Downloads':current?.status||'Download';
  const supported=waiting||canConvert()||files.some(direct);
  const description=!supported?'Download unavailable for this format':!available?
   (fault?'Offline storage unavailable':'Setting up downloads…'):text;
  button.hidden=false;
  button.disabled=!available||!supported;
  button.replaceChildren(glyph(done?'check':current?'jobs':'import'));
  button.classList.toggle('saved',done);
  if(compact)button.setAttribute('aria-label',description+' · '+label(files[0]));
  else button.append(description);
  button.onclick=waiting?show:()=>picker.open(actions.get(titleButton),compact?files[0]:null);
 }
 function bind(button,files){
  actions.set(button,files);
  describe(button);
 }
 function refreshButtons(){
  describe(titleButton);
  for(const button of document.querySelectorAll('.download-episode'))describe(button);
 }
 function update(){
  syncAwake();
  refreshButtons();
  picker.refresh();
  if(dialog.open)render();
 }
 async function remove(files){
  const title=files.length>1?files.length+' episodes of '+files[0].title:files[0].kind==='series'?label(files[0]):files[0].title;
  if(!confirm('Delete '+title+' from this phone? Your PC library will stay unchanged.'))return;
  fault='';
  try{
   for(const file of files){
    await deleteDownload(file.id);
    if(pending.some(entry=>entry.id===file.id)){
     pending=pending.filter(entry=>entry.id!==file.id);
     saveQueue(pending);
    }
    saved.delete(file.id);
    if(file.groupId&&![...saved.values()].some(f=>f.groupId===file.groupId)){
     await removePoster(file.groupId).catch(()=>{});
     if(posters.has(file.groupId))URL.revokeObjectURL(posters.get(file.groupId));
     posters.delete(file.groupId);
    }
   }
  }catch{fault='Could not remove the download. Close playback and try again.';}
  update();
 }
 async function poster(heading,id){
  if(!posters.has(id)){
   const blob=await loadPoster(id);
   if(!blob||!heading.isConnected||!dialog.open)return;
   posters.set(id,URL.createObjectURL(blob));
  }
  const img=new Image();
  img.src=posters.get(id);img.alt='';img.onerror=()=>img.remove();
  heading.prepend(img);
 }
 function progress(status,job){
  status.textContent=job.status+(job.size?' of '+bytes(job.size):job.minutes?' · About '+job.minutes+' min left':'');
  const bar=status.nextElementSibling;
  bar.hidden=job.percent==null;
  if(!bar.hidden)bar.value=job.percent;
 }
 function render(){
  const all=[...saved.values()].sort(order);
  const total=all.reduce((sum,file)=>sum+(file.size||0)+(file.subtitles?.size||0),0);
  sync.hidden=!all.some(file=>!file.incomplete&&catalogue?.has(file.id));
  if(!all.length)syncStatus.textContent='';
  $('downloads-size').textContent=total?bytes(total)+' on this phone':'Watch movies and episodes without Wi-Fi.';
  $('download-status').textContent=fault||(pending.length?'Reconnect at home to continue pending downloads.':
   jobs.size?queueMessage():all.length?'':'Choose Download on a movie or show to save it here.');
  queue.replaceChildren();
  if(jobs.size>1){
   const heading=node('div',null,'heading');
   heading.append(node('h3',jobs.size+' in queue'),control('Cancel all',()=>{
    if(!confirm('Cancel all unfinished downloads?'))return;
    jobs.clear();
    if(active)cancel(active);else{saveQueue([]);update();}
   },'secondary'));
   queue.append(heading);
  }
  for(const job of jobs.values()){
   const row=node('div',null,'download-row'),info=node('div');
   const status=node('small',job.error||job.status);
   info.append(node('strong',job.file.title+(job.file.kind==='series'?' · '+label(job.file):'')),status);
   if(active===job){
    status.id='current-download';
    const bar=node('progress');
    bar.max=100;
    bar.setAttribute('aria-labelledby',status.id);
    info.append(bar);
    progress(status,job);
   }
   row.append(info);
   if(job.error)row.append(control('Retry',()=>{job.error='';pump();update();}));
   row.append(control('Cancel',()=>{cancel(job);if(job.error)pump();},'secondary'));
   queue.append(row);
  }
  const list=$('download-list');
  list.replaceChildren();
  const groups=new Map();
  for(const file of all){
   const id=file.groupId||file.id;
   if(!groups.has(id))groups.set(id,[]);
   groups.get(id).push(file);
  }
  for(const files of groups.values()){
   const first=files[0],series=first.kind==='series';
   const group=node('section'),heading=node('div',null,'heading');
   heading.append(node('h3',first.title));
   if(first.groupId)void poster(heading,first.groupId).catch(()=>{});
   if(series&&files.length>1)heading.append(control('Delete show',()=>remove(files),'secondary'));
   group.append(heading);
   for(const file of files){
    const row=node('div',null,'download-row');
    const play=control('',()=>openGroup(files,file),'download-play');
    play.disabled=!!file.incomplete;
    const copy=node('span');
    const position=savedPosition(file.id);
    const count=file.subtitles?.count;
    const captions=count?' · '+count+(count===1?' subtitle':' subtitles'):count===0?' · No subtitles':'';
    copy.append(node('strong',series?label(file):file.edition||file.year||'Movie'),
     node('small',file.incomplete?(pending.some(job=>job.id===file.id)?'Paused · Reconnect at home':'Remove and try again'):
      (position?'Resume · ':'Play · ')+bytes(file.size)+captions));
    play.append(glyph('play'),copy);
    const del=control('Delete',()=>remove([file]),'secondary');
    del.setAttribute('aria-label','Delete '+label(file));
    row.append(play,del);
    group.append(row);
   }
   list.append(group);
  }
 }
 async function init(){
  try{
   for(const file of await savedTitles()){
    if(!file.incomplete)file.subtitles=await subtitleInfo(file.id).catch(()=>null);
    saved.set(file.id,file);
   }
   // The browser may have completed an item after the window closed. Clear
   // it from the queue even on an offline launch, before it can be deleted.
   const unfinished=pending.filter(({id})=>!saved.has(id)||saved.get(id).incomplete);
   if(unfinished.length!==pending.length){
    pending=unfinished;
    saveQueue(pending);
   }
   if(!navigator.serviceWorker||!navigator.locks)throw Error();
   // On the first launch after an upgrade, ready can resolve to the previous
   // worker before the new shell finishes installing.
   const deadline=Date.now()+15000;
   while(!navigator.serviceWorker.controller||!await caches.match('/phone-subtitles.js')){
    if(Date.now()>=deadline)throw Error();
    await new Promise(resolve=>setTimeout(resolve,250));
   }
   available=true;
  }catch{fault='Offline storage is unavailable. Check free space and reopen the installed app on home Wi-Fi.';}
  update();
 }
 const initialized=init();
 async function restore(items){
  await initialized;
  if(!available)return;
  catalogue=new Map(items.map(file=>[file.id,file]));
  void syncSubtitles();
  for(const {id,quality,viewer} of pending.splice(0)){
   const file=catalogue.get(id);
   if(!file||(saved.has(id)&&!saved.get(id).incomplete))continue;
   saved.delete(id);
   jobs.set(id,{file,quality,viewer,status:'Queued'});
  }
  saveQueue(jobs.values());
  if(jobs.size)pump();else update();
 }
 return {show,restore,refresh:update,title:files=>bind(titleButton,files),episode(row,file){
  const button=node('button',null,'download-episode');
  row.querySelector('.mark-episode').after(button);
  bind(button,[file]);
 }};
}
