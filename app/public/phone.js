import {continueFor,nextEpisode} from './continue.js';
import {face} from './avatar-presets.js';
import {attachStream,canStream,canStreamUHD,canRetryManaged} from './phone-stream.js';
import {phoneSettings,preferredSubtitle} from './phone-settings.js';
import {phonePlayer} from './phone-player.js';
import {episodeList} from './phone-episodes.js';
import {movieDetails} from './phone-movies.js';
import {rowNavigation} from './phone-row.js';

const $ = id => document.getElementById(id);
const video = $('video');
const detail = $('detail');
const profile = $('profile');
const viewers = $('viewers');
const subtitles = $('subtitles');
const season = $('season');
const search = $('search');
const settings = phoneSettings();
if('serviceWorker' in navigator&&window.isSecureContext){
 navigator.serviceWorker.register('/phone-worker.js').catch(()=>{});
}
$('reconnect').onclick=()=>location.reload();
let catalogue = [], groups = [], history = {}, conversion, active, saveQueue = Promise.resolve();
let openedFiles, people=[], matches=[];
const player=phonePlayer(()=>{if(active)void startVideo(active);});
const episodes=episodeList(file=>play(file));
const movies=movieDetails({api,handleError,play,makeCard});
const continueList=$('continue-list');
const syncContinue=rowNavigation(continueList,$('continue-controls'));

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
 const signal=['/api/catalogue','/api/history'].includes(route)&&!body?AbortSignal.timeout?.(15000):undefined;
 let response;
 try{
  response=await fetch(route, {method:body?'POST':'GET', headers, body:JSON.stringify(body), keepalive,signal});
 }catch(cause){
  throw new Error('Can’t reach Lunaflix. Connect to your home Wi-Fi and check that your PC is awake and running Lunaflix.',{cause});
 }
 if(!$('reconnect').hidden){
  $('reconnect').hidden=true;
  $('status').textContent='';
 }
 const result = await response.json();
 if(!response.ok)throw Object.assign(new Error(result.error), {status:response.status});
 return result;
}

function handleError(error) {
 $('reconnect').hidden=!error.cause;
 $('status').textContent = error.message;
 if(error.status===401){
  if(detail.open)detail.close();
  if(viewers.open)viewers.close();
  if($('settings').open)$('settings').close();
  $('library').hidden = profile.hidden = $('open-settings').hidden = true;
  showLogin();
 }
}

function selectViewer(person){
 settings.load(person,conversion);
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
 episodes.update(history);
 movies.update(history);
 renderPrompts();
 renderContinue();
}

function renderContinue(){
 const entries=groups.filter(files=>files.some(f=>history.positions?.[f.id]))
  .map(files=>({files,entry:continueFor({kind:files[0].kind,files},history.positions)}))
  .filter(({entry})=>entry&&(entry.file.playable||conversion))
  .sort((a,b)=>a.entry.rank-b.entry.rank);
 continueList.replaceChildren(...entries.map(({files,entry})=>{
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
 syncContinue();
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
 clearTimeout(active?.waiting);
 if(active?.stream)closeStream(active);
 active = undefined;
 video.pause();
 video.replaceChildren();
 subtitles.replaceChildren();
 $('subtitle-picker').hidden=true;
 $('quality-picker').hidden=true;
 $('stream-info').textContent='';
 $('quality-label').textContent=settings.quality==='auto'?'Auto':settings.quality==='original'?'Original':settings.quality+'p';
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

function playbackPosition(playback){
 return playback.started||video.currentTime>0?video.currentTime:playback.resume;
}

function showResolution(){
 if(!active||!video.videoWidth||video.hidden)return;
 const mode=active.stream?'Stream':active.fullCopy?'Prepared MP4':'Original file';
 $('stream-info').textContent=mode+' · '+video.videoWidth+' × '+video.videoHeight;
}
video.addEventListener('resize',showResolution);

function changePlayback(playback,options={}){
 const {file,subtitle,choices}=playback;
 return play(file,{subtitle,choices,managed:playback.managed,position:playbackPosition(playback),paused:video.paused&&!playback.interrupted,...options});
}

$('play-quality').onchange=()=>{
 if(!active)return;
 settings.quality=$('play-quality').value;
 void changePlayback(active);
};

function offerFullCopy(playback){
 const {file,subtitle}=playback;
 showAction('Prepare full MP4',()=>play(file,{prepare:true,stream:false,position:playbackPosition(playback),subtitle}));
 if(subtitle?.overlay){
  const button=element('button','Play without subtitles','secondary');
  button.onclick=()=>play(file,{position:playbackPosition(playback),subtitle:null});
  $('player-actions').append(button);
 }
}

function streamFailed(playback){
 if(active!==playback||playback.interrupted)return;
 playback.interrupted=true;
 if(!playback.managed&&playback.stream&&canRetryManaged(video,playback.stream)){
  void changePlayback(playback,{prepare:true,managed:true,uhd:false});
  return;
 }
 if(settings.quality==='auto'&&playback.stream?.variants.some(v=>v.height>1080)){
  void changePlayback(playback,{prepare:true,uhd:false});
  return;
 }
 playback.resume=playbackPosition(playback);
 video.pause();
 closeStream(playback);
 $('preparing').hidden=true;
 $('player-status').textContent='Streaming stopped. You can prepare a full MP4 copy.';
 offerFullCopy(playback);
}

function watchBuffer(playback){
 clearTimeout(playback.waiting);
 // Auto initially keeps compatible files untouched. If direct playback
 // stalls on a slow connection, resume via the adaptive stream instead.
 if(!playback.stream){
  if(!playback.prepare&&settings.quality==='auto'&&conversion&&canStream(video)){
   playback.waiting=setTimeout(()=>{
    if(active===playback&&!video.paused&&video.readyState<3){
     void changePlayback(playback,{prepare:true,uhd:false});
    }
   },5000);
  }
  return;
 }
 playback.waiting=setTimeout(()=>{
  if(active!==playback||!playback.stream||video.paused||video.readyState>=3)return;
  if(!playback.started&&!playback.managed&&canRetryManaged(video,playback.stream)){
   streamFailed(playback);
   return;
  }
  $('player-status').textContent='Still buffering. Keep waiting or prepare a full copy.';
  offerFullCopy(playback);
 },12000);
}

function showAction(text,onClick){
 const button=element('button',text);
 button.onclick=onClick;
 $('player-actions').replaceChildren(button);
}

function syncSubtitles(){
 if(!active?.choices)return;
 const status=$('subtitle-status');
 const copyWarning='Changing image subtitles requires preparing another MP4.';
 subtitles.dataset.hint=active.choices.tracks.some(t=>t.overlay)
  ?active.fullCopy?copyWarning:'Image subtitles are drawn on the video. Changing them briefly reloads playback.':'';
 if(active.subtitle?.overlay){
  subtitles.value=active.subtitle.id;
  status.textContent='';
  $('subtitle-picker').classList.add('active');
  return;
 }
 const track=Array.from(video.querySelectorAll('track')).find(node=>node.track.mode==='showing');
 subtitles.value=track?.dataset.id||'';
 active.subtitle=active.choices.tracks.find(t=>t.id===subtitles.value)||null;
 $('subtitle-picker').classList.toggle('active',!!active.subtitle);
 status.textContent=track?.readyState===3?'Couldn’t load these subtitles. Try another track.'
  :track&&track.readyState<2?'Loading subtitles…':'';
}
video.textTracks.addEventListener('change',()=>{
 if(!$('subtitle-picker').hidden)syncSubtitles();
});
subtitles.onchange=()=>{
 if(!active?.choices)return;
 const subtitle=active.choices.tracks.find(t=>t.id===subtitles.value)||null;
 if(active.subtitle?.overlay||subtitle?.overlay){
  void changePlayback(active,{subtitle,stream:!active.fullCopy});
  return;
 }
 for(const node of video.querySelectorAll('track')){
  node.track.mode=node.dataset.id===subtitles.value?'showing':'disabled';
 }
 syncSubtitles();
};

async function loadSubtitles(playback){
 const base='/subtitles/'+playback.file.id;
 const status=$('subtitle-status');
 status.textContent='Checking for subtitles…';
 try{
  playback.choices??=await api(base);
  if(active!==playback)return;
  const {tracks,hasImages}=playback.choices;
  status.textContent='';
  if(!tracks.length){
   if(hasImages)status.textContent='These subtitle images aren’t supported. Add a matching SRT or VTT file.';
   return;
  }
  subtitles.replaceChildren(new Option('Off',''));
  for(const {id,label,language,overlay} of tracks){
   subtitles.append(new Option(label,id));
   if(overlay||playback.subtitle?.overlay)continue;
   const node=element('track');
   node.dataset.id=id;
   node.kind='subtitles';
   node.label=label;
   node.srclang=language;
   node.src=base+'/'+id+'.vtt';
   node.oncuechange=player.placeCaptions;
   node.onload=node.onerror=()=>{if(active===playback)syncSubtitles();};
   video.append(node);
   if(playback.subtitle?.id===id)node.track.mode='showing';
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
   showAction('Try again',()=>play(playback.file,{prepare:playback.prepare,stream:false,position:playback.resume,subtitle:playback.subtitle}));
  }
 }
}

async function play(file,{
 prepare=conversion&&file.prepareFirst,
 hevc=!!video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"'),
 stream=true,position,subtitle,choices,paused=false,managed=false,uhd=!managed&&canStreamUHD(video),
}={}){
 stopVideo();
 const entry = history.positions?.[file.id];
 const playback = active = {file,viewer:profile.value,resume:position??(entry?.inProgress?entry.position:0),started:false,choices,paused,managed};
 episodes.clear();
 $('files').hidden=true;
 season.hidden=true;
 $('player').hidden=false;
 player.start();
 $('back-to-episodes').setAttribute('aria-label',backToLibrary()?'Back to library':file.kind==='series'?'Back to episodes':'Back to movie');
 $('playing-title').textContent=file.title;
 $('episode-info').textContent=file.kind==='series'?label(file):file.edition||file.year||'';
 const next=file.kind==='series'&&nextEpisode(openedFiles,file);
 $('next-episode').hidden=!next||!(next.playable||conversion);
 $('next-episode').onclick=()=>{
  if(!next)return;
  season.value=seasonKey(next);
  void play(next);
 };
 detail.scrollTop=0;
 $('playing-title').focus({preventScroll:true});
 if(subtitle===undefined&&settings.language){
  $('player-status').textContent='Checking for subtitles…';
  try{
   playback.choices=await api('/subtitles/'+file.id);
   subtitle=preferredSubtitle(playback.choices.tracks,settings.language);
  }catch(error){
   if(error.status===401){handleError(error);return;}
  }
  if(active!==playback||!detail.open)return;
 }
 const overlay=subtitle?.overlay?subtitle.id:undefined;
 const quality=settings.quality;
 const direct=!prepare&&!overlay;
 const fixed=quality!=='original'&&quality!=='auto';
 if(overlay||(conversion&&(fixed||(quality==='auto'&&navigator.connection?.saveData))))prepare=true;
 playback.prepare=prepare;
 playback.subtitle=subtitle;
 video.preload=paused?'auto':'metadata';
 if(prepare&&stream&&canStream(video)){
  $('preparing').hidden=false;
  $('player-status').textContent=managed?'Starting compatibility stream…':'Starting stream…';
  try{
   const result=await api('/stream/'+file.id,{body:{resume:playback.resume,subtitle:overlay,quality,uhd,direct:direct&&fixed}});
   playback.stream=result.stream;
   if(active!==playback||!detail.open){closeStream(playback);return;}
   if(result.direct)playback.prepare=prepare=false;
   if(playback.stream){
    playback.detach=attachStream(video,playback.stream,()=>streamFailed(playback),managed);
    video.hidden=false;
    $('quality-picker').hidden=!conversion;
    watchBuffer(playback);
    if(!paused)void startVideo(playback);
    void loadSubtitles(playback);
    return;
   }
  }catch(error){
   if(active!==playback)return;
   if(error.status===401){handleError(error);return;}
   if(managed){streamFailed(playback);return;}
   closeStream(playback);
  }
 }
 if(prepare){
  playback.fullCopy=true;
  $('preparing').hidden=false;
  $('player-status').textContent = 'Preparing this video. Large files may take a few minutes.';
  try{
   let retry = true;
   while(active===playback && detail.open){
    const {state,copyHEVC} = await api('/video/'+file.id,{body:{retry,hevc,subtitle:overlay,quality}});
    retry = false;
    if(active!==playback || !detail.open)return;
    if(state==='ready'){playback.copyHEVC=copyHEVC;break;}
    if(state==='failed'&&copyHEVC)return play(file,{prepare,hevc:false,stream:false,position:playback.resume,subtitle,paused});
    if(state==='failed')throw new Error('This video could not be prepared.');
    if(state==='busy')throw new Error('Another title is being prepared or played. Try again when it finishes.');
    await new Promise(resolve=>setTimeout(resolve,2000));
   }
  }catch(error){
   if(active===playback){
    $('preparing').hidden=true;
    $('player-status').textContent=error.message;
    if(error.status===401)handleError(error);
    else if(overlay)showAction('Play without subtitles',()=>play(file,{position:playback.resume,subtitle:null}));
    else showAction('Try again',()=>play(file,{prepare,hevc,stream:false,position:playback.resume,subtitle}));
   }
   return;
  }
  if(active!==playback || !detail.open)return;
  $('preparing').hidden=true;
 }
 $('player-status').textContent='Loading video…';
 video.hidden = false;
 $('quality-picker').hidden=!conversion;
 video.src = '/video/'+file.id+(prepare?'?prepared=1&quality='+quality:'')+(overlay?'&subtitle='+overlay:'');
 if(!prepare)watchBuffer(playback);
 if(!paused)void startVideo(playback);
 void loadSubtitles(playback);
}

video.addEventListener('loadedmetadata',()=>{
 showResolution();
 $('preparing').hidden=true;
 if(active?.resume && active.resume<video.duration)video.currentTime=active.resume;
 if(active?.paused)$('player-status').textContent='';
});
video.addEventListener('playing',()=>{
 if(!active||active.interrupted)return;
 clearTimeout(active.waiting);
 active.started=true;
 $('player-status').textContent='';
 $('player-actions').replaceChildren();
});
video.addEventListener('waiting',()=>{if(active)watchBuffer(active);});
video.addEventListener('pause',()=>{if(!video.ended)checkpoint(false,true);});
video.addEventListener('ended',()=>checkpoint(true));
video.addEventListener('error',()=>{
 if(!active||active.interrupted)return;
 if(active.stream){streamFailed(active);return;}
 const status=$('player-status');
 const {file,prepare,subtitle}=active;
 const position=playbackPosition(active);
 if(!prepare&&conversion&&settings.quality==='auto'){
  void changePlayback(active,{prepare:true,paused:false});
  return;
 }
 status.textContent = 'This video could not play. Check that the media drive is connected.';
 if(subtitle?.overlay){
  showAction('Play without subtitles',()=>play(file,{subtitle:null,position}));
 }else if(active.copyHEVC){
  status.textContent='This phone couldn’t play the HEVC copy.';
  showAction('Prepare H.264 copy',()=>play(file,{prepare:true,hevc:false,stream:false,subtitle,position}));
 }else if(conversion&&!active.prepare){
  showAction('Stream for phone',()=>play(file,{prepare:true,subtitle,position}));
 }else{
  showAction('Try again',()=>play(file,{prepare,hevc:false,stream:false,subtitle,position}));
 }
});
setInterval(()=>{if(!video.paused&&!video.seeking)checkpoint();},15000);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint(video.ended);});
window.addEventListener('pagehide',event=>{
 checkpoint(video.ended,true,true);
 if(active?.stream&&!event.persisted)closeStream(active);
});

const seasonKey=file=>file.kind==='series'?String(file.season??''):'';

function leavePlayer(){
 stopVideo();
 player.leave();
 $('player').hidden=true;
 detail.scrollTop=0;
}

function showEpisodes(selected){
 $('files').hidden=false;
 const files=openedFiles.filter(file=>seasonKey(file)===season.value);
 episodes.render(files,history,conversion);
 if(detail.open&&selected)episodes.focus(selected);
}

season.onchange=()=>showEpisodes();

function openGroup(files,file){
 if($('library').hidden||detail.open)return;
 openedFiles=files;
 const series=files[0].kind==='series';
 detail.classList.toggle('series',series);
 $('season-bar').hidden=!series;
 $('title').textContent = files[0].title;
 $('files').hidden=!series;
 let selected;
 if(series){
  selected=file||continueFor({kind:'series',files},history.positions)?.file;
  const seasons=[...new Set(files.map(seasonKey))];
  season.replaceChildren(...seasons.map(key=>new Option(key===''?'Other episodes':key==='0'?'Specials':'Season '+key,key)));
  season.value=seasonKey(selected||files.find(f=>f.season>0)||files[0]);
  episodes.banner(files);
  showEpisodes();
 }else if(!file)movies.render(files,groups,history,conversion);
 detail.showModal();
 detail.scrollTop=0;
 if(selected&&!file)episodes.focus(selected);
 if(file)void play(file);
}

function backToLibrary(){
 return detail.classList.contains('series')?openedFiles.length===1:$('movie-info').hidden;
}

$('close').onclick = ()=>detail.close();
$('back-to-episodes').onclick = ()=>{
 if(backToLibrary())return detail.close();
 const file=active.file;
 leavePlayer();
 if(file.kind==='series')showEpisodes(file);
 else $('play-movie').focus({preventScroll:true});
};
detail.addEventListener('close',()=>{
 episodes.clear();
 movies.clear();
 leavePlayer();
});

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
  $('login')?.remove();
  $('status').textContent = '';
  $('library').hidden = profile.hidden = $('open-settings').hidden = false;
  renderCatalogue();
  if(!saved&&people.length>1)openViewers();
  await loadHistory();
 }catch(error){handleError(error);}
}

function showLogin(){
 if($('login'))return;
 const form=element('form'),label=element('label','Phone access code'),input=element('input');
 form.id='login';
 label.htmlFor=input.id='password';
 input.type='password';
 input.required=true;
 input.autocomplete='current-password';
 form.append(label,input,element('button','Unlock library'));
 form.onsubmit=async event=>{
  event.preventDefault();
  try{
   await api('/api/login',{body:{password:input.value}});
   input.value='';
   await start();
  }catch(error){handleError(error);}
 };
 $('status').before(form);
}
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
