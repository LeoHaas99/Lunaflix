import {finished,nextAvailable as nextEpisode} from './continue.js';
import {face} from './avatar-presets.js';
import {attachStream,canStream,canStreamUHD,canRetryManaged,supportedStreamAudio} from './phone-stream.js';
import {languageCode,selectAudio,trackNumber,savedTrack} from './audio.js';
import {phoneSettings,preferredSubtitle,subtitlePreferences,audioOptions,languageName} from './phone-settings.js';
import {exportableQuality,hdrQuality,qualityName,playbackQuality,rtxQuality} from './phone-formats.js';
import {supportedAudio} from './phone-transfer.js';
import {phonePlayer} from './phone-player.js';
import {phoneDownloads} from './phone-downloads.js';
import {downloadFolder,readDownload,savedPosition,savePosition,markDownload} from './phone-storage.js';
import {offlineHistory} from './phone-offline.js';
import {phoneSync} from './phone-sync.js';
import {offlineTiming} from './playback-time.js';
import {localSubtitles,showSubtitleImages} from './phone-subtitles.js';
import {episodeList} from './phone-episodes.js';
import {movieDetails} from './phone-movies.js';
import {phoneBrowse} from './phone-browse.js';
import {phoneLibrary,isWatched,playbackTarget} from './phone-library.js';
import {startProfileTransition,returnToProfiles} from './profile-transition.js';

const $ = id => document.getElementById(id);
const video = $('video');
const detail = $('detail');
const details=detail.querySelector('.detail-head');
const profile = $('profile');
const viewers = $('viewers');
const subtitles = $('subtitles');
const season = $('season');
const settings = phoneSettings();
const subtitlePrefs=subtitlePreferences();
const native=window.lunaApp;
// Chrome shrinks its visual viewport for the IME. The Android app gets
// actual keyboard visibility from WindowInsets, including gesture navigation.
if(!native&&window.visualViewport){
 const viewport=window.visualViewport;
 const keyboard=()=>document.documentElement.classList.toggle('ime-open',
  viewport.scale===1&&innerHeight-viewport.height>110&&document.activeElement?.matches('input,textarea'));
 viewport.addEventListener('resize',keyboard);
 document.addEventListener('focusin',keyboard);
 document.addEventListener('focusout',()=>requestAnimationFrame(keyboard));
}
if(!native&&'serviceWorker' in navigator&&window.isSecureContext){
 const background=window.ServiceWorkerRegistration&&['backgroundFetch','sync','periodicSync','pushManager'].some(name=>name in ServiceWorkerRegistration.prototype);
 navigator.serviceWorker.register(background?'/phone-background.js':'/phone-worker.js',
  {type:background?'module':'classic',updateViaCache:'none'}).catch(()=>{});
}
$('reconnect').onclick=()=>location.reload();
let catalogue = [], groups = [], history = {}, conversion, rtx, active, saveQueue = Promise.resolve();
let library,openedFiles,people=[],directPlay=false,loadedViewer,toastTimer;
const player=phonePlayer(()=>{if(active)void startVideo(active);});
const downloads=phoneDownloads({openGroup,label,settings,canConvert:()=>conversion,notify,
 restoreHistory:()=>sync.restore(),checkHistory:()=>sync?.wake(),onSubtitles(id){
 // An older download may already be playing when its first tracks arrive.
 if(active?.offline&&active.file.id===id&&!active.choices?.tracks.length){
  active.choices=null;
  void loadSubtitles(active);
 }
}});
const browse=phoneBrowse({openGroup,openRelated,change,downloads,notify,
 loadCategories:rotate=>api('/api/home/categories',rotate?{body:{rotate:true}}:undefined),
 loadVotes:ids=>api('/api/shelf-votes',{body:{ids}}),
 loadRecommendations:id=>api('/api/recommendations/'+id),loadLogos:ids=>api('/api/card-logos',{body:{ids}})});
const episodes=episodeList({play,change:mark,api,handleError,downloads});
const movies=movieDetails({api,handleError,play,makeCard:browse.makeCard,showTitle,openRelated,downloads});
const sync=downloads&&phoneSync({profile,downloads,playingId:()=>active?.file.id,onViewer(id){
 const person=people.find(p=>p.id===id);
 if(person&&!$('library').hidden){selectViewer(person);void switchViewer();}
 else downloads.refresh();
},onSynced(){
 if(!$('library').hidden)void loadHistory();
 else if(!$('downloads').hidden&&!$('login')&&!detail.open)void start();
},onChanges(ids){
 downloads.refreshHistory();
 if(!active&&openedFiles?.[0].offline&&openedFiles.some(f=>ids.has(f.id))){
  const latest=titleHistory();
  episodes.update(latest);
  movies.update(latest);
  titleActions();
 }
}});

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
 const signal=['/api/catalogue','/api/history'].includes(route)&&!body?AbortSignal.timeout?.(downloads&&route==='/api/catalogue'?5000:15000):undefined;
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
  $('title-menu').close();
  if($('filter-dialog').open)$('filter-dialog').close();
  if($('missing-movie').open)$('missing-movie').close();
  $('surprise').hidden=true;
  document.body.classList.remove('at-home');
  if(detail.open&&!openedFiles?.[0].offline)detail.close();
  if(viewers.open)viewers.close();
  if($('settings').open)$('settings').close();
  $('library').hidden = profile.hidden = $('open-settings').hidden = true;
  $('offline-library').hidden=!downloads;
  if(!$('login'))$('status').textContent='';
  showLogin();
  downloads?.connection();
 }
}

function selectViewer(person,serverTime){
 settings.load(person,conversion,rtx);
 profile.value=person.id;
 sync?.select(person,people,serverTime);
 profile.replaceChildren(face(person.avatar),element('span',person.name,'name'));
 profile.setAttribute('aria-label','Switch profile. Current viewer: '+person.name);
}

function viewerTiles(){
 $('viewer-list').replaceChildren(...people.map(person=>{
  const button=element('button');
  button.setAttribute('aria-pressed',String(person.id===profile.value));
  button.append(face(person.avatar),element('span',person.name));
  button.onclick=async()=>{
   const motion=startProfileTransition(viewers,button,{avatar:'#profile .avatar-tile',artwork:'#feature-art:not([hidden]),#profile img'});
   $('viewer-list').inert=true;
   try{
    selectViewer(person);
    try{localStorage.setItem('lunaflix-phone-profile',person.id);}catch{}
    await switchViewer();
    if(viewers.open)await motion?.reveal();
   }finally{
    motion?.remove();
    $('viewer-list').inert=false;
    viewers.close();
   }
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
 const origin=profile.querySelector('.avatar-tile').getBoundingClientRect();
 openViewers();
 try{
  const [{profiles}]=await Promise.all([api('/api/profiles'),returnToProfiles(viewers,$('viewer-list').querySelector('[aria-pressed=true]'),origin)]);
  if(!viewers.open||$('viewer-list').inert||JSON.stringify(profiles)===JSON.stringify(people))return;
  people=profiles;
  const current=people.find(p=>p.id===profile.value);
  selectViewer(current||people[0]);
  if(!current)switchViewer();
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

function switchViewer(){
 loadedViewer=null;
 history={};
 downloads?.refresh();
 $('prompts').replaceChildren();
 $('home').hidden=$('browse').hidden=$('surprise').hidden=true;
 $('status').textContent='Loading your library…';
 return loadHistory();
}

function applyHistory(result){
 history=result;
 $('auto-mark').checked=!!history.autoMarkEpisodes;
 if(loadedViewer!==profile.value){
  loadedViewer=profile.value;
  browse.start(library,conversion,loadedViewer,history);
  $('status').textContent='';
 }else browse.update(history);
 if(!openedFiles?.[0].offline){
  episodes.update(history);
  movies.update(history);
  if(openedFiles&&!directPlay)titleActions();
 }
 renderPrompts();
}

function notify(text){
 const toast=$('toast');
 (detail.open?detail:document.querySelector('dialog[open]')||document.querySelector('main')).append(toast);
 toast.textContent=text;
 toast.hidden=false;
 clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>toast.hidden=true,2800);
}

function change(button,body,route='/api/history'){
 const viewer=profile.value;
 if(button)button.disabled=true;
 const send=async()=>{
  try{
   const result=await api(route,{viewer,body});
   if(profile.value===viewer){
    applyHistory(result);
    if(route==='/api/favorites')notify(body.starred?'Added to favorites':'Removed from favorites');
   }
  }catch(error){
   if(profile.value!==viewer)return;
   if(error.status===401)handleError(error);
   else notify(error.message);
   $('auto-mark').checked=!!history.autoMarkEpisodes;
  }finally{if(button)button.disabled=false;}
 };
 saveQueue=saveQueue.then(send);
}
$('auto-mark').onchange=event=>change(event.target,{action:'autoMarkEpisodes',enabled:event.target.checked});

function titleHistory(){
 return openedFiles[0].offline?offlineHistory(openedFiles,profile.value):history;
}
function mark(button,body){
 if(!openedFiles[0].offline)return change(button,body);
 for(const file of openedFiles){
  if(body.action==='season'?(file.season??null)===body.season:body.id===file.groupId||body.id===file.id){
   const at=sync.record(profile.value,{id:file.id,watched:body.watched});
   markDownload(file.id,body.watched,profile.value,at);
  }
 }
 const latest=titleHistory();
 episodes.update(latest);
 movies.update(latest);
 titleActions();
}
function titleActions(){
 const {offline,groupId}=openedFiles[0];
 const group=offline?{id:groupId,files:openedFiles}:library.byId.get(groupId);
 $('save-title').hidden=!!offline;
 if(!offline)browse.favorite($('save-title'),group);
 const seen=isWatched(group,titleHistory()),button=$('mark-title');
 button.setAttribute('aria-pressed',String(seen));
 button.setAttribute('aria-label',seen?'Mark title unwatched':'Mark title watched');
 button.lastChild.textContent=seen?'Watched':'Mark watched';
 button.onclick=()=>mark(button,{action:'watched',id:group.id,watched:!seen});
}
function showTitle(files){
 openedFiles=files;
 browse.titleLinks(files[0]);
 $('detail-caption').textContent=files[0].title;
 showSynopsis(false);
 const poster=$('detail-poster');
 poster.hidden=!files[0].poster;
 poster.onerror=()=>{poster.hidden=true;};
 if(!poster.hidden)poster.src=files[0].poster;
 titleActions();
 renderPrompts();
}
function showSynopsis(expand){
 $('read-more').textContent=expand?'Show less':'Read more';
 $('read-more').setAttribute('aria-expanded',String(expand));
 $('synopsis').classList.toggle('expanded',expand);
}
$('read-more').onclick=()=>showSynopsis(!$('synopsis').classList.contains('expanded'));
new ResizeObserver(()=>{
 const text=$('synopsis');
 $('read-more').hidden=!text.clientHeight||!text.classList.contains('expanded')&&text.scrollHeight<=text.clientHeight+1;
}).observe($('synopsis'));
details.onscroll=()=>details.classList.toggle('scrolled',details.scrollTop>80);
function renderPrompts(){
 $('prompts').replaceChildren();
 $('detail-prompts').replaceChildren();
 for(const {id,key} of history.confirmations||[]){
  const file=catalogue.find(item=>item.id===id);
  if(!file)continue;
  const box=element('section','','prompt');
  box.append(element('p','Mark '+file.title+(file.kind==='series'?' · '+label(file):'')+' watched?'));
  for(const [watched,text] of [[true,'Mark watched'],[false,'Not now']]){
   const button=element('button',text);
   button.onclick=()=>{
    for(const other of box.querySelectorAll('button'))other.disabled=true;
    change(button,{key,watched});
    saveQueue.then(()=>{for(const other of box.querySelectorAll('button'))other.disabled=false;});
   };
   box.append(button);
  }
  const inDetail=openedFiles?.[0].groupId===file.groupId&&!openedFiles[0].offline&&!directPlay;
  $(inDetail?'detail-prompts':'prompts').append(box);
 }
}

async function loadHistory(){
 const viewer = profile.value;
 const load=async()=>{
  try{
   const result=await api('/api/history',{viewer});
   if(profile.value===viewer)applyHistory(result);
  }catch(error){
   if(viewer!==profile.value)return;
   if(!loadedViewer&&error.status!==401)applyHistory({});
   handleError(error);
  }
 };
 saveQueue=saveQueue.then(load);
 await saveQueue;
}

function checkpoint(ended = false, stopped = false, leaving = false){
 const media=active?.android||video;
 if(!active?.started||!Number.isFinite(media.duration)||media.duration<=0)return;
 const {file,viewer} = active;
 const position = ended ? media.duration : Math.min(media.currentTime,media.duration);
 if(active.offline){
  const timing=offlineTiming(active,position);
  // Leaving a long-paused window is not a new viewing event.
  if(active.saved===position&&(active.stopped||!stopped)&&active.ended===ended)return;
  active.saved=position;
  active.stopped=stopped||ended;
  active.ended=ended;
  const at=sync.record(viewer,{id:file.id,position,duration:media.duration,ended,stopped,timing,movieRun:active.movieRun});
  savePosition(file.id,ended?0:position,media.duration,ended,viewer,at);
  return;
 }
 const heartbeat=!ended&&!stopped&&!leaving;
 const body = {id:file.id,position,duration:media.duration,ended,stopped,heartbeat};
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
 checkpoint(active?.android?.ended||video.ended,true);
 if(active?.android)native.stop();
 active?.stopAudio?.();
 clearTimeout(active?.waiting);
 if(active?.stream)closeStream(active);
 if(active?.localURL)URL.revokeObjectURL(active.localURL);
 active?.hideImages?.();
 player.imageSubtitles(false);
 if(active?.subtitleURL)URL.revokeObjectURL(active.subtitleURL);
 active = undefined;
 video.pause();
 video.replaceChildren();
 subtitles.replaceChildren();
 $('subtitle-picker').hidden=true;
 $('audio-picker').hidden=true;
 $('play-audio').onchange=null;
 delete $('play-audio').dataset.hint;
 $('quality-picker').hidden=true;
 $('stream-info').textContent='';
 $('quality-label').textContent=qualityName(settings.quality);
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
 const mode=active.offline?(exportableQuality(active.file.quality)?qualityName(active.file.quality)+' download':'Downloaded'):
  rtxQuality(active.quality)?'RTX · HDR10':hdrQuality(active.quality)?'HDR10':active.stream?'Stream':active.fullCopy?'Prepared MP4':'Original file';
 $('stream-info').textContent=[mode,video.videoWidth+' × '+video.videoHeight,active.stream?.audioLabel].filter(Boolean).join(' · ');
}
video.addEventListener('resize',showResolution);

async function changePlayback(playback,options={}){
 const {file}=playback;
 // A new stream (including image subtitles) needs the newly selected audio.
 if(playback.audioSave){
  await playback.audioSave;
  if(active!==playback)return;
 }
 const choices=playback.audioSave?undefined:playback.choices;
 const subtitle=playback.followAudio?undefined:playback.subtitle;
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
 if(hdrQuality(playback.quality)){
  const button=element('button','Switch to Auto','secondary');
  button.onclick=()=>switchToAuto(playback);
  $('player-actions').append(button);
 }
 if(subtitle?.overlay){
  const button=element('button','Play without subtitles','secondary');
  button.onclick=()=>play(file,{position:playbackPosition(playback),subtitle:null});
  $('player-actions').append(button);
 }
}

function switchToAuto(playback){
 settings.quality='auto';
 void changePlayback(playback,{managed:false,paused:false});
}

function streamFailed(playback){
 if(active!==playback||playback.interrupted)return;
 playback.interrupted=true;
 if(!playback.managed&&playback.stream&&canRetryManaged(video,playback.stream)){
  void changePlayback(playback,{prepare:true,managed:true,uhd:false,stereo:playback.stereo});
  return;
 }
 if(playback.stream?.copyAudio){
  // Some browsers advertise a Dolby codec but reject it alongside HEVC.
  void changePlayback(playback,{prepare:true,managed:false,stereo:true});
  return;
 }
 if(playback.quality==='auto'&&playback.stream?.variants.some(v=>v.height>1080)){
  void changePlayback(playback,{prepare:true,uhd:false});
  return;
 }
 playback.resume=playbackPosition(playback);
 video.pause();
 closeStream(playback);
 $('preparing').hidden=true;
 $('player-status').textContent=rtxQuality(playback.quality)?'RTX streaming stopped. Check the PC’s RTX encoder and this browser’s HEVC support.':
  hdrQuality(playback.quality)?'HDR10 streaming stopped. This browser may not support 10-bit HEVC.':
  'Streaming stopped. You can prepare a full MP4 copy.';
 offerFullCopy(playback);
}

function watchBuffer(playback){
 if(playback.offline)return;
 clearTimeout(playback.waiting);
 // Auto initially keeps compatible files untouched. If direct playback
 // stalls on a slow connection, resume via the adaptive stream instead.
 if(!playback.stream){
  if(!playback.prepare&&playback.quality==='auto'&&conversion&&canStream(video)){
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
 subtitles.dataset.hint=!active.offline&&active.choices.tracks.some(t=>t.overlay)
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
function appendSubtitle(playback,{id,label,language},src){
 const node=element('track');
 node.dataset.id=id;
 node.kind='subtitles';
 node.label=label;
 node.srclang=language;
 node.src=src;
 node.oncuechange=player.placeCaptions;
 node.onload=node.onerror=()=>{if(active===playback)syncSubtitles();};
 video.append(node);
 node.track.mode=playback.subtitle?.id===id?'showing':'disabled';
}

// Mount just the selected local track. Some mobile browsers auto-enable
// the first track as well when several are added after playback starts.
function selectSavedSubtitle(playback,subtitle){
 playback.hideImages?.();
 playback.hideImages=null;
 video.replaceChildren();
 if(playback.subtitleURL)URL.revokeObjectURL(playback.subtitleURL);
 playback.subtitleURL=null;
 playback.subtitle=subtitle;
 player.imageSubtitles(!!subtitle?.overlay);
 if(subtitle?.overlay)playback.hideImages=showSubtitleImages(video,$('subtitle-art'),subtitle);
 else if(subtitle){
  playback.subtitleURL=URL.createObjectURL(subtitle.blob);
  appendSubtitle(playback,subtitle,playback.subtitleURL);
 }
}

function applySubtitle(playback,subtitle){
 if(playback.subtitle===subtitle)return;
 if(playback.offline){
  selectSavedSubtitle(playback,subtitle);
  syncSubtitles();
  return;
 }
 if(playback.subtitle?.overlay||subtitle?.overlay){
  void changePlayback(playback,{subtitle,stream:!playback.fullCopy});
  return;
 }
 for(const node of video.querySelectorAll('track')){
  node.track.mode=node.dataset.id===subtitle?.id?'showing':'disabled';
 }
 syncSubtitles();
}

function followAudio(playback){
 if(!playback.followAudio||!playback.choices||playback.prepare||active!==playback)return;
 // A browser can select a different track from the PC's conversion. Only
 // infer the language from the source when there's just one soundtrack.
 const {tracks,audioCount,audioLanguage}=playback.choices;
 const spoken=playback.audioLanguage??playback.file.audioLanguage??(audioCount===1?audioLanguage:null);
 applySubtitle(playback,preferredSubtitle(tracks,'auto',spoken));
}

subtitles.onchange=()=>{
 if(!active?.choices)return;
 active.followAudio=false;
 const subtitle=active.choices.tracks.find(t=>t.id===subtitles.value)||null;
 const language=subtitle?languageCode(subtitle.language):'off';
 if(language){
  const track=trackNumber(active.choices.tracks,subtitle);
  if(!active.offline)change(null,{action:'subtitle',id:active.file.id,language,track});
  subtitlePrefs.choose(active.viewer,active.file,language,active.offline?null:saveQueue,track);
 }
 applySubtitle(active,subtitle);
};

function filterPlayerQualities(playback){
 const choices=playback.choices||{};
 const menu=$('play-quality');
 for(const option of menu.options){
  const q=option.value;
  if(hdrQuality(q))option.disabled=option.hidden=!(q==='rtx'?choices.rtx:q==='rtx-1080'?choices.rtx1080:choices.hdr);
 }
 if(playback.quality)menu.value=playback.quality;
}
async function loadSubtitles(playback){
 const base='/subtitles/'+playback.file.id;
 const status=$('subtitle-status');
 status.textContent='Checking for subtitles…';
 try{
  playback.choices??=playback.offline?await localSubtitles(playback.file.id):await api(base,{viewer:playback.viewer});
  if(active!==playback)return;
  const {tracks,hasImages,audioLanguage,audioIndex}=playback.choices;
  if(!playback.offline)filterPlayerQualities(playback);
  const options=!playback.offline&&conversion?audioOptions(playback.choices):[];
  if(options.length>1){
   const audio=$('play-audio');
   audio.replaceChildren(...options.map(({name,index})=>new Option(name,index)));
   audio.value=playback.audioIndex??audioIndex??options.find(o=>o.language===(playback.audioLanguage||audioLanguage))?.index??'';
   audio.onchange=()=>{
    if(active!==playback)return;
    const {language,track}=options[audio.selectedIndex];
    change(null,{action:'audio',id:playback.file.id,language,track});
    playback.audioSave=saveQueue;
    void changePlayback(playback,{prepare:true});
   };
   $('audio-picker').hidden=false;
  }
  status.textContent='';
  if(!tracks.length){
   if(hasImages)status.textContent='These subtitle images aren’t supported. Add a matching SRT or VTT file.';
   return;
  }
  subtitles.replaceChildren(new Option('Off',''));
  for(const track of tracks){
   subtitles.append(new Option(track.label,track.id));
   if(!playback.offline&&!track.overlay&&!playback.subtitle?.overlay)appendSubtitle(playback,track,base+'/'+track.id+'.vtt');
  }
  if(playback.offline&&!playback.followAudio)selectSavedSubtitle(playback,preferredSubtitle(tracks,playback.subtitleLanguage,null,playback.subtitleTrack));
  $('subtitle-picker').hidden=false;
  syncSubtitles();
  followAudio(playback);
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

async function playAndroid(playback,stereo){
 const {file,viewer}=playback;
 playback.android={};
 playback.offline=!!file.offline;
 const next=file.kind==='series'&&nextEpisode(openedFiles,file);
 const restart=(position,retry=false)=>play(file,{position,stereo:retry});
 try{
  const choices=playback.offline?file:conversion?await api('/subtitles/'+file.id,{viewer}):{};
  if(active!==playback||!detail.open)return;
  const quality=playback.offline?file.quality:native.quality(conversion?settings.quality:'original',choices,playbackQuality);
  const subtitle=preferredSubtitle(choices.tracks||[],playback.subtitleLanguage,choices.audioLanguage,playback.subtitleTrack);
  let token;
  if(!playback.offline&&conversion&&(quality!=='original'||subtitle?.overlay)){
   const result=await api('/stream/'+file.id,{viewer,body:{resume:playback.resume,quality,uhd:true,
    supportedAudio:stereo?[]:native.audio,subtitle:subtitle?.overlay?subtitle.id:undefined}});
   playback.stream=result.stream;
   if(active!==playback||!detail.open){closeStream(playback);return;}
   token=result.stream.token;
  }
  const audios=playback.offline||quality==='original'?[]:audioOptions(choices);
  native.play({id:file.id,title:file.title,episode:file.kind==='series'?label(file):'',next:!!next,offline:playback.offline,
   token,resume:playback.resume,quality,tracks:choices.tracks||[],subtitle:subtitle?.id,audios,conversion,
   hdr:!!choices.hdr,rtx:!!choices.rtx,rtx1080:!!choices.rtx1080,
   captions:document.documentElement.dataset.captions},async event=>{
   if(active!==playback)return;
   const {action,position,duration,ended,value}=event;
   if(duration>0){
    playback.started=true;
    playback.android={duration,currentTime:position,ended};
    checkpoint(ended,action==='close'||action==='next');
   }
   if(action==='close'){
    if(directPlay)detail.close();
    else $('back-to-episodes').click();
   }else if(action==='next'&&next)void play(next);
   else if(action==='quality'){settings.quality=value;void restart(position);}
   else if(action==='stereo')void restart(position,true);
   else if(action==='audio'&&audios[value]){
    const {language,track}=audios[value];
    change(null,{action:'audio',id:file.id,language,track});
    await saveQueue;
    if(active===playback)void restart(position);
   }
  });
 }catch(error){
  if(active!==playback)return;
  if(error.status===401)return handleError(error);
  notify('Couldn’t start this video. Check your PC and playback quality.');
  if(directPlay)detail.close();else $('back-to-episodes').click();
 }
}

async function play(file,{
 prepare=conversion&&file.prepareFirst,
 hevc=!!video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"'),
 stream=true,position,subtitle,choices,paused=false,managed=false,stereo=false,uhd=!managed&&canStreamUHD(video),
}={}){
 stopVideo();
 $('toast').hidden=true;
 const entry = history.positions?.[file.id];
 const playback = active = {file,viewer:profile.value,resume:position??(entry?.inProgress?entry.position:0),started:false,choices,paused,managed,stereo};
 playback.subtitleLanguage=subtitlePrefs.language(playback.viewer,file,history.states,settings.language);
 playback.subtitleTrack=subtitlePrefs.track(playback.viewer,file,history.states,playback.subtitleLanguage);
 playback.followAudio=subtitle===undefined&&playback.subtitleLanguage==='auto';
 if(native){
  if(file.offline)playback.resume=position??savedPosition(file.id,playback.viewer);
  return playAndroid(playback,stereo);
 }
 episodes.clear();
 $('files').hidden=true;
 season.hidden=true;
 $('player').hidden=false;
 player.start();
 $('back-to-episodes').setAttribute('aria-label',backToLibrary()?(file.offline?'Back to downloads':'Back to library'):file.kind==='series'?'Back to episodes':'Back to movie');
 $('playing-title').textContent=file.title;
 $('episode-info').textContent=file.kind==='series'?label(file):file.edition||file.year||'';
 const next=file.kind==='series'&&nextEpisode(openedFiles,file);
 $('next-episode').hidden=!next||!(next.playable||conversion);
 const chooseEpisode=choice=>{
  season.value=seasonKey(choice);
  void play(choice);
 };
 player.episodes(openedFiles,file,conversion,label,chooseEpisode);
 $('next-episode').onclick=()=>{if(next)chooseEpisode(next);};
 detail.scrollTop=0;
 $('playing-title').focus({preventScroll:true});
 if(file.offline){
  playback.offline=true;
  playback.resume=position??savedPosition(file.id,playback.viewer);
  $('player-status').textContent='Opening download…';
  try{
   const local=await readDownload(await downloadFolder(),file.id);
   if(active!==playback||!detail.open)return;
   video.src=playback.localURL=URL.createObjectURL(local.video);
   video.hidden=false;
   void startVideo(playback);
   void loadSubtitles(playback);
  }catch{
   if(active===playback)$('player-status').textContent='This download is unavailable. Download it again at home.';
  }
  return;
 }
 let quality=conversion?settings.quality:'original';
 // An HDR preference is per viewer. Apply it only to an eligible title.
 if(hdrQuality(quality)){
  $('player-status').textContent='Checking HDR format…';
  try{
   playback.choices??=await api('/subtitles/'+file.id,{viewer:playback.viewer});
   quality=playbackQuality(quality,playback.choices);
  }catch(error){
   if(error.status===401){handleError(error);return;}
  }
  if(active!==playback||!detail.open)return;
 }
 playback.quality=quality;
 filterPlayerQualities(playback);
 $('quality-label').textContent=qualityName(quality);
 if(conversion&&!video.audioTracks&&history.states?.[file.groupId]?.audioLanguage)prepare=true;
 const fixed=quality!=='original'&&quality!=='auto';
 const direct=!prepare;
 if(conversion&&(fixed||(quality==='auto'&&navigator.connection?.saveData)))prepare=true;
 // Image subtitles must be selected before FFmpeg starts the conversion.
 if(subtitle===undefined&&playback.subtitleLanguage!=='off'&&(prepare||!playback.followAudio)){
  $('player-status').textContent='Checking for subtitles…';
  try{
   playback.choices??=await api('/subtitles/'+file.id,{viewer:playback.viewer});
   subtitle=preferredSubtitle(playback.choices.tracks,playback.subtitleLanguage,playback.choices.audioLanguage,playback.subtitleTrack);
  }catch(error){
   if(error.status===401){handleError(error);return;}
  }
  if(active!==playback||!detail.open)return;
 }
 const overlay=subtitle?.overlay?subtitle.id:undefined;
 if(overlay)prepare=true;
 playback.prepare=prepare;
 playback.subtitle=subtitle;
 video.preload=paused?'auto':'metadata';
 if(prepare&&stream&&canStream(video)){
  $('preparing').hidden=false;
  $('player-status').textContent=rtxQuality(quality)?'Starting RTX Super Resolution and HDR…':managed?'Starting compatibility stream…':'Starting stream…';
  try{
   const result=await api('/stream/'+file.id,{viewer:playback.viewer,body:{resume:playback.resume,subtitle:overlay,quality,uhd,
    supportedAudio:hdrQuality(quality)?stereo?[]:supportedStreamAudio(video):undefined,direct:direct&&fixed&&!overlay}});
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
   if(managed||hdrQuality(quality)){streamFailed(playback);return;}
   closeStream(playback);
  }
 }
 if(prepare&&stream&&hdrQuality(quality)){streamFailed(playback);return;}
 if(prepare){
  playback.fullCopy=true;
  $('preparing').hidden=false;
  $('player-status').textContent = 'Preparing this video. Large files may take a few minutes.';
  try{
   let retry = true;
   while(active===playback && detail.open){
    const {state,copyHEVC} = await api('/video/'+file.id,{viewer:playback.viewer,body:{retry,hevc,subtitle:overlay,quality,
     supportedAudio:hdrQuality(quality)?supportedAudio():undefined}});
    retry = false;
    if(active!==playback || !detail.open)return;
    if(state==='ready'){playback.copyHEVC=copyHEVC;break;}
    if(state==='failed'&&copyHEVC&&!hdrQuality(quality))return play(file,{prepare,hevc:false,stream:false,position:playback.resume,subtitle,paused});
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

function offlineAudio(playback,tracks,index){
 const audio=$('play-audio');
 audio.dataset.hint='Choose a track from the saved file. This only changes the current playback.';
 audio.replaceChildren(...tracks.map((track,i)=>{
  const code=languageCode(track.language);
  return new Option([i+1,code&&languageName(code),track.label].filter(Boolean).join(' · '),i);
 }));
 audio.selectedIndex=index;
 audio.onchange=()=>{
  if(active!==playback)return;
  const selected=tracks[audio.selectedIndex];
  selected.enabled=true;
  for(const track of tracks)if(track!==selected)track.enabled=false;
  playback.audioLanguage=languageCode(selected.language);
  followAudio(playback);
 };
 $('audio-picker').hidden=false;
}

video.addEventListener('loadedmetadata',()=>{
 if(active&&!active.prepare){
  const playback=active,{file}=playback;
  playback.stopAudio?.();
  playback.stopAudio=selectAudio(video.audioTracks,file.originalLanguage,history.states?.[file.groupId]?.audioLanguage,(language,track)=>{
   if(active!==playback)return;
   if(!playback.offline){
    change(null,{action:'audio',id:file.id,language,track});
    playback.audioSave=saveQueue;
   }
   playback.audioLanguage=language;
   followAudio(playback);
  },savedTrack(history.states,file,'audio'));
  const tracks=Array.from(video.audioTracks||[]);
  const index=tracks.findIndex(track=>track.enabled);
  if(index>=0)playback.audioIndex=index;
  if(playback.offline&&tracks.length>1)offlineAudio(playback,tracks,index);
  playback.audioLanguage=languageCode(tracks[index]?.language);
  followAudio(playback);
 }
 showResolution();
 $('preparing').hidden=true;
 if(active?.resume && active.resume<video.duration)video.currentTime=active.resume;
 if(active?.paused)$('player-status').textContent='';
});
video.addEventListener('playing',()=>{
 if(!active||active.interrupted)return;
 clearTimeout(active.waiting);
 if(active.offline&&(!active.started||active.ended)){
  active.previous=active.timing=undefined;
  if(active.file.kind==='movie')active.movieRun=Date.now();
  active.ended=false;
 }
 active.started=true;
 checkpoint();
 $('player-status').textContent='';
 $('player-actions').replaceChildren();
});
video.addEventListener('waiting',()=>{if(active)watchBuffer(active);});
// Pausing in the credits saves progress without ending a movie or episode.
video.addEventListener('pause',()=>{if(!video.ended)checkpoint();});
video.addEventListener('ended',()=>checkpoint(true));
video.addEventListener('error',()=>{
 if(!active||active.interrupted)return;
 if(active.stream){streamFailed(active);return;}
 const status=$('player-status');
 if(active.offline){
  const {file}=active;
  if(exportableQuality(file.quality)){
   status.textContent='This browser couldn’t play the saved format. Save a copy to open in a compatible video player.';
   showAction('Save to Files',()=>downloads.saveToFiles(file));
  }else status.textContent='This download could not play. Download it again at home.';
  return;
 }
 const {file,prepare,subtitle}=active;
 const position=playbackPosition(active);
 if(!prepare&&conversion&&active.quality==='auto'){
  void changePlayback(active,{prepare:true,paused:false});
  return;
 }
 status.textContent = 'This video could not play. Check that the media drive is connected.';
 if(subtitle?.overlay){
  showAction('Play without subtitles',()=>play(file,{subtitle:null,position}));
 }else if(hdrQuality(active.quality)){
  status.textContent='This browser couldn’t play the HDR10 copy.';
  showAction('Switch to Auto',()=>switchToAuto(active));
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
document.addEventListener('visibilitychange',()=>{if(document.hidden&&!active?.android)checkpoint(video.ended);});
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
 episodes.render(files,titleHistory(),!files[0].offline&&conversion);
 if(detail.open&&selected)episodes.focus(selected);
}

season.onchange=()=>{
 showEpisodes();
 $('files').scrollIntoView({block:'start'});
};

// A recommendation may lead from a movie to a series or vice versa.
// Keep one dialog and restore the version, season and row on Back.
const trail=[];
function openRelated(files){
 trail.push({files:openedFiles,choice:movies.choice,season:season.value,top:details.scrollTop,
  related:$('related-movies').scrollLeft,suggestions:$('suggestion-cards').scrollLeft});
 openGroup(files,null,{});
}
$('previous-movie').onclick=()=>{
 const previous=trail.pop();
 if(previous)openGroup(previous.files,null,previous);
};
function openGroup(files,file,restore){
 if(!files.length||($('library').hidden&&!files[0].offline)||detail.open&&!restore)return;
 if(restore){movies.clear();episodes.clear();}
 $('previous-movie').hidden=!trail.length;
 openedFiles=files;
 directPlay=!!file;
 const offline=!!files[0].offline,latest=titleHistory();
 detail.classList.toggle('offline',offline);
 $('saved-file-info').hidden=$('remove-saved').hidden=!offline;
 $('download-title').hidden=offline||!downloads;
 const series=files[0].kind==='series';
 detail.classList.toggle('series',series);
 $('season-bar').hidden=!series;
 $('title').textContent=files[0].title;
 $('files').hidden=!series;
 $('synopsis').textContent='';
 $('director').replaceChildren();
 $('related').hidden=true;
 let selected;
 if(series){
  selected=file||playbackTarget({kind:'series',files},latest,!offline&&conversion)?.file;
  const seasons=[...new Set(files.map(seasonKey))];
  season.replaceChildren(...seasons.map(key=>new Option(key===''?'Other episodes':key==='0'?'Specials':'Season '+key,key)));
  season.value=restore?.season??seasonKey(selected||files.find(f=>f.season>0)||files[0]);
  if(!file){
   showTitle(files);
   episodes.banner(files);
   showEpisodes();
  }
 }else if(!file)movies.render(files,offline?[]:groups,latest,!offline&&conversion,restore?.choice);
 if(!detail.open)detail.showModal();
 else $(trail.length?'previous-movie':'close').focus({preventScroll:true});
 details.scrollTop=restore?.top||0;
 if(restore?.files){
  $('related-movies').scrollLeft=restore.related;
  $('suggestion-cards').scrollLeft=restore.suggestions;
 }else if(selected&&!file)episodes.focus(selected);
 if(file)void play(file);
}

function backToLibrary(){return directPlay;}

$('close').onclick=()=>detail.close();
$('back-to-episodes').onclick=()=>{
 if(backToLibrary())return detail.close();
 const file=active.file;
 const complete=finished({completed:video.ended,position:video.currentTime,duration:video.duration});
 leavePlayer();
 if(file.kind==='series'){
  const target=complete&&nextEpisode(openedFiles,file)||file;
  season.value=seasonKey(target);
  showEpisodes(target);
 }else{
  if(file.offline)movies.update(titleHistory());
  $('play-movie').focus({preventScroll:true});
 }
 if(file.offline)titleActions();
};
detail.addEventListener('cancel',event=>{
 if(!event.defaultPrevented&&active){event.preventDefault();$('back-to-episodes').click();}
 else if(!event.defaultPrevented&&trail.length){event.preventDefault();$('previous-movie').click();}
});
detail.addEventListener('close',()=>{
 trail.length=0;
 $('toast').hidden=true;
 episodes.clear();
 movies.clear();
 leavePlayer();
 openedFiles=undefined;
 downloads?.refresh();
 sync?.wake();
 renderPrompts();
});

// A phone can open the catalogue while the PC is fetching new surnames.
// Refresh just the labels without restarting playback or switching views.
async function refreshFamilies(current){
 while(current===library){
  await new Promise(resolve=>setTimeout(resolve,3000));
  if(current!==library)return;
  const result=await api('/api/director-families');
  if(current!==library)return;
  if(JSON.stringify(current.directorFamilies)!==JSON.stringify(result.directorFamilies)){
   current.directorFamilies=result.directorFamilies;
   browse.refreshFamilies(current);
  }
  if(!result.familyLookupPending)return;
 }
}

let connecting=false;
async function start(){
 if(connecting)return;
 if(downloads&&!navigator.onLine){
  $('status').textContent='Connect to home Wi-Fi to browse your PC library.';
  $('reconnect').hidden=false;
  downloads.show();
  return;
 }
 connecting=true;
 try{
  const {items,browse:metadata,profiles,conversion:canConvert,rtx:canEnhance,serverTime}=await api('/api/catalogue');
  catalogue=items;
  conversion=canConvert;
  rtx=canEnhance;
  void downloads?.restore(items);
  library=phoneLibrary(items,metadata);
  if(metadata?.familyLookupPending)refreshFamilies(library).catch(()=>{});
  groups=library.groups.map(group=>group.files);
  people=profiles;
  let saved;
  try{
   const id=localStorage.getItem('lunaflix-phone-profile');
   saved=people.find(p=>p.id===id);
  }catch{}
  selectViewer(saved||people[0],serverTime);
  sync?.wake();
  $('login')?.remove();
  $('offline-library').hidden=true;
  $('status').textContent = '';
  $('library').hidden = profile.hidden = $('open-settings').hidden = false;
  downloads?.connection();
  switchViewer();
  if(!saved&&people.length>1&&$('downloads').hidden)openViewers();
 }catch(error){
  handleError(error);
  if(downloads&&error.status!==401)downloads.show();
 }finally{connecting=false;}
}

function showLogin(){
 if($('login'))return;
 const form=element('form'),label=element('label','Phone access code'),input=element('input');
 form.id='login';
 label.htmlFor=input.id='password';
 input.type='password';
 input.required=true;
 input.autocomplete='current-password';
 form.append(element('h2','Welcome back'),element('p','Find your code in Settings → Phone access on your PC.'),label,input,element('button','Unlock library'));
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
void start();
