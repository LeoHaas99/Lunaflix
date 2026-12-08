const $ = id => document.getElementById(id);
const video = $('video');
const detail = $('detail');
const profile = $('profile');
let catalogue = [], groups = [], history = {}, conversion, active, saveQueue = Promise.resolve();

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
     if(profile.value===viewer){ history=result; renderPrompts(); }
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
  if(profile.value===viewer){history=result; renderPrompts();}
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
   if(profile.value===viewer){history=result; renderPrompts();}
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
 $('player-status').textContent = '';
}

async function play(file,prepare = conversion&&file.prepareFirst){
 stopVideo();
 const entry = history.positions?.[file.id];
 const playback = active = {file,viewer:profile.value,resume:entry?.inProgress?entry.position:0,started:false,prepare};
 if(prepare){
  $('player-status').textContent = 'Preparing this title for your phone. Large files may take a few minutes.';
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
   if(active===playback)$('player-status').textContent=error.message;
   return;
  }
  if(active!==playback || !detail.open)return;
  $('player-status').textContent='';
 }
 video.hidden = false;
 video.src = '/video/'+file.id+(prepare?'?prepared=1':'');
 video.play().catch(()=>{});
}

video.addEventListener('loadedmetadata',()=>{
 if(active?.resume && active.resume<video.duration)video.currentTime=active.resume;
});
video.addEventListener('playing',()=>{if(active)active.started=true;});
video.addEventListener('pause',()=>{if(!video.ended)checkpoint(false,true);});
video.addEventListener('ended',()=>checkpoint(true));
video.addEventListener('error',()=>{
 if(!active)return;
 const status=$('player-status');
 status.textContent = 'This video could not play. Check that the media drive is connected. ';
 if(conversion&&!active.prepare){
  const file=active.file;
  const retry=element('button','Prepare for phone');
  retry.onclick=()=>play(file,true);
  status.append(retry);
 }
});
setInterval(()=>{if(!video.paused&&!video.seeking)checkpoint();},15000);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint(video.ended);});
window.addEventListener('pagehide',()=>checkpoint(video.ended,true,true));

async function openGroup(files){
 $('title').textContent = files[0].title;
 await loadHistory();
 if($('library').hidden || detail.open)return;
 $('files').replaceChildren(...files.map(file=>{
  const position = history.positions?.[file.id];
  const prefix = position?.inProgress ? 'Resume' : 'Play';
  const watched = history.states?.[file.id]?.watched ?? history.states?.[file.groupId]?.watched;
  const playable = file.playable||conversion;
  const button = element('button',playable?`${prefix} · ${label(file)}${watched?' ✓':''}`:`${label(file)} · Format unavailable`);
  button.disabled = !playable;
  button.onclick = ()=>play(file);
  return button;
 }));
 detail.showModal();
}

$('close').onclick = ()=>detail.close();
detail.addEventListener('close',stopVideo);

function renderCatalogue(){
 const query = $('search').value.trim().toLocaleLowerCase();
 const kind = $('kind').value;
 const cards = groups.filter(([file])=>(!kind||file.kind===kind)&&`${file.title} ${file.year}`.toLocaleLowerCase().includes(query));
 $('grid').replaceChildren(...cards.map(files=>{
  const file = files[0];
  const card = element('button','','card');
  const fallback = element('span',file.title,'cover');
  if(file.poster){
   const cover = element('img','','cover');
   cover.alt=''; cover.loading='lazy'; cover.src=file.poster;
   cover.onerror=()=>cover.replaceWith(fallback);
   card.append(cover);
  }else card.append(fallback);
  card.append(element('strong',file.title),element('small',file.kind==='series'?`${files.length} episode${files.length===1?'':'s'}`:file.year));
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
 history={}; renderPrompts(); void loadHistory();
};
$('search').oninput = $('kind').onchange = renderCatalogue;
void start();
