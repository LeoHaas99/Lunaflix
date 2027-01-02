import {glyph} from './avatar-presets.js';
import {watchUpdates} from './updates.js';
import {presets,applyColors,playbackColors,initWordmark} from './theme.js';
import {languageCode,numberedTrack,savedTrack,trackNumber} from './audio.js';
import {rtxQuality} from './phone-formats.js';

export function languageName(code){
 try{return new Intl.DisplayNames(['en'],{type:'language'}).of(code);}catch{return code.toUpperCase();}
}

export function setupInstall(win,button,help){
 if(win.lunaApp)return win.lunaApp.settings(button,help);
 const {navigator}=win;
 if(win.isSecureContext&&/Android/i.test(navigator.userAgent||'')&&win.fetch&&button.ownerDocument){
  const offer=async()=>{
   const response=await win.fetch('/api/android');
   if(!response.ok)return;
   const {version}=await response.json();
   const link=button.ownerDocument.createElement('a');
   link.href='/api/android/apk';
   link.textContent='Download Android app · '+version;
   link.download='Lunaflix.apk';
   help.after(link);
  };
  void offer().catch(()=>{});
 }
 const standalone=win.matchMedia('(display-mode: standalone)');
 const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||
  (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 let prompt;
 function installed(){
  prompt=null;
  button.hidden=true;
  help.textContent='Lunaflix is installed. Use home Wi-Fi to stream or download. Watch saved titles from Downloads anywhere.';
 }
 if(standalone.matches||navigator.standalone)return installed();
 win.addEventListener('appinstalled',installed);
 win.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();
  prompt=event;
  help.textContent='Ready to install. Keep your PC awake and connected to home Wi-Fi.';
 });
 button.onclick=async()=>{
  if(prompt){
   const event=prompt;
   prompt=null;
   try{
    await event.prompt();
    if((await event.userChoice).outcome==='accepted')return;
   }catch{}
  }
  if(!button.hidden)help.textContent=apple
   ?'Open this page in Safari. Tap Share → Add to Home Screen. Turn on Open as Web App if shown, then tap Add.'
   :(win.isSecureContext?'':'For full installation, use the HTTPS address in Phone access. ')+
    'In Chrome, tap ⋮ → Add to Home screen, then Install or Create shortcut.';
 };
}

export function audioOptions({audioLanguages=[],audioTracks=audioLanguages.map(language=>({language}))}){
 const options=[];
 for(const [index,audio] of audioTracks.entries()){
  const {language,label}=audio;
  if(!language)continue;
  const track=trackNumber(audioTracks,audio);
  if(!track&&!audioLanguages.includes(language))continue;
  const name=languageName(language)+(track?' ('+track.number+')'+(label?' · '+label:''):'');
  options.push({index,name,language,track});
 }
 return options;
}

export function preferredSubtitle(tracks,language,audioLanguage,choice){
 if(!language||language==='off')return null;
 if(language==='auto'){
  const audio=languageCode(audioLanguage);
  if(!audio||audio==='en'||audio==='de')return null;
  language='en';
 }
 const matches=tracks.filter(t=>t.language===language);
 const exact=numberedTrack(matches,choice);
 if(exact)return exact;
 const full=matches.filter(t=>!/\bforced\b/i.test(t.label));
 return full.find(t=>!t.overlay)||full[0]||matches[0]||null;
}

// Keep a phone-local choice for downloads. A connected player uses the
// viewer's library history, including changes made on the TV or desktop.
export function subtitlePreferences(){
 const pending=new Map();
 function key(viewer,groupId){
  if(!viewer)try{viewer=localStorage.getItem('lunaflix-phone-profile');}catch{}
  return 'lunaflix-subtitles.'+(viewer||'main')+'.'+groupId;
 }
 return {
  choose(viewer,file,language,saving,track){
   const id=key(viewer,file.groupId);
   try{
    localStorage.setItem(id,language);
    localStorage.setItem(id+'.'+file.id,JSON.stringify({language,track}));
   }catch{}
   if(!saving)return;
   // Next episode can start before the server acknowledges this change.
   const choice={language,track,file:file.id};
   pending.set(id,choice);
   saving.then(()=>{if(pending.get(id)===choice)pending.delete(id);});
  },
  language(viewer,file,states,fallback){
   const id=key(viewer,file.groupId);
   let choice=pending.get(id)?.language;
   if(file.offline)try{choice??=localStorage.getItem(id);}catch{}
   return choice??states?.[file.groupId]?.subtitleLanguage??fallback;
  },
  track(viewer,file,states,language){
   const id=key(viewer,file.groupId),choice=pending.get(id);
   if(choice)return choice.file===file.id?choice.track:undefined;
   if(file.offline){
    try{
     const saved=JSON.parse(localStorage.getItem(id+'.'+file.id));
     if(saved?.language===language)return saved.track;
    }catch{}
    return;
   }
   return savedTrack(states,file,'subtitle');
  },
 };
}

export function phoneSettings(){
 initWordmark();
 const $=id=>document.getElementById(id);
 const root=document.documentElement;
 const settings=$('settings');
 setupInstall(window,$('install-phone'),$('install-help'));
 let watching=false;
 const groups=['themes','posters','captions'];
 const defaults={themes:'abyss',posters:'medium',captions:'medium',language:'auto',quality:'auto'};
 const themes={...presets,black:{name:'Black',bg:'#000000',panel:'#141414',accent:'#ffffff'}};
 for(const [id,theme] of Object.entries(themes)){
  const button=document.createElement('button');
  button.dataset.theme=id;
  button.textContent=theme.name.split(' · ')[0];
  for(const key of ['bg','panel','accent'])button.style.setProperty('--sample-'+key,theme[key]);
  $('themes').append(button);
 }
 const quality=$('quality'),playerQuality=$('play-quality');
 for(const option of quality.options)playerQuality.append(option.cloneNode(true));
 let viewer,key,values={...defaults};
 const value=button=>button.dataset.theme||button.value;
 // Restore appearance and captions even when we launch away from home.
 try{
  const id=localStorage.getItem('lunaflix-phone-profile')||'main';
  const saved=JSON.parse(localStorage.getItem('lunaflix-phone-settings.'+id));
  if(Object.hasOwn(themes,saved?.themes))values.themes=saved.themes;
  if(['small','medium','large'].includes(saved?.posters))values.posters=saved.posters;
  if(typeof saved?.language==='string')values.language=saved.language;
  if(['small','medium','large'].includes(saved?.captions))values.captions=saved.captions;
 }catch{}
 apply();

 function apply(){
  for(const group of groups){
   const buttons=Array.from($(group).children);
   if(!buttons.some(b=>value(b)===values[group]))values[group]=defaults[group];
   for(const button of buttons)button.setAttribute('aria-pressed',String(value(button)===values[group]));
  }
  $('language').value=values.language;
  if($('language').selectedIndex<0)$('language').value=values.language=defaults.language;
  quality.value=values.quality;
  if(quality.selectedIndex<0)quality.value=defaults.quality;
  playerQuality.value=values.quality=quality.value;
  $('quality-note').textContent=values.quality==='auto'
   ?'Uses the original file when possible. Streams adapt to your connection, up to 4K.'
   :values.quality==='original'?'Plays the original file or converts at up to 4K. Needs fast Wi-Fi.'
   :values.quality==='hdr10'?'Streams HDR10 at source resolution over fast Wi-Fi. Keeps Atmos on compatible players. Other titles use Original.'
   :values.quality==='hdr10-1080'?'Streams HDR10 up to 1080p. Keeps Atmos on compatible players. Other titles use regular 1080p.'
   :values.quality==='rtx-1080'?'The PC enhances SDR video with RTX Super Resolution and HDR. Playback stays within 1080p, including HDR10 and compatible Dolby Vision titles.'
   :values.quality==='rtx'?'The PC enhances SDR video with RTX Super Resolution and HDR up to 4K. Starting and seeking can take a few seconds. HDR titles use HDR10 when available.'
   :'Limits playback to '+values.quality+'p. Smaller videos keep their resolution.';
  root.dataset.theme=values.themes;
  const theme=themes[values.themes];
  applyColors(theme);
  for(const [key,color] of Object.entries(playbackColors(theme)))root.style.setProperty('--overlay-'+key,color);
  root.dataset.posters=values.posters;
  root.dataset.captions=values.captions;
  document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue('--bg').trim();
 }
 function save(){
  apply();
  try{
   localStorage.setItem(key,JSON.stringify(values));
   $('settings-note').textContent='Saved on this phone for '+viewer+'.';
  }catch{$('settings-note').textContent='Settings will only last until you reload.';}
 }
 for(const group of groups){
  for(const button of $(group).children)button.onclick=()=>{values[group]=value(button);save();};
 }
 $('language').onchange=()=>{values.language=$('language').value;save();};
 quality.onchange=()=>{values.quality=quality.value;save();};
 $('defaults').onclick=()=>{values={...defaults};save();};
 $('open-settings').append(glyph('settings'));
 $('open-settings').onclick=()=>{settings.showModal();settings.scrollTop=0;};
 $('close-settings').onclick=$('done-settings').onclick=()=>settings.close();
 return {
  load(person,conversion,rtx){
   if(!watching&&!window.lunaApp){watchUpdates();watching=true;}
   $('quality-setting').hidden=!conversion;
   for(const select of [quality,playerQuality]){
    for(const option of select.options)if(rtxQuality(option.value))option.disabled=option.hidden=!rtx;
   }
   viewer=person.name;
   key='lunaflix-phone-settings.'+person.id;
   values={...defaults};
   try{values={...defaults,...JSON.parse(localStorage.getItem(key))};}catch{}
   if(!rtx&&rtxQuality(values.quality))values.quality=values.quality==='rtx-1080'?'1080':'auto';
   $('settings-note').textContent='Changes apply to '+viewer+' on this phone.';
   apply();
  },
  // Older phone settings stored Off as an empty string.
  get language(){return values.language||'off';},
  get quality(){return values.quality;},
  set quality(choice){values.quality=choice;save();},
 };
}
