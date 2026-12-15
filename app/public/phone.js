import {continueFor} from './continue.js';
import {face} from './avatar-presets.js';
import {attachStream,canStream} from './phone-stream.js';

const $ = id => document.getElementById(id);
const video = $('video');
const detail = $('detail');
const profile = $('profile');
const viewers = $('viewers');
const subtitles = $('subtitles');
const season = $('season');
const search = $('search');
let catalogue = [], groups = [], history = {}, conversion, active, saveQueue = Promise.resolve();
let openedFiles, people=[], matches=[];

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
  if(viewers.open)viewers.close();
  $('library').hidden = profile.hidden = true;
  $('login').hidden = false;
 }
}

function selectViewer(person){
 profile.value=person.id;
 profile.replaceChildren(face(person.avatar),element('span',person.name,'name'));
 profile.setAttribute('aria-label','Switch profile. Current viewer: '+person.name);
}

function viewerTiles(){
 $('viewer-list').replaceChildren(...people.map(person=>{
  const button=element('button');
  button.setAttribute('aria-pressed',String(person.id===profile.value));
  button.append(face(person.avatar),element('span',person.name));
  button.onclick=()=>{
   selectViewer(person);
   try{localStorage.setItem('lunaflix-phone-profile',person.id);}catch{}
   viewers.close();
   applyHistory({});
   void loadHistory();
  };
  return button;
 }));
}

function openViewers(){
 viewerTiles();
 viewers.showModal();
 $('viewer-list').querySelector('[aria-pressed=true]')?.focus();
}

profile.onclick=async()=>{
 openViewers();
 try{
  const {profiles}=await api('/api/profiles');
  if(!viewers.open||JSON.stringify(profiles)===JSON.stringify(people))return;
  people=profiles;
  const current=people.find(p=>p.id===profile.value);
  selectViewer(current||people[0]);
  if(!current){applyHistory({});void loadHistory();}
  viewerTiles();
 }catch(error){handleError(error);}
};
$('close-viewers').onclick=()=>viewers.close();
$('viewers').onclose=()=>$('viewer-list').replaceChildren();

function label(file) {
 if(file.kind==='movie')return file.edition || file.title;
 const number = file.episode==null ? '' : file.season==null ? `E${file.episode}` : `S${file.season} E${file.episode}`;
 return [number,file.episodeTitle].filter(Boolean).join(' · ') || file.title;
}

function applyHistory(result){
 history=result;
 renderPrompts();
 renderContinue();
}

function renderContinue(){
 const entries=groups.filter(files=>files.some(f=>history.positions?.[f.id]))
  .map(files=>({files,entry:continueFor({kind:files[0].kind,files},history.positions)}))
  .filter(({entry})=>entry&&(entry.file.playable||conversion))
  .sort((a,b)=>a.entry.rank-b.entry.rank);
 $('continue-list').replaceChildren(...entries.map(({files,entry})=>{
  const {file}=entry;
  const action=entry.nextUp?'Up next':entry.duration>entry.position
   ? `Resume · ${Math.ceil((entry.duration-entry.position)/60)} min left`
   : `Resume · ${Math.floor(entry.position/60)} min in`;
  const card=makeCard(file,file.kind==='series'?label(file):file.edition||file.year);
  card.append(element('span',action,'action'));
  if(!entry.nextUp&&entry.duration>0){
   const bar=element('progress');
   bar.max=entry.duration;
   bar.value=entry.position;
   bar.setAttribute('aria-label','Playback progress');
   card.append(bar);
  }
  card.onclick=()=>openGroup(files,file);
  return card;
 }));
 $('continue').hidden=!entries.length;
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
 const heartbeat=!ended&&!stopped&&!leaving;
 const body = {id:file.id,position,duration:video.duration,ended,stopped,heartbeat};
 const save = async()=>{
  try{
   const result = await api('/api/history',{viewer,body,keepalive:true});
   if(!heartbeat&&profile.value===viewer)applyHistory(result);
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
 if(active?.stream)closeStream(active);
 active = undefined;
 video.pause();
 video.replaceChildren();
 subtitles.replaceChildren();
 $('subtitle-picker').hidden=true;
 $('subtitle-status').textContent='';
 video.removeAttribute('src');
 video.load();
 video.hidden = true;
 $('preparing').hidden = true;
 $('player-actions').replaceChildren();
 $('player-status').textContent = '';
}

function closeStream(playback){
 clearTimeout(playback.waiting);
 playback.detach?.();
 playback.detach=undefined;
 if(playback.stream){
  void api('/stream/'+playback.stream.token+'/stop',{body:{},keepalive:true}).catch(()=>{});
  playback.stream=undefined;
 }
}

function streamFailed(playback){
 if(active!==playback||playback.interrupted)return;
 playback.interrupted=true;
 const position=playback.started?video.currentTime:playback.resume;
 video.pause();
 closeStream(playback);
 $('preparing').hidden=true;
 $('player-status').textContent='Streaming stopped. You can prepare a full MP4 copy.';
 showAction('Prepare full MP4',()=>play(playback.file,{prepare:true,stream:false,position}));
}

function watchBuffer(playback){
 clearTimeout(playback.waiting);
 playback.waiting=setTimeout(()=>{
  if(active!==playback||!playback.stream||video.paused||video.readyState>=3)return;
  $('player-status').textContent='Still buffering. Keep waiting or prepare a full copy.';
  showAction('Prepare full MP4',()=>play(playback.file,{prepare:true,stream:false,position:playback.started?video.currentTime:playback.resume}));
 },12000);
}

function showAction(text,onClick){
 const button=element('button',text);
 button.onclick=onClick;
 $('player-actions').replaceChildren(button);
}

function syncSubtitles(){
 const track=Array.from(video.querySelectorAll('track')).find(node=>node.track.mode==='showing');
 subtitles.value=track?.src||'';
 $('subtitle-status').textContent=track&&track.readyState<2?'Loading subtitles…':'';
}
video.textTracks.addEventListener('change',()=>{
 if(!$('subtitle-picker').hidden)syncSubtitles();
});
subtitles.onchange=()=>{
 for(const node of video.querySelectorAll('track')){
  node.track.mode=node.src===subtitles.value?'showing':'disabled';
 }
 syncSubtitles();
};

async function loadSubtitles(playback){
 const base='/subtitles/'+playback.file.id;
 const status=$('subtitle-status');
 status.textContent='Checking for subtitles…';
 try{
  const {tracks,hasImages}=await api(base);
  if(active!==playback)return;
  status.textContent='';
  if(!tracks.length){
   if(hasImages)status.textContent='Image subtitles can’t be displayed. Add a matching SRT or VTT file.';
   return;
  }
  subtitles.replaceChildren(new Option('Off',''));
  for(const {id,label,language} of tracks){
   const node=element('track');
   node.kind='subtitles';
   node.label=label;
   node.srclang=language;
   node.src=base+'/'+id+'.vtt';
   node.onload=()=>{if(active===playback)syncSubtitles();};
   node.onerror=()=>{
    if(active===playback&&node.track.mode==='showing'){
     status.textContent='Couldn’t load these subtitles. Try another track.';
    }
   };
   subtitles.append(new Option(label,node.src));
   video.append(node);
  }
  $('subtitle-picker').hidden=false;
  syncSubtitles();
 }catch(error){
  if(active!==playback)return;
  if(error.status===401)handleError(error);
  else status.textContent='Couldn’t check for subtitles.';
 }
}

async function startVideo(playback){
 try{
  await video.play();
 }catch(error){
  if(active!==playback||playback.interrupted||error.name==='AbortError')return;
  if(error.name==='NotAllowedError'){
   $('preparing').hidden=true;
   $('player-status').textContent='Ready to play.';
   showAction('Play now',()=>startVideo(playback));
  }else if(playback.stream){
   streamFailed(playback);
  }else if(!video.error){
   $('player-status').textContent='Playback could not start.';
   showAction('Try again',()=>play(playback.file,{prepare:playback.prepare,stream:false,position:playback.resume}));
  }
 }
}

async function play(file,{
 prepare=conversion&&file.prepareFirst,
 hevc=!!video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"'),
 stream=true,position,
}={}){
 stopVideo();
 const entry = history.positions?.[file.id];
 const playback = active = {file,viewer:profile.value,resume:position??(entry?.inProgress?entry.position:0),started:false,prepare};
 $('files').hidden=true;
 season.hidden=true;
 $('player').hidden=false;
 $('back-to-episodes').textContent=file.kind==='series'?'Back to episodes':'Back to versions';
 $('playing-title').textContent=file.kind==='series'?label(file):file.edition||file.title;
 detail.scrollTop=0;
 $('playing-title').focus({preventScroll:true});
 if(prepare&&stream&&canStream(video)){
  $('preparing').hidden=false;
  $('player-status').textContent='Starting stream…';
  try{
   const result=await api('/stream/'+file.id,{body:{resume:playback.resume}});
   playback.stream=result.stream;
   if(active!==playback||!detail.open){closeStream(playback);return;}
   if(playback.stream){
    playback.detach=attachStream(video,playback.stream,()=>streamFailed(playback));
    video.hidden=false;
    watchBuffer(playback);
    void startVideo(playback);
    void loadSubtitles(playback);
    return;
   }
  }catch(error){
   if(active!==playback)return;
   if(error.status===401){handleError(error);return;}
   closeStream(playback);
  }
 }
 if(prepare){
  $('preparing').hidden=false;
  $('player-status').textContent = 'Preparing this video. Large files may take a few minutes.';
  try{
   let retry = true;
   while(active===playback && detail.open){
    const {state,copyHEVC} = await api('/video/'+file.id,{body:{retry,hevc}});
    retry = false;
    if(active!==playback || !detail.open)return;
    if(state==='ready'){playback.copyHEVC=copyHEVC;break;}
    if(state==='failed'&&copyHEVC)return play(file,{prepare,hevc:false,stream:false,position:playback.resume});
    if(state==='failed')throw new Error('This video could not be prepared.');
    if(state==='busy')throw new Error('Another title is being prepared or played. Try again when it finishes.');
    await new Promise(resolve=>setTimeout(resolve,2000));
   }
  }catch(error){
   if(active===playback){
    $('preparing').hidden=true;
    $('player-status').textContent=error.message;
    if(error.status===401)handleError(error);
    else showAction('Try again',()=>play(file,{prepare,hevc,stream:false,position:playback.resume}));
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
 void loadSubtitles(playback);
}

video.addEventListener('loadedmetadata',()=>{
 $('preparing').hidden=true;
 if(active?.resume && active.resume<video.duration)video.currentTime=active.resume;
});
video.addEventListener('playing',()=>{
 if(!active||active.interrupted)return;
 clearTimeout(active.waiting);
 active.started=true;
 $('player-status').textContent='';
 $('player-actions').replaceChildren();
});
video.addEventListener('waiting',()=>{if(active?.stream)watchBuffer(active);});
video.addEventListener('pause',()=>{if(!video.ended)checkpoint(false,true);});
video.addEventListener('ended',()=>checkpoint(true));
video.addEventListener('error',()=>{
 if(!active||active.interrupted)return;
 if(active.stream){streamFailed(active);return;}
 const status=$('player-status');
 status.textContent = 'This video could not play. Check that the media drive is connected.';
 if(active.copyHEVC){
  const file=active.file;
  status.textContent='This phone couldn’t play the HEVC copy.';
  showAction('Prepare H.264 copy',()=>play(file,{prepare:true,hevc:false,stream:false}));
 }else if(conversion&&!active.prepare){
  const file=active.file;
  showAction('Stream for phone',()=>play(file,{prepare:true}));
 }else{
  const {file,prepare}=active;
  showAction('Try again',()=>play(file,{prepare,hevc:false,stream:false}));
 }
});
setInterval(()=>{if(!video.paused&&!video.seeking)checkpoint();},15000);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint(video.ended);});
window.addEventListener('pagehide',event=>{
 checkpoint(video.ended,true,true);
 if(active?.stream&&!event.persisted)closeStream(active);
});

const seasonKey=file=>file.kind==='series'?String(file.season??''):'';

function showFiles(selected){
 stopVideo();
 $('player').hidden=true;
 $('files').hidden=false;
 season.hidden=season.options.length<2;
 detail.scrollTop=0;
 const files=openedFiles.filter(file=>seasonKey(file)===season.value);
 $('files').replaceChildren(...files.map(file=>{
  const position = history.positions?.[file.id];
  const prefix = position?.inProgress ? 'Resume' : 'Play';
  const watched = history.states?.[file.id]?.watched ?? history.states?.[file.groupId]?.watched;
  const playable = file.playable||conversion;
  const button = element('button',playable?`${prefix} · ${label(file)}${watched?' ✓':''}`:`${label(file)} · Format unavailable`);
  button.disabled = !playable;
  if(file===selected)button.className='current';
  button.onclick = ()=>play(file);
  return button;
 }));
 if(detail.open)$('files').querySelector('.current')?.focus();
}

season.onchange=()=>showFiles();

function openGroup(files,file){
 if($('library').hidden||detail.open)return;
 openedFiles=files;
 $('title').textContent = files[0].title;
 const selected=file||continueFor({kind:files[0].kind,files},history.positions)?.file;
 const seasons=[...new Set(files.map(seasonKey))];
 season.replaceChildren(...seasons.map(key=>new Option(key===''?'Other episodes':key==='0'?'Specials':'Season '+key,key)));
 season.value=seasonKey(selected||files[0]);
 showFiles(selected);
 detail.showModal();
 detail.scrollTop=0;
 if(selected&&!file)$('files').querySelector('.current')?.scrollIntoView({block:'center'});
 if(file)void play(file);
}

$('close').onclick = ()=>detail.close();
$('back-to-episodes').onclick = ()=>{
 showFiles(active?.file);
};
detail.addEventListener('close',stopVideo);

function makeCard(file,description){
 const card=element('button','','card');
 const fallback=element('span',file.title,'cover');
 fallback.setAttribute('aria-hidden','true');
 if(file.poster){
  const cover=element('img','','cover');
  cover.alt=''; cover.loading='lazy'; cover.decoding='async'; cover.src=file.poster;
  cover.onerror=()=>cover.replaceWith(fallback);
  card.append(cover);
 }else card.append(fallback);
 card.append(element('strong',file.title),element('small',description));
 return card;
}

function showMore(){
 const offset=$('grid').childElementCount;
 $('grid').append(...matches.slice(offset,offset+36).map(files=>{
  const file = files[0];
  const card=makeCard(file,file.kind==='series'?`${files.length} episode${files.length===1?'':'s'}`:file.year);
  card.onclick = ()=>openGroup(files);
  return card;
 }));
 $('more').hidden=$('grid').childElementCount>=matches.length;
}
$('more').onclick=showMore;
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
  if(entries.some(entry=>entry.isIntersecting)&&!$('more').hidden)showMore();
 },{rootMargin:'600px'});
 observer.observe($('more'));
}

function renderCatalogue(){
 const query = search.value.trim().toLocaleLowerCase();
 const kind = $('kind').querySelector('[aria-pressed=true]').value;
 matches = groups.filter(([file])=>(!kind||file.kind===kind)&&(!query||`${file.title} ${file.year||''}`.toLocaleLowerCase().includes(query)));
 $('grid').replaceChildren();
 showMore();
 $('count').textContent = matches.length===1?'1 title':matches.length+' titles';
 $('reset').hidden=!!matches.length||!groups.length;
 const offset=$('grid').getBoundingClientRect().top-$('filters').offsetHeight;
 if(offset<0)window.scrollBy(0,offset);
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
  groups.sort(([a],[b])=>a.title.localeCompare(b.title)||String(a.year??'').localeCompare(String(b.year??'')));
  people=profiles;
  let saved;
  try{
   const id=localStorage.getItem('lunaflix-phone-profile');
   saved=people.find(p=>p.id===id);
  }catch{}
  selectViewer(saved||people[0]);
  $('login').hidden = true;
  $('status').textContent = '';
  $('library').hidden = profile.hidden = false;
  renderCatalogue();
  if(!saved&&people.length>1)openViewers();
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
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!$('library').hidden)void loadHistory();});
search.oninput=renderCatalogue;
search.onkeydown=event=>{if(event.key==='Enter')search.blur();};
for(const button of $('kind').children){
 button.onclick=()=>{
  for(const option of $('kind').children)option.setAttribute('aria-pressed',String(option===button));
  renderCatalogue();
 };
}
$('reset').onclick=()=>{
 search.value='';
 $('kind').firstElementChild.click();
};
void start();
