const $=id=>document.getElementById(id);
const svgNS='http://www.w3.org/2000/svg';
function icon(button,name,label){
 let use=button.querySelector('use');
 if(!use){
  const svg=document.createElementNS(svgNS,'svg');
  svg.setAttribute('aria-hidden','true');
  use=document.createElementNS(svgNS,'use');
  svg.append(use);
  button.prepend(svg);
 }
 use.setAttribute('href','/phone-player.svg?v=2#'+name);
 if(label)button.setAttribute('aria-label',label);
}

export function playbackTime(value){
 const seconds=Math.max(0,Math.floor(value));
 const hours=Math.floor(seconds/3600);
 const minutes=Math.floor(seconds/60)%60;
 const pad=n=>String(n).padStart(2,'0');
 return (hours?hours+':'+pad(minutes):minutes)+':'+pad(seconds%60);
}

export function phonePlayer(play){
 const player=$('player'),video=$('video'),controls=$('player-controls');
 const seek=$('seek'),sheet=$('player-sheet'),toggle=$('play-toggle');
 const wake=$('wake'),black=$('black-screen'),stamp=$('seek-time');
 const episodePicker=$('episode-picker'),season=$('player-season');
 let timer,spinner,scrubbing=false,picker;
 for(const button of player.querySelectorAll('[data-icon]'))icon(button,button.dataset.icon);
 video.controls=false;

 // Native text cues are positioned relative to the video element, including
 // any letterboxing. Fit the element itself to the picture after rotation.
 const moved=new WeakSet();
 const bottom=player.querySelector('.player-bottom');
 function placeCaptions(){
  const track=Array.from(video.textTracks).find(t=>t.mode==='showing');
  if(!track?.activeCues?.length)return;
  const overlap=video.getBoundingClientRect().bottom-bottom.getBoundingClientRect().top;
  const lift=!player.classList.contains('quiet')&&overlap>0;
  const lineHeight={small:22,medium:28,large:37}[document.documentElement.dataset.captions]||28;
  for(const cue of track.activeCues){
   if(cue.line==='auto'&&cue.snapToLines)moved.add(cue);
   if(moved.has(cue))cue.line=lift?-1-Math.ceil(overlap/lineHeight):'auto';
  }
 }
 function fitVideo(){
  if(!video.videoWidth||!player.clientWidth)return;
  const scale=Math.min(player.clientWidth/video.videoWidth,player.clientHeight/video.videoHeight);
  for(const layer of [video,$('subtitle-art')]){
   layer.style.width=Math.round(video.videoWidth*scale)+'px';
   layer.style.height=Math.round(video.videoHeight*scale)+'px';
  }
  placeCaptions();
 }
 new ResizeObserver(fitVideo).observe(player);
 video.addEventListener('resize',fitVideo);
 video.addEventListener('loadedmetadata',fitVideo);
 function hide(){
  player.classList.add('quiet');
  placeCaptions();
 }
 function reveal(){
  clearTimeout(timer);
  if(player.classList.contains('quiet')){
   player.classList.remove('quiet');
   placeCaptions();
  }
  if(!video.paused&&!scrubbing&&sheet.hidden){
   timer=setTimeout(()=>{
   if(!video.paused&&!scrubbing&&sheet.hidden&&!video.seeking&&!$('player-actions').childElementCount){
     hide();
    }
   },3200);
  }
 }
 function clock(){
  const duration=Number.isFinite(video.duration)?video.duration:0;
  seek.disabled=!duration;
  if(!scrubbing){
   seek.max=duration||1;
   seek.value=video.currentTime;
  }
  const position=Number(seek.value);
  let buffered=0;
  for(let i=0;i<video.buffered.length;i++){
   if(video.buffered.start(i)<=position+.1)buffered=video.buffered.end(i);
  }
  const percent=n=>Math.min(100,n/(duration||1)*100)+'%';
  seek.style.setProperty('--played',percent(position));
  seek.style.setProperty('--buffer',percent(buffered));
  const elapsed=playbackTime(position);
  stamp.hidden=!scrubbing;
  stamp.value=elapsed;
  seek.setAttribute('aria-valuetext',elapsed+' of '+playbackTime(duration));
  $('elapsed').textContent=elapsed;
  $('remaining').textContent='−'+playbackTime(duration-position);
 }
 function skip(by){
  if(Number.isFinite(video.duration))video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+by));
  reveal();
 }
 function showState(){
  black.disabled=!video.readyState;
  if(!wake.hidden&&!video.paused)video.pause();
  icon(toggle,video.paused?'play':'pause',video.paused?'Play':'Pause');
  clearTimeout(spinner);
  player.classList.remove('buffering');
  reveal();
 }
 function waiting(){
  clearTimeout(spinner);
  spinner=setTimeout(()=>{
   if(!video.paused&&video.readyState<3)player.classList.add('buffering');
  },400);
 }
 for(const event of ['timeupdate','durationchange','progress','loadedmetadata'])video.addEventListener(event,clock);
 for(const event of ['play','pause','playing','seeked','ended','error','loadedmetadata'])video.addEventListener(event,showState);
 video.addEventListener('waiting',waiting);
 seek.oninput=()=>{scrubbing=true;reveal();clock();};
 seek.onchange=()=>{
  scrubbing=false;
  stamp.hidden=true;
  if(Number.isFinite(video.duration))video.currentTime=Number(seek.value);
  reveal();
 };
 seek.onpointercancel=()=>{scrubbing=false;clock();reveal();};
 $('rewind').onclick=()=>skip(-10);
 $('forward').onclick=()=>skip(10);
 toggle.onclick=()=>{if(video.paused)play();else video.pause();};
 $('sound').onclick=()=>{video.muted=!video.muted;};
 black.onclick=()=>{
  video.pause();
  wake.hidden=false;
  controls.inert=true;
  wake.focus({preventScroll:true});
 };
 function restore(){
  wake.hidden=true;
  controls.inert=false;
  toggle.focus({preventScroll:true});
  reveal();
 }
 wake.onclick=restore;
 wake.onkeydown=event=>{
  event.preventDefault();
  event.stopPropagation();
  restore();
 };
 video.addEventListener('volumechange',()=>icon($('sound'),video.muted?'muted':'sound',video.muted?'Unmute':'Mute'));
 $('speed').onchange=()=>{
  video.defaultPlaybackRate=video.playbackRate=Number($('speed').value);
  $('speed-label').textContent=$('speed').value+'× Speed';
 };

 function closeSheet(){
  if(sheet.hidden)return;
  sheet.hidden=true;
  season.hidden=true;
  controls.inert=false;
  picker.focus({preventScroll:true});
  reveal();
 }
 function openSheet(button,title,hint){
  picker=button;
  $('sheet-title').textContent=title;
  $('sheet-hint').textContent=hint;
  sheet.hidden=false;
  controls.inert=true;
  reveal();
 }
 function focusChoice(){
  const selected=sheet.querySelector('[aria-pressed=true]')||$('sheet-options').querySelector('button:enabled')||$('close-sheet');
  selected.focus({preventScroll:true});
  selected.scrollIntoView({block:'nearest'});
 }
 function options(button,select,title,hint){
  openSheet(button,title,hint);
  $('sheet-options').replaceChildren(...Array.from(select.options).filter(option=>!option.hidden).map(option=>{
   const choice=document.createElement('button');
   choice.setAttribute('aria-pressed',String(option.selected));
   choice.textContent=option.text;
   choice.onclick=()=>{
    closeSheet();
    if(!option.selected||select===$('subtitles')){
     select.value=option.value;
     select.dispatchEvent(new Event('change'));
    }
   };
   return choice;
  }));
  focusChoice();
 }
 function episodes(files,current,conversion,label,choose){
  episodePicker.hidden=current.kind!=='series'||files.length<2;
  episodePicker.onclick=()=>{
   openSheet(episodePicker,'Episodes',current.title);
   const key=file=>String(file.season??'');
   season.replaceChildren(...Array.from($('season').options,o=>new Option(o.text,o.value)));
   season.value=key(current);
   season.hidden=season.options.length<2;
   season.onchange=()=>{
    $('sheet-options').replaceChildren(...files.filter(f=>key(f)===season.value).map(file=>{
     const button=document.createElement('button');
     button.textContent=label(file);
     button.disabled=!file.playable&&!conversion;
     button.setAttribute('aria-pressed',String(file===current));
     button.onclick=()=>{closeSheet();if(file!==current)choose(file);};
     return button;
    }));
    $('sheet-options').scrollTop=0;
   };
   season.onchange();
   focusChoice();
  };
 }
 $('quality-picker').onclick=()=>options($('quality-picker'),$('play-quality'),'Streaming quality',$('quality-note').textContent);
 $('audio-picker').onclick=()=>options($('audio-picker'),$('play-audio'),'Audio track',$('play-audio').dataset.hint||'Changing language reloads playback and saves your choice for this title.');
 $('subtitle-picker').onclick=()=>options($('subtitle-picker'),$('subtitles'),'Subtitles',$('subtitles').dataset.hint);
 $('speed-picker').onclick=()=>options($('speed-picker'),$('speed'),'Playback speed','');
 $('close-sheet').onclick=closeSheet;
 sheet.onclick=event=>{if(event.target===sheet)closeSheet();};
 $('detail').addEventListener('cancel',event=>{
  if(!wake.hidden){event.preventDefault();restore();}
  else if(!sheet.hidden){event.preventDefault();closeSheet();}
 });

 const expand=$('expand');
 const fullscreen=()=>document.fullscreenElement===player;
 const canExpand=document.fullscreenEnabled&&player.requestFullscreen;
 let images=false;
 // A video-only native player cannot display the separate image layer.
 function imageSubtitles(enabled){
  images=enabled;
  expand.hidden=!canExpand&&(images||!video.webkitEnterFullscreen);
 }
 const native=()=>{
  if(!images&&video.webkitEnterFullscreen&&video.readyState)video.webkitEnterFullscreen();
  else expand.hidden=true;
 };
 imageSubtitles(false);
 expand.onclick=async()=>{
  if(fullscreen())await document.exitFullscreen();
  else if(canExpand){
   try{await player.requestFullscreen();}catch{native();}
  }else native();
 };
 document.addEventListener('fullscreenchange',()=>{
  icon(expand,fullscreen()?'shrink':'expand',fullscreen()?'Exit full screen':'Full screen');
  reveal();
 });
 player.addEventListener('click',event=>{
  if(event.target!==video&&event.target!==player)return;
  if(player.classList.contains('quiet'))reveal();
  else if(!video.hidden&&!$('player-status').textContent)hide();
 });
 controls.addEventListener('click',reveal);
 controls.addEventListener('focusin',reveal);
 player.addEventListener('pointermove',event=>{if(event.pointerType==='mouse')reveal();});
 player.addEventListener('keydown',event=>{
  if(!sheet.hidden)return;
  reveal();
  if(event.target===seek)return;
  if(event.key==='ArrowLeft')skip(-10);
  else if(event.key==='ArrowRight')skip(10);
  else if(event.key===' '&&!event.target.closest('button'))toggle.click();
  else return;
  event.preventDefault();
 });
 return {
  placeCaptions,episodes,imageSubtitles,
  start(){
   scrubbing=false;
   closeSheet();
   showState();
   clock();
  },
  leave(){
   wake.hidden=true;
   controls.inert=false;
   episodePicker.onclick=null;
   closeSheet();
   clearTimeout(timer);
   clearTimeout(spinner);
   if(fullscreen())void document.exitFullscreen();
  },
 };
}
