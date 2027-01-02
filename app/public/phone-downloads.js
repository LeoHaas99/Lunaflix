import {glyph} from './avatar-presets.js';
import {runDownload,supportedAudio} from './phone-transfer.js';
import {fetchSubtitles,saveSubtitles,subtitleInfo} from './phone-subtitles.js';
import {installedMobile,estimatedSpace,preferDirectSave,savedTitles,downloadFolder,readDownload,deleteDownload,savedExtras,fetchExtras,saveExtras,removeArtwork,pendingDownloads,saveQueue,loadInitialHistory} from './phone-storage.js';
import {offlineLibrary,offlineGroups,bytes,savedFileInfo} from './phone-offline.js';
import {languageName} from './phone-settings.js';
import {exportableQuality,hdrQuality,mediaTypes,qualityName,rtxQuality,rtxTarget,validDownloadQuality} from './phone-formats.js';

const $=id=>document.getElementById(id);
const native=globalThis.lunaApp;
const spaceLabel=free=>free==null?'Check your device settings for free space.':
 (native?'Device storage':'Browser estimate')+' · '+(free>0?bytes(free):'0 MB')+' available.';
// A streaming preference for Original must never opt someone into a multi-GB download.
export function downloadQuality(preferred,streaming){
 if(validDownloadQuality(preferred))return preferred;
 if(rtxQuality(streaming))return '1080';
 if(hdrQuality(streaming))return 'hdr10-1080';
 return ['480','720','1080'].includes(streaming)?streaming:streaming==='original'?'1080':'720';
}
const seasonKey=file=>String(file.season??'');
const direct=file=>Object.hasOwn(mediaTypes,file.container);
const sourceBytes=files=>files.reduce((sum,file)=>sum+file.sourceBytes,0);
const node=(tag,text,cls)=>{
 const el=document.createElement(tag);
 if(text)el.textContent=text;
 if(cls)el.className=cls;
 return el;
};

export function downloadSelection(files,scope,season,episode,saved,jobs,picked){
 const selected=files.filter(file=>scope==='show'||(scope==='choose'?picked.has(file.id):
  scope==='season'?seasonKey(file)===season:file.id===episode));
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
 const list=$('download-choices'),picked=new Set(),space=$('download-space');
 const audio=$('download-audio');
 const directSave=$('download-direct'),directCheck=directSave.querySelector('input');
 const hdrOptions=[...radios].filter(input=>hdrQuality(input.value));
 const supportedCodecs=supportedAudio();
 let files,scope,request,sizes,free,chosenAudio,wanted,formats,ready,missing,manualDirect;
 const available=choice=>rtxQuality(choice)?rtxTarget(choice,formats):formats?.hdr;
 $('close-options').onclick=()=>sheet.close();
 sheet.onclose=()=>request?.abort();
 view.onclick=show;
 function sizeNote(){
  const {hdr,dolby}=formats||{};
  const choice=quality.querySelector(':checked')?.value;
  const size=choice==='original'?sourceBytes(missing):sizes?.[choice];
  const original=choice==='original';
  $('download-sound').hidden=original||audio.options.length<2||!missing.length;
  let note=ready?qualityName(ready)+' is ready on the PC. Other converted sizes are estimates.':'Smaller videos keep their resolution.';
  if(original){
   note='Exact copy with all audio and subtitle tracks.';
   if(hdr==='dv5')note+=' Dolby Vision Profile 5 requires a compatible player. Choose HDR10 for other HDR displays.';
   else note+=native?' Playback depends on device support.':' Playback depends on your browser. Use Save to Files for a native player.';
  }else if(hdrQuality(choice)&&!available(choice))note='Checking the video format…';
  else if(hdrQuality(choice)){
   const hd=choice==='hdr10-1080';
   const target=rtxQuality(choice)&&rtxTarget(choice,formats);
   note=target?'RTX Super Resolution enhances the SDR picture and RTX HDR creates '+target.width+' × '+target.height+' HDR10. Files can be large.':
    hdr==='dv5'?'The PC converts Dolby Vision Profile 5 to HDR10 '+(hd?'up to 1080p':'at full resolution')+'. This can take time.':
    hd?'Keeps HDR10 and scales larger videos down to 1080p.':
    'Keeps the HDR10 picture at full resolution without re-encoding.';
   if(choice===ready)note='Ready on the PC. '+note;
   if(dolby)note+=' Keeps '+dolby.name+(supportedCodecs.includes(dolby.codec)?
    ' and adds AAC stereo as a fallback.':'. AAC stereo plays first on this device.');
   if(missing.length>1)note+=target?' Each episode needs compatible SDR.':' Each episode needs compatible HDR.';
  }else if(hdr==='dv5')note='For correct Dolby Vision Profile 5 colors on an HDR display, choose HDR10.';
  $('download-note').textContent=missing.length?note:'';
  const automatic=!!(size&&missing.length===1&&(original||choice===ready)&&preferDirectSave(size,free));
  directCheck.disabled=automatic;
  directCheck.checked=automatic||manualDirect;
  const warning=free!=null&&size>free;
  space.classList.toggle('warning',warning);
  const temporary=size&&preferDirectSave(size,free)&&!directSave.hidden&&!directCheck.checked;
  space.textContent=free===null?'Checking storage…':spaceLabel(free)+
   (warning?' This download may need more space.':temporary?' Save directly to avoid a temporary copy.':'');
  confirm.lastChild.textContent='Download'+(size?' · '+bytes(size):'');
 }
 directCheck.onchange=()=>{manualDirect=directCheck.checked;sizeNote();};
 quality.onchange=()=>{
  wanted=quality.querySelector(':checked').value;
  confirm.disabled=false;
  sizeNote();
 };
 async function estimate(){
  const controller=request=new AbortController();
  const display=({sizes:next,ready:prepared}={})=>{
   sizes=next;
   ready=prepared;
   const checking=hdrQuality(wanted)&&!next;
   for(const input of hdrOptions){
    input.parentElement.hidden=!available(input.value)&&!(checking&&input.value===wanted);
    input.disabled=!available(input.value);
   }
   if(hdrQuality(wanted)){
    const selected=available(wanted)||checking?wanted:formats?.hdr?'hdr10-1080':'1080';
    quality.querySelector('[value="'+selected+'"]').checked=true;
    confirm.disabled=!next;
   }
   for(const input of radios){
    const original=input.value==='original';
    const size=original?sourceBytes(missing):sizes?.[input.value];
    const prefix=original||input.value===ready?'':'≈ ';
    input.parentElement.querySelector('span').textContent=size?prefix+bytes(size):
     !sizes&&!original?'…':hdrQuality(input.value)?'Variable':'—';
   }
   sizeNote();
  };
  display();
  const result=await estimateDownload(missing,async id=>{
   const response=await fetch('/api/download-sizes/'+id+(chosenAudio?'?audio='+chosenAudio:''),{signal:controller.signal,headers:{'X-Lunaflix-Profile':$('profile').value}});
   if(!response.ok)throw Error();
   const result=await response.json();
   if(!controller.signal.aborted){
    formats=result;
    const languages=result.audioLanguages||[];
    if(!languages.includes(chosenAudio))chosenAudio=undefined;
    audio.replaceChildren(...languages.map(code=>new Option(languageName(code),code)));
    audio.value=result.audioLanguage||'';
   }
   return result;
  }).catch(()=>({sizes:{}}));
  if(!controller.signal.aborted)display(result);
 }
 function refresh(){
  if(!sheet.open)return;
  request?.abort();
  const series=files[0].kind==='series';
  season.hidden=scope==='show';
  episode.hidden=scope!=='episode';
  list.hidden=scope!=='choose';
  if(!list.hidden)list.replaceChildren(...files.filter(f=>seasonKey(f)===season.value).map(file=>{
   const row=node('label'),input=node('input');
   input.type='checkbox';
   const state=saved.has(file.id)?'Saved':jobs.has(file.id)?'Queued':'';
   input.disabled=!!state;
   input.checked=!!state||picked.has(file.id);
   input.onchange=()=>{
    if(input.checked)picked.add(file.id);else picked.delete(file.id);
    refresh();
   };
   row.append(input,node('span',label(file)),node('small',state));
   return row;
  }));
  for(const button of choices)button.setAttribute('aria-pressed',button.dataset.scope===scope);
  const selection=downloadSelection(files,scope,season.value,episode.value,saved,jobs,picked);
  missing=selection.missing;
  const {selected}=selection;
  const count=missing.length,convert=canConvert(),supported=convert||missing.every(direct);
  const skipped=selected.length-count;
  $('download-summary').textContent=series?
   (count?count+(count===1?' episode':' episodes')+' to download':'')+
   (skipped?(count?' · ':'')+skipped+' saved or queued':''):files[0].edition||'';
  if(scope==='choose'&&!selected.length)$('download-summary').textContent='Select episodes from one or more seasons.';
  confirm.hidden=!count&&scope!=='choose';
  confirm.disabled=!supported||!count;
  view.hidden=!skipped;
  quality.hidden=!convert||!count;
  const containers=[...new Set(missing.map(file=>file.container))];
  $('download-container').textContent=containers.length===1?containers[0]?.toUpperCase():'';
  formats=ready=sizes=undefined;
  audio.replaceChildren();
  if(!quality.hidden)void estimate();
  else sizeNote();
  if(!supported)$('download-note').textContent='Download unavailable for this format.';
  confirm.onclick=()=>{
   const choice=convert?quality.querySelector(':checked').value:'original';
   if(convert)try{localStorage.setItem('lunaflix-download-quality.'+$('profile').value,choice);}catch{}
   sheet.close();
   enqueue(missing,choice,choice==='original'?undefined:chosenAudio,directCheck.checked);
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
 audio.onchange=()=>{chosenAudio=audio.value;refresh();};
 return {refresh,open(all,target){
  files=all;
  directSave.hidden=!!native||!window.ServiceWorkerRegistration||!('backgroundFetch' in ServiceWorkerRegistration.prototype);
  manualDirect=false;
  chosenAudio=undefined;
  audio.replaceChildren();
  $('download-sound').hidden=true;
  picked.clear();
  if(target)picked.add(target.id);
  const series=files[0].kind==='series';
  const cover=$('download-cover');
  cover.hidden=!files[0].poster;
  cover.onerror=()=>{cover.hidden=true;};
  if(!cover.hidden)cover.src=files[0].poster;
  $('download-name').textContent=files[0].title;
  $('download-series').hidden=!series;
  scope=series?(target?'episode':'season'):'show';
  if(series){
   const keys=[...new Set(files.map(seasonKey))];
   season.replaceChildren(...keys.map(key=>new Option(key===''?'Other episodes':key==='0'?'Specials':'Season '+key,key)));
   season.value=target?seasonKey(target):$('detail').open?$('season').value:keys[0];
   listEpisodes(target?.id);
  }
  let preferred;
  try{preferred=localStorage.getItem('lunaflix-download-quality.'+$('profile').value);}catch{}
  wanted=canConvert()?downloadQuality(preferred,settings.quality):'original';
  for(const input of radios)input.checked=input.value===wanted;
  free=null;
  estimatedSpace().then(value=>{if(sheet.open){free=value;sizeNote();}});
  sheet.showModal();
  refresh();
  sheet.scrollTop=0;
 }};
}

export function phoneDownloads({openGroup,label,settings,canConvert,notify,onSubtitles,checkHistory,restoreHistory}){
 if(!installedMobile(window))return null;
 const page=$('downloads'),titleButton=$('download-title'),queue=$('download-queue');
 const saved=new Map(),jobs=new Map(),actions=new WeakMap();
 const scan=$('scan-downloads'),report=$('storage-report');
 async function inspect(){
  scan.disabled=true;
  try{
   const files=await savedTitles();
   let complete=0,incomplete=0;
   for(const file of files){
    if(file.incomplete)incomplete+=file.size||0;
    else complete+=file.size||0;
    if(file.id===active?.file.id)continue;
    if(!file.incomplete){
     if(saved.get(file.id)?.downloadedAt===file.downloadedAt)continue;
     await hydrate(file);
    }
    if(file.id!==active?.file.id)saved.set(file.id,file);
   }
   const usage=native?null:await navigator.storage.estimate?.().catch(()=>null);
   const amount=size=>size?bytes(size):'0 MB';
   report.textContent=[location.host,amount(complete)+' complete',amount(incomplete)+' unfinished',
    Number.isFinite(usage?.usage)?amount(usage.usage)+' used by this site':''].filter(Boolean).join(' · ');
   report.hidden=false;
   update();
  }catch{
   report.textContent='Storage could not be checked. Try again once the transfer finishes.';
   report.hidden=false;
  }finally{scan.disabled=false;}
 }
 scan.onclick=inspect;
 if(native){
  $('import-device').hidden=false;
  $('import-device').onclick=()=>native.pick();
  native.onImport=async file=>{
   const source=catalogue?.get(file.id);
   if(source)await fetchExtras(source,true).then(saveExtras).catch(()=>{});
   await hydrate(file);
   saved.set(file.id,file);
   update();
   notify('Added to Downloads');
  };
 }
 const picker=downloadPicker({saved,jobs,label,settings,canConvert,enqueue,show});
 let pending=pendingDownloads(),catalogue;
 const sync=$('sync-subtitles'),syncStatus=$('sync-status');
 sync.onclick=async()=>{
  if(!catalogue||sync.disabled)return;
  const files=[...saved.values()].filter(file=>!file.incomplete&&catalogue.has(file.id));
  if(!files.length)return;
  sync.disabled=true;
  let failed=0;
  for(const [i,file] of files.entries()){
   if(saved.get(file.id)!==file)continue;
   syncStatus.textContent='Syncing subtitles'+(files.length>1?' · '+(i+1)+' of '+files.length:'…');
   try{
    if(native){
     const result=await native.subtitles(file.id);
     if(saved.get(file.id)===file){
      Object.assign(file,result);
      if(file.subtitles.incomplete)failed++;
      if(!page.hidden)render();
     }
     continue;
    }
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
    if(!page.hidden)render();
   }catch{
    failed++;
    if(!navigator.onLine)break;
   }
  }
  sync.disabled=false;
  syncStatus.textContent=failed?'Some subtitles couldn’t be saved. Retry on home Wi-Fi.':native?
   files.some(f=>f.subtitles?.count)?'Text subtitles up to date.':'No text subtitles found on the PC.':'Subtitles up to date.';
 };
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
 let active,fault='',available=false,loading=true,expanded=false,paused=false;
 const shelf=offlineLibrary(openGroup,remove);
 const pauseKey='lunaflix-download-paused';
 try{paused=pending.length>0&&localStorage.getItem(pauseKey)==='true';}catch{}
 function setPaused(value){
  paused=value;
  try{localStorage.setItem(pauseKey,String(value));}catch{}
 }
 $('download-reconnect').onclick=()=>location.reload();
 $('open-downloads').hidden=false;
 $('offline-library').hidden=false;
 let previousTop=0,downloadsTop=0;
 $('open-downloads').onclick=$('offline-library').onclick=show;

 function connection(){
  $('offline-head').hidden=!$('library').hidden||!!$('login');
  $('download-reconnect').hidden=$('offline-head').hidden;
  page.classList.toggle('offline',!$('offline-head').hidden);
 }
 const refreshStorage=()=>estimatedSpace().then(free=>{
  $('downloads-free').textContent=free==null?'':(free?bytes(free):'0 MB')+(native?' free':' estimated free');
  const total=native?.capacity?.(),line=page.querySelector('.disk-line');
  if(!total||free==null)return;
  const taken=Math.min(total-free,Number($('downloads-size').dataset.bytes)||0);
  line.hidden=false;
  line.firstElementChild.style.width=(100*(total-free-taken)/total)+'%';
  line.lastElementChild.style.width=(100*taken/total)+'%';
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!page.hidden)void refreshStorage();});
 function show(){
  connection();
  checkHistory();
  $('download-options').close();
  if($('detail').open)$('detail').close();
  if(!page.hidden){window.scrollTo(0,0);return;}
  previousTop=window.scrollY;
  for(const button of $('navigation').children){
   button.toggleAttribute('data-previous',button.hasAttribute('aria-current'));
   button.removeAttribute('aria-current');
  }
  $('open-downloads').setAttribute('aria-current','page');
  document.body.classList.add('at-downloads');
  page.hidden=false;
  render();
  window.scrollTo(0,downloadsTop);
 }
 function leave(){
  if(page.hidden)return;
  downloadsTop=window.scrollY;
  page.hidden=true;
  document.body.classList.remove('at-downloads');
  $('open-downloads').removeAttribute('aria-current');
  const last=$('navigation').querySelector('[data-previous]');
  last?.setAttribute('aria-current','page');
  last?.removeAttribute('data-previous');
  window.scrollTo(0,previousTop);
  return last?.dataset.view;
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
  if(active||paused)return;
  const job=[...jobs.values()].find(entry=>!entry.error);
  if(!job)return;
  active=job;
  if(!/^[a-f0-9]{32}$/.test(job.download)){
   job.download=crypto.randomUUID().replaceAll('-','');
   saveQueue(jobs.values());
  }
  job.status=job.quality==='original'?'Downloading':'Preparing';
  job.percent=job.size=job.minutes=null;
  job.background=false;
  update();
  const finish=async({saved:file,error})=>{
   if(file){
    await hydrate(file);
    saved.set(file.id,file);
    checkHistory();
    if(!file.subtitles||file.subtitles.incomplete)syncStatus.textContent='Some subtitles couldn’t be saved. Retry on home Wi-Fi.';
   }
   active=null;
   if(error){
    job.error=error;
    notify('Download stopped. Open Downloads to retry.');
   }else{
    jobs.delete(job.file.id);
    if(!file&&saved.get(job.file.id)?.incomplete)saved.delete(job.file.id);
    saveQueue(jobs.values());
    if(job.pcCancelled)notify('Download cancelled on the PC.');
    else if(file&&!jobs.size)notify('Ready to watch offline');
   }
   // Pause the batch on network or storage errors instead of repeatedly
   // starting new transcodes for every episode.
   if(!error)pump();
   if(!active)update();
  };
  try{
   job.controller=new AbortController();
   runDownload(job,job.controller.signal,data=>{
    if(job.cancelled)return;
    job.percent=data.percent;
    job.status=data.status+(data.percent==null?'':' · '+data.percent+'%');
    job.size=data.size;
    job.minutes=data.minutes;
    if(data.background&&!job.background&&page.hidden)notify('Downloading in the background. You can lock your phone.');
    job.background=data.background;
    syncAwake();
    const status=$('current-download');
    if(status)progress(status,job);
    if(!page.hidden)$('download-status').textContent=queueMessage();
    describe(titleButton);
    describe($('feature-download'));
   }).then(saved=>finish({saved}),error=>finish({error:error.message}));
  }catch{finish({error:'Downloads are unavailable. Reopen the app at home.'});}
 }
 function queueMessage(){
  if(!active&&paused)return 'Queue paused. Resume when you’re on home Wi-Fi.';
  if(!active)return 'Download stopped. Retry or cancel to continue the queue.';
  if(active?.background)return 'You can lock your phone. Stay on home Wi-Fi.'+
   (jobs.size>1?' Reopen Lunaflix to start the next item.':'');
  if(active?.status==='Reconnecting…')return 'Waiting for home Wi-Fi. Saved progress will be kept.';
  return 'Keep Lunaflix open on home Wi-Fi. Interrupted downloads resume here.';
 }
 function enqueue(files,quality,audio,foreground){
  if(!files.length||!available)return show();
  navigator.storage.persist?.().catch(()=>{});
  for(const file of files)jobs.set(file.id,{file,quality,audio,foreground,viewer:$('profile').value,status:'Queued'});
  const persisted=saveQueue(jobs.values());
  if(active||paused)update();else pump();
  notify(persisted?(files.length===1?'Added to Downloads':files.length+' episodes queued'):'Keep Lunaflix open. This phone couldn’t save the queue.');
 }
 function describe(button){
  const files=actions.get(button);
  if(!files||files[0].offline)return;
  const compact=button!==titleButton;
  const ready=files.filter(f=>saved.has(f.id)&&!saved.get(f.id).incomplete).length;
  const pending=files.map(f=>jobs.get(f.id)).filter(Boolean);
  const done=ready===files.length,waiting=ready+pending.length===files.length;
  const current=pending.includes(active)?active:pending[0];
  const text=done?'Downloaded · View':current?.error?'Retry in Downloads':current?.status||
   (ready?'Download more · '+ready+' of '+files.length+' saved':'Download');
  const supported=waiting||canConvert()||files.some(direct);
  const description=!supported?'Download unavailable for this format':!available?
   (fault?'Offline storage unavailable':'Setting up downloads…'):text;
  button.hidden=false;
  button.disabled=!available||!supported;
  button.replaceChildren(glyph(done?'check':current?'jobs':'import'));
  button.classList.toggle('saved',done);
  if(compact)button.setAttribute('aria-label',description+' · '+label(files[0]));
  else button.append(description);
  const hero=button.id==='feature-download';
  if(hero)button.setAttribute('aria-label',description+' · '+files[0].title);
  button.onclick=waiting?show:()=>picker.open(hero?files:actions.get(titleButton),compact?files[0]:null);
 }
 function bind(button,files){
  actions.set(button,files);
  describe(button);
 }
 function refreshButtons(){
  describe(titleButton);
  describe($('feature-download'));
  for(const button of document.querySelectorAll('.download-episode'))describe(button);
 }
 function update(){
  if(!jobs.size&&!pending.length&&paused)setPaused(false);
  const badge=$('queue-badge');
  badge.hidden=!jobs.size;
  badge.textContent=jobs.size;
  badge.setAttribute('aria-label',jobs.size+' downloads pending');
  syncAwake();
  refreshButtons();
  picker.refresh();
  if(!page.hidden)render();
 }
 async function remove(files){
  const groups=new Set(files.map(f=>f.groupId||f.id));
  const title=groups.size>1?files.length+' files across '+groups.size+' titles':
   files.length>1?files.length+(files[0].kind==='series'?' episodes of ':' versions of ')+files[0].title:
   files[0].kind==='series'?files[0].title+' · '+label(files[0]):files[0].title;
  if(!confirm(files.some(file=>file.usb)?'Remove '+title+' from Downloads? Linked files stay on your device. Other selected downloads will be deleted.':
    'Delete '+title+' from this phone? Your PC library will stay unchanged.'))return;
  fault='';
  try{
   for(const file of files){
    if(jobs.has(file.id))throw Error('In use');
    await deleteDownload(file.id,file.incomplete);
    report.hidden=true;
    if(pending.some(entry=>entry.id===file.id)){
     pending=pending.filter(entry=>entry.id!==file.id);
     saveQueue(pending);
    }
    saved.delete(file.id);
    if(file.groupId&&![...saved.values()].some(f=>f.groupId===file.groupId)){
     await removeArtwork(file.groupId).catch(()=>{});
    }
   }
  }catch{fault='Could not remove the download. Close playback and try again.';}
  if($('detail').open)$('detail').close();
  checkHistory();
  update();
  return !fault;
 }
 async function hydrate(file){
  const [tracks,extras]=await Promise.all([
   subtitleInfo(file.id).catch(()=>null),savedExtras(file).catch(()=>({})),loadInitialHistory(file).catch(()=>{})
  ]);
  Object.assign(file,extras,{subtitles:tracks||file.subtitles});
 }
 async function fillMissingDetails(){
  // Repair old copies one at a time, without blocking playback or the queue.
  for(const file of [...saved.values()]){
   const source=catalogue.get(file.id);
   if(!source||file.incomplete||saved.get(file.id)!==file)continue;
   if(!navigator.onLine)break;
   try{
    const parts=await fetchExtras(source,canConvert());
    if(!parts.length)continue;
    await navigator.locks.request('lunaflix-'+file.id,async()=>{
     if(saved.get(file.id)!==file)return;
     if(!native)await readDownload(await downloadFolder(),file.id);
     await saveExtras(parts);
     Object.assign(file,await savedExtras(file));
    });
    if(!page.hidden)render();
   }catch{} // A lost connection or a deleted file can wait until next launch.
  }
 }
 function progress(status,job){
  status.textContent=job.status+(job.size?' of '+bytes(job.size):job.minutes?' · About '+job.minutes+' min left':'');
  const bar=status.nextElementSibling;
  if(job.percent==null)bar.removeAttribute('value');
  else bar.value=job.percent;
 }
 function prioritize(job){
  const others=[...jobs.values()].filter(item=>item!==job&&item!==active);
  jobs.clear();
  for(const item of [active,job,...others])if(item)jobs.set(item.file.id,item);
  saveQueue(jobs.values());
  update();
 }
 function renderQueue(){
  queue.replaceChildren();
  if(!jobs.size)return;
  if(jobs.size>1||paused){
   const head=node('div',null,'heading');
   const toggle=control(jobs.size+' in queue',()=>{expanded=!expanded;renderQueue();},'secondary');
   toggle.append(glyph('chevron'));
   toggle.setAttribute('aria-expanded',String(expanded));
   const pause=control(paused?'Resume queue':active?'Pause after this':'Pause queue',()=>{
    setPaused(!paused);
    pump();update();
   },'secondary');
   head.append(toggle,pause);
   queue.append(head);
  }
  const next=[...jobs.values()][1];
  for(const job of jobs.values()){
   if(job!==active&&!job.error&&!expanded&&jobs.size>1)continue;
   const row=node('div',null,'download-row'),info=node('div');
   const status=node('small',job.error||job.status);
   if(job.file.poster){
    const poster=new Image();
    poster.loading='lazy';poster.alt='';poster.src=job.file.poster;
    poster.onerror=()=>poster.remove();
    row.append(poster);
   }
   info.append(node('strong',job.file.title),
    node('small',[job.file.kind==='series'?label(job.file):job.file.edition,qualityName(job.quality)].filter(Boolean).join(' · ')),status);
   if(active===job){
    status.id='current-download';
    const bar=node('progress');
    bar.max=100;
    bar.setAttribute('aria-labelledby',status.id);
    info.append(bar);
    progress(status,job);
   }
   row.append(info);
   if(job.error)row.append(control('Retry',()=>{
    if(/storage|not enough room/i.test(job.error))job.foreground=true;
    job.error='';saveQueue(jobs.values());setPaused(false);pump();update();
   }));
   else if(job!==active&&active&&job!==next)
    row.append(control('Next',()=>prioritize(job),'secondary'));
   row.append(control('Cancel',()=>{cancel(job);if(job.error){void inspect();pump();}},'secondary'));
   queue.append(row);
  }
  if(expanded&&jobs.size>1)queue.append(control('Cancel all',()=>{
   if(!confirm('Cancel all unfinished downloads?'))return;
   jobs.clear();
   if(active)cancel(active);else{saveQueue([]);update();}
  },'secondary'));
 }
 function render(){
  void refreshStorage();
  const all=[...saved.values()];
  $('saved-note').hidden=!all.some(file=>!file.incomplete);
  const total=all.reduce((sum,file)=>file.incomplete?sum:sum+(file.size||0)+(file.subtitles?.size||0),0);
  sync.hidden=!all.some(file=>!file.incomplete&&!file.localOnly&&catalogue?.has(file.id));
  if(!all.length)syncStatus.textContent='';
  $('downloads-size').dataset.bytes=total;
  $('downloads-size').textContent=total?bytes(total)+' saved':loading?'Loading…':'No downloads';
  $('download-status').textContent=fault||(pending.length?'Reconnect at home to continue pending downloads.':
   jobs.size?queueMessage():'');
  renderQueue();
  shelf.render(all);
  if(loading||(!all.length&&jobs.size)||all.length&&all.every(file=>file.incomplete))$('saved-empty').hidden=true;
  const broken=$('incomplete-downloads');
  broken.replaceChildren();
  for(const file of all.filter(f=>f.incomplete&&f.id!==active?.file.id)){
   const row=node('div',null,'download-row');
   const info=node('div');
   const waiting=jobs.has(file.id);
   info.append(node('strong',catalogue?.get(file.id)?.title||file.title),node('small',
    (file.size?bytes(file.size)+' · ':'')+(waiting?'Cancel the queue entry to remove this partial file':'Incomplete download')));
   row.append(info);
   if(!waiting)row.append(control('Delete',()=>remove([file]),'secondary'));
   broken.append(row);
  }
 }
 async function init(){
  try{
   for(const file of await savedTitles()){
    if(!file.incomplete)await hydrate(file);
    saved.set(file.id,file);
   }
   // Render the first offline card with the latest position already applied.
   await restoreHistory();
   loading=false;
   checkHistory();
   if(!page.hidden)render();
   // The browser may have completed an item after the window closed. Clear
   // it from the queue even on an offline launch, before it can be deleted.
   const unfinished=pending.filter(({id})=>!saved.has(id)||saved.get(id).incomplete);
   if(unfinished.length!==pending.length){
    pending=unfinished;
    saveQueue(pending);
   }
   if(native){available=true;update();return;}
   if(!navigator.serviceWorker||!navigator.locks)throw Error();
   // On the first launch after an upgrade, ready can resolve to the previous
   // worker before the new shell finishes installing.
   const deadline=Date.now()+15000;
   while(!navigator.serviceWorker.controller||!await caches.match('/phone-sync.js')){
    if(Date.now()>=deadline)throw Error();
    await new Promise(resolve=>setTimeout(resolve,250));
   }
   available=true;
  }catch{fault='Offline storage is unavailable. Check free space and reopen the installed app on home Wi-Fi.';}
  loading=false;
  update();
 }
 const initialized=init();
 async function restore(items){
  await initialized;
  if(!available)return;
  catalogue=new Map(items.map(file=>[file.id,file]));
  void fillMissingDetails();
  for(const {id,quality,viewer,audio,download,foreground} of pending.splice(0)){
   const file=catalogue.get(id);
   if(!file||(saved.has(id)&&!saved.get(id).incomplete))continue;
   jobs.set(id,{file,quality,viewer,audio,download,foreground,status:'Queued'});
  }
  saveQueue(jobs.values());
  if(jobs.size&&!paused)pump();else update();
 }
 function title(files){
  bind(titleButton,files);
  const file=files[0];
  const exportButton=$('export-saved');
  exportButton.hidden=!!file.usb||!file.offline||file.kind!=='movie'||!exportableQuality(file.quality);
  exportButton.onclick=()=>saveToFiles(file);
  if(!file.offline)return;
  $('saved-file-info').textContent=file.kind==='movie'?savedFileInfo(file):
   'On this phone · '+bytes(files.reduce((sum,f)=>sum+f.size,0));
  const removeButton=$('remove-saved');
  removeButton.textContent=files.length>1?'Delete show':'Delete download';
  removeButton.onclick=()=>remove(files);
 }
 // Stream the saved Blob to the browser's download manager. Large MKVs can
 // then be opened in a native player even when the web decoder rejects them.
 async function saveToFiles(file){
  if(native)return native.exportFile(file.id);
  try{
   const {video}=await readDownload(await downloadFolder(),file.id);
   const link=node('a');
   const name=[file.title,file.kind==='series'?label(file):file.year].filter(Boolean).join(' ');
   link.download=name.replace(/[\\/:*?"<>|]/g,'-').slice(0,120)+'.'+file.format;
   link.href=URL.createObjectURL(video);
   link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }catch{notify('Couldn’t open the saved file. Check Downloads.');}
 }
 function quickAction(action,files,target){
  const series=target.kind==='series';
  const local=files.map(f=>saved.get(f.id)).filter(f=>f&&!f.incomplete);
  if(local.length)action('play','Play download',()=>{
   const [group]=offlineGroups(local,$('profile').value);
   openGroup(group.files,group.entry.file);
  });
  const candidates=series?files:[target];
  if(candidates.some(f=>!saved.has(f.id)&&!jobs.has(f.id)&&(canConvert()||direct(f))))
   action('import',local.length?'Download more':'Download',()=>picker.open(candidates,series?target:null));
  else action('import','View downloads',show);
 }
 return {show,leave,restore,connection,refresh:update,title,quickAction,saveToFiles,
  feature(files,file){bind($('feature-download'),file.kind==='movie'?[file]:[file,...files.filter(f=>f!==file)]);},
  get loaded(){return !loading;},
  localOnly:id=>saved.get(id)?.localOnly,
  copies:()=>[...saved.values()].filter(file=>!file.incomplete&&!file.localOnly),
  contains:file=>saved.get(file.id)===file,
  refreshHistory(){if(!page.hidden)render();},
  episode(row,file){
  const button=node('button',null,'download-episode');
  row.querySelector('.mark-episode').after(button);
  if(file.offline){
   button.append(glyph('close'));
   button.setAttribute('aria-label','Delete '+label(file));
   button.onclick=()=>remove([file]);
   row.append(node('small',savedFileInfo(file),'episode-download-info'));
   if(!file.usb&&exportableQuality(file.quality))row.append(control('Save to Files',()=>saveToFiles(file),'export-episode secondary'));
   return;
  }
  bind(button,[file]);
 }};
}
