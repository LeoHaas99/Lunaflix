import {glyph} from './avatar-presets.js';
import {installedMobile,savedTitles,deleteDownload,savedPosition,loadPoster,removePoster} from './phone-storage.js';

const $=id=>document.getElementById(id);
const bytes=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.max(1,Math.round(n/1e6))+' MB';
const order=(a,b)=>a.title.localeCompare(b.title)||(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0);
const downloadQuality=value=>['480','720','1080'].includes(value)?value:value==='original'?'1080':'720';
const node=(tag,text,cls)=>{
 const el=document.createElement(tag);
 if(text)el.textContent=text;
 if(cls)el.className=cls;
 return el;
};

export function phoneDownloads({openGroup,label,settings,canConvert,notify}){
 if(!installedMobile(window))return null;
 const dialog=$('downloads'),titleButton=$('download-title'),queue=$('download-queue');
 const saved=new Map(),jobs=new Map(),actions=new WeakMap();
 let active,worker,fault='',available=false;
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
   worker.postMessage({cancel:true});
   job.status='Cancelling…';
  }else jobs.delete(job.file.id);
  update();
 }
 function pump(){
  if(active)return;
  const job=[...jobs.values()].find(entry=>!entry.error);
  if(!job){
   worker?.terminate();worker=null;
   return;
  }
  active=job;
  job.status='Preparing on PC';
  const finish=({saved:file,error})=>{
   active=null;
   if(file)saved.set(file.id,file);
   if(error){
    job.error=error;
    notify('Download stopped. Open Downloads to retry.');
   }else{
    jobs.delete(job.file.id);
    if(file&&!jobs.size)notify('Ready to watch offline');
   }
   update();
   // Pause the batch on network or storage errors instead of repeatedly
   // starting new transcodes for every episode.
   if(!error)pump();
  };
  try{
   worker??=new Worker('/phone-writer.js',{type:'module'});
   worker.onmessage=({data})=>{
    if(data.status){
     job.status=data.status+(data.percent==null?'':' · '+data.percent+'%');
     const status=$('current-download');
     if(status)status.textContent=job.status;
     refreshButtons();
    }else finish(data);
   };
   worker.onerror=()=>{
    worker.terminate();worker=null;
    finish({error:'Could not start the download. Reopen the app at home.'});
   };
   worker.postMessage({file:job.file,conversion:canConvert(),quality:job.quality});
  }catch{finish({error:'Downloads are unavailable. Reopen the app at home.'});}
 }
 function enqueue(files){
  const missing=files.filter(file=>!saved.has(file.id)&&!jobs.has(file.id));
  if(!missing.length||!available)return show();
  if(missing.length>1&&!confirm('Download '+missing.length+' episodes of '+files[0].title+'? Keep Lunaflix open on home Wi-Fi while they save.'))return;
  navigator.storage.persist?.().catch(()=>{});
  const quality=downloadQuality(settings.quality);
  for(const file of missing)jobs.set(file.id,{file,quality,status:'Queued'});
  pump();
  update();
  notify('Saving to Downloads. Keep Lunaflix open on home Wi-Fi.');
 }
 function describe(button){
  const files=actions.get(button);
  if(!files)return;
  const compact=button!==titleButton,showAll=!compact&&files[0].kind==='series';
  const ready=files.filter(f=>saved.has(f.id)).length;
  const pending=files.map(f=>jobs.get(f.id)).filter(Boolean);
  const done=ready===files.length,waiting=ready+pending.length===files.length;
  const text=done?'Downloaded · View':waiting?(pending.some(j=>j.error)?'Retry in Downloads':
   showAll?'Downloading · '+ready+' of '+files.length:pending[0].status):
   showAll?'Download '+(ready||pending.length?'remaining episodes':'full show'):'Download movie';
  const supported=canConvert()||files.every(f=>f.playable&&!f.prepareFirst);
  const description=!supported?'Download unavailable for this format':!available?
   (fault?'Offline storage unavailable':'Setting up downloads…'):text;
  button.hidden=false;
  button.disabled=!available||!supported;
  button.replaceChildren(glyph(done?'check':waiting?'jobs':'import'));
  button.classList.toggle('saved',done);
  if(compact)button.setAttribute('aria-label',description+' · '+label(files[0]));
  else button.append(description+(supported&&available&&!waiting&&canConvert()?' · '+downloadQuality(settings.quality)+'p':''));
  button.onclick=()=>enqueue(files);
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
  refreshButtons();
  if(dialog.open)render();
 }
 async function remove(files){
  const title=files.length>1?files.length+' episodes of '+files[0].title:files[0].kind==='series'?label(files[0]):files[0].title;
  if(!confirm('Delete '+title+' from this phone? Your PC library will stay unchanged.'))return;
  fault='';
  try{
   for(const file of files){
    await deleteDownload(file.id);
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
 function render(){
  const all=[...saved.values()].sort(order);
  const total=all.reduce((sum,file)=>sum+(file.size||0),0);
  $('downloads-size').textContent=total?bytes(total)+' on this phone':'Watch movies and episodes without Wi-Fi.';
  $('download-status').textContent=fault||(jobs.size?'Keep Lunaflix open on home Wi-Fi while saving.':all.length?'':'Choose Download on a movie or show to save it here.');
  queue.replaceChildren();
  if(jobs.size>1){
   const heading=node('div',null,'heading');
   heading.append(node('h3',jobs.size+' in queue'),control('Cancel all',()=>{
    if(!confirm('Cancel all unfinished downloads?'))return;
    jobs.clear();
    if(active)cancel(active);else update();
   },'secondary'));
   queue.append(heading);
  }
  for(const job of jobs.values()){
   const row=node('div',null,'download-row'),info=node('div');
   const status=node('small',job.error||job.status);
   if(active===job)status.id='current-download';
   info.append(node('strong',job.file.title+(job.file.kind==='series'?' · '+label(job.file):'')),status);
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
    copy.append(node('strong',series?label(file):file.edition||file.year||'Movie'),
     node('small',file.incomplete?'Remove and try again':(position?'Resume · ':'Play · ')+bytes(file.size)));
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
   for(const file of await savedTitles())saved.set(file.id,file);
   if(!navigator.serviceWorker||!navigator.locks)throw Error();
   // On the first launch after an upgrade, ready can resolve to the previous
   // worker before the new shell finishes installing.
   const deadline=Date.now()+15000;
   while(!navigator.serviceWorker.controller||!await caches.match('/phone-writer.js')){
    if(Date.now()>=deadline)throw Error();
    await new Promise(resolve=>setTimeout(resolve,250));
   }
   available=true;
  }catch{fault='Offline storage is unavailable. Check free space and reopen the installed app on home Wi-Fi.';}
  update();
 }
 void init();
 return {show,refresh:update,title:files=>bind(titleButton,files),episode(row,file){
  const button=node('button',null,'download-episode');
  row.querySelector('.mark-episode').after(button);
  bind(button,[file]);
 }};
}
