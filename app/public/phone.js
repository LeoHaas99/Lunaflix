import {continueFor} from './continue.js';

const $ = id => document.getElementById(id);
const video = $('video');
const detail = $('detail');
const profile = $('profile');
let catalogue = [], groups = [], history = {}, conversion, active, saveQueue = Promise.resolve();
let openedFiles;

function element(tag, text, className) {
 const node = document.createElement(tag);
 if(text)node.textContent = text;
 if(className)node.className = className;
 return node;
}

async function api(route, {body, viewer, keepalive} = {}) {
 const headers = {};
 if(viewer)headers['x-lunaflix-profile'] = viewer;
 if(body)headers['Content-Type'] = 'application/json';
 const response = await fetch(route, {method:body?'POST':'GET', headers, body:JSON.stringify(body), keepalive});
 const result = await response.json();
 if(!response.ok)throw Object.assign(new Error(result.error), {status:response.status});
 return result;
}

function handleError(error) {
 $('status').textContent = error.message;
 if(error.status===401){
  if(detail.open)detail.close();
  $('library').hidden = profile.hidden = true;
  $('login').hidden = false;
 }
}

function label(file) {
 if(file.kind==='movie')return file.edition || file.title;
 const number = file.episode==null ? '' : `S${file.season} E${file.episode}`;
 return [number,file.episodeTitle].filter(Boolean).join(' · ') || file.title;
}

function applyHistory(result){
 history=result;
 renderPrompts();
 renderContinue();
}

function renderContinue(){
 const entries=groups.map(files=>({files,entry:continueFor({kind:files[0].kind,files},history.positions)}))
  .filter(({entry})=>entry&&(entry.file.playable||conversion))
  .sort((a,b)=>a.entry.rank-b.entry.rank);
 $('continue-list').replaceChildren(...entries.map(({files,entry})=>{
  const {file}=entry;
  const action=entry.nextUp?'Up next':`Resume · ${Math.floor(entry.position/60)} min in`;
  const card=makeCard(file,file.kind==='series'?`${action} · ${label(file)}`:action);
  card.onclick=()=>openGroup(files,file);
  return card;
 }));
 $('continue-empty').hidden=entries.length>0;
}

function renderPrompts(){
 $('prompts').replaceChildren(...(history.confirmations||[]).flatMap(({id,key})=>{
  const file = catalogue.find(item=>item.id===id);
  if(!file)return [];
  const box = element('section', '', 'prompt');
  box.append(element('p', `Mark ${file.kind==='movie'?file.title:`${file.title} · ${label(file)}`} watched?`));
  for(const [watched,text] of [[true,'Mark watched'],[false,'Not now']]){
   const button = element('button',text);
   button.onclick = async()=>{
    const viewer = profile.value;
    box.querySelectorAll('button').forEach(button=>button.disabled=true);
    try{
     const result = await api('/api/history',{viewer,body:{key,watched}});
     if(profile.value===viewer)applyHistory(result);
    }catch(error){handleError(error); box.querySelectorAll('button').forEach(button=>button.disabled=false);}
   };
   box.append(button);
  }
  return [box];
 }));
}

async function loadHistory(){
 const viewer = profile.value;
 try{
  const result = await api('/api/history',{viewer});
  if(profile.value===viewer)applyHistory(result);
 }catch(error){handleError(error);}
}

function checkpoint(ended = false, stopped = false, leaving = false){
 if(!active?.started||!Number.isFinite(video.duration)||video.duration<=0)return;
 const {file,viewer} = active;
 const position = ended ? video.duration : Math.min(video.currentTime,video.duration);
 const body = {id:file.id,position,duration:video.duration,ended,stopped};
 const save = async()=>{
  try{
   const result = await api('/api/history',{viewer,body,keepalive:true});
   if(profile.value===viewer)applyHistory(result);
  }catch(error){
   if(detail.open)$('player-status').textContent = 'Playback position could not be saved.';
   handleError(error);
  }
 };
 if(leaving)void save();
 else saveQueue = saveQueue.then(save);
}

function stopVideo(){
 checkpoint(video.ended,true);
 active = undefined;
 video.pause();
 video.removeAttribute('src');
 video.load();
 video.hidden = true;
 $('preparing').hidden = true;
 $('player-actions').replaceChildren();
 $('player-status').textContent = '';
}

function showAction(text,onClick){
 const button=element('button',text);
 button.onclick=onClick;
 $('player-actions').replaceChildren(button);
}

async function startVideo(playback){
 try{
  await video.play();
 }catch(error){
  if(active!==playback||error.name==='AbortError')return;
  if(error.name==='NotAllowedError'){
   $('player-status').textContent='Ready to play.';
   showAction('Play now',()=>startVideo(playback));
  }else if(!video.error){
   $('player-status').textContent='Playback could not start.';
   showAction('Try again',()=>play(playback.file,playback.prepare));
  }
 }
}

async function play(file,prepare = conversion&&file.prepareFirst){
 stopVideo();
 const entry = history.positions?.[file.id];
 const playback = active = {file,viewer:profile.value,resume:entry?.inProgress?entry.position:0,started:false,prepare};
 $('files').hidden=true;
 $('player').hidden=false;
 $('back-to-episodes').textContent=file.kind==='series'?'Back to episodes':'Back to versions';
 $('playing-title').textContent=file.kind==='series'?label(file):file.edition||file.title;
 detail.scrollTop=0;
 $('playing-title').focus({preventScroll:true});
 if(prepare){
  $('preparing').hidden=false;
  $('player-status').textContent = 'Preparing this video. Large files may take a few minutes.';
  try{
   let retry = true;
   while(active===playback && detail.open){
    const {state} = await api('/video/'+file.id,{body:{retry}});
    retry = false;
    if(active!==playback || !detail.open)return;
    if(state==='ready')break;
    if(state==='failed')throw new Error('This video could not be prepared.');
    if(state==='busy')throw new Error('Another title is being prepared or played. Try again when it finishes.');
    await new Promise(resolve=>setTimeout(resolve,2000));
   }
  }catch(error){
   if(active===playback){
    $('preparing').hidden=true;
    $('player-status').textContent=error.message;
    if(error.status===401)handleError(error);
    else showAction('Try again',()=>play(file,prepare));
   }
   return;
  }
  if(active!==playback || !detail.open)return;
  $('preparing').hidden=true;
 }
 $('player-status').textContent='Loading video…';
 video.hidden = false;
 video.src = '/video/'+file.id+(prepare?'?prepared=1':'');
 void startVideo(playback);
}

video.addEventListener('loadedmetadata',()=>{
 if(active?.resume && active.resume<video.duration)video.currentTime=active.resume;
});
video.addEventListener('playing',()=>{
 if(!active)return;
 active.started=true;
 $('player-status').textContent='';
 $('player-actions').replaceChildren();
});
video.addEventListener('pause',()=>{if(!video.ended)checkpoint(false,true);});
video.addEventListener('ended',()=>checkpoint(true));
video.addEventListener('error',()=>{
 if(!active)return;
 const status=$('player-status');
 status.textContent = 'This video could not play. Check that the media drive is connected.';
 if(conversion&&!active.prepare){
  const file=active.file;
  showAction('Prepare for phone',()=>play(file,true));
 }else{
  const {file,prepare}=active;
  showAction('Try again',()=>play(file,prepare));
 }
});
setInterval(()=>{if(!video.paused&&!video.seeking)checkpoint();},15000);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint(video.ended);});
window.addEventListener('pagehide',()=>checkpoint(video.ended,true,true));

function showFiles(){
 stopVideo();
 $('player').hidden=true;
 $('files').hidden=false;
 $('files').replaceChildren(...openedFiles.map(file=>{
  const position = history.positions?.[file.id];
  const prefix = position?.inProgress ? 'Resume' : 'Play';
  const watched = history.states?.[file.id]?.watched ?? history.states?.[file.groupId]?.watched;
  const playable = file.playable||conversion;
  const button = element('button',playable?`${prefix} · ${label(file)}${watched?' ✓':''}`:`${label(file)} · Format unavailable`);
  button.disabled = !playable;
  button.onclick = ()=>play(file);
  return button;
 }));
}

function openGroup(files,file){
 if($('library').hidden||detail.open)return;
 openedFiles=files;
 $('title').textContent = files[0].title;
 showFiles();
 detail.showModal();
 detail.scrollTop=0;
 if(file)void play(file);
}

$('close').onclick = ()=>detail.close();
$('back-to-episodes').onclick = ()=>{
 const id=active?.file.id;
 showFiles();
 const index=openedFiles.findIndex(file=>file.id===id);
 $('files').children[index]?.focus();
};
detail.addEventListener('close',stopVideo);

function makeCard(file,description){
 const card=element('button','','card');
 const fallback=element('span',file.title,'cover');
 fallback.setAttribute('aria-hidden','true');
 if(file.poster){
  const cover=element('img','','cover');
  cover.alt=''; cover.loading='lazy'; cover.src=file.poster;
  cover.onerror=()=>cover.replaceWith(fallback);
  card.append(cover);
 }else card.append(fallback);
 card.append(element('strong',file.title),element('small',description));
 return card;
}

function renderCatalogue(){
 const query = $('search').value.trim().toLocaleLowerCase();
 const kind = $('kind').value;
 const cards = groups.filter(([file])=>(!kind||file.kind===kind)&&`${file.title} ${file.year}`.toLocaleLowerCase().includes(query));
 $('grid').replaceChildren(...cards.map(files=>{
  const file = files[0];
  const card=makeCard(file,file.kind==='series'?`${files.length} episode${files.length===1?'':'s'}`:file.year);
  card.onclick = ()=>openGroup(files);
  return card;
 }));
 $('status').textContent = cards.length?'':'No titles found.';
}

async function start(){
 try{
  const {items,profiles,conversion:canConvert} = await api('/api/catalogue');
  catalogue=items;
  conversion=canConvert;
  const grouped = new Map();
  for(const file of items){
   if(!grouped.has(file.groupId))grouped.set(file.groupId,[]);
   grouped.get(file.groupId).push(file);
  }
  groups = Array.from(grouped.values(),files=>files.sort((a,b)=>(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0)||label(a).localeCompare(label(b))));
  groups.sort(([a],[b])=>a.title.localeCompare(b.title)||a.year.localeCompare(b.year));
  profile.replaceChildren(...profiles.map(({id,name})=>{
   const option = element('option',name); option.value=id; return option;
  }));
  const saved = localStorage.getItem('lunaflix-phone-profile');
  if(profiles.some(p=>p.id===saved))profile.value=saved;
  $('login').hidden = true;
  $('library').hidden = profile.hidden = false;
  renderCatalogue();
  await loadHistory();
 }catch(error){handleError(error);}
}

$('login').onsubmit = async event=>{
 event.preventDefault();
 try{
  await api('/api/login',{body:{password:$('password').value}});
  $('password').value='';
  await start();
 }catch(error){handleError(error);}
};
profile.onchange = ()=>{
 localStorage.setItem('lunaflix-phone-profile',profile.value);
 applyHistory({}); void loadHistory();
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!$('library').hidden)void loadHistory();});
$('search').oninput = $('kind').onchange = renderCatalogue;
void start();
