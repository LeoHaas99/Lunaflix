const url=new URL(location.href);
const launcher=url.searchParams.get('launcher');
export const roomKey=launcher==='moonlight'?url.hash.slice(1):'';

export function connectDualTV(post,toast){
 const panel=document.querySelector('#dualTV'),button=document.querySelector('#dualToggle');
 if(launcher==='moonlight'){
  // This WebView never accepts local clicks, keys or gamepads. Only the
  // native window can deliver the reserved Moonlight navigation messages.
  document.documentElement.dataset.moonlight='true';
  window.addEventListener('keydown',e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation();}},true);
  window.chrome?.webview?.addEventListener('message',e=>{
   window.dispatchEvent(new CustomEvent('lunaflix-direction',{detail:e.data}));
  });
 }
 if(launcher!=='desktop'){panel.hidden=true;return;}
 const status=document.querySelector('#dualStatus'),priority=document.querySelector('#preferLocalRtx');
 const calibration=document.querySelector('#dualCalibration');
 const hdrProfile=document.querySelector('#dualHdrProfile');
 const dialog=document.querySelector('#settingsDialog'),controls=document.querySelector('#dualControls');
 const toggle=document.querySelector('#dualQuickToggle'),details=document.querySelector('#dualQuickStatus');
 const icons={off:'circle-minus',pending:'jobs',ready:'circle-check',connected:'cast',calibration:'monitor',error:'alert'};
 let state,busy=false,request=0,remote=false;
 function indicator(kind,description){
  const title='Dual TV '+description+' · Open settings';
  if(details.title===title)return;
  details.title=title;
  details.setAttribute('aria-label',title);
  details.dataset.state=kind;
  details.querySelector('use').setAttribute('href','/icons.svg#'+icons[kind]);
 }
 function disable(value){
  toggle.disabled=button.disabled=priority.disabled=value;
  calibration.disabled=value||state!=='on'||remote;
 }
 function present(data){
  if(data.error&&state==='starting'&&data.state!=='starting'&&!dialog.open)toast(data.error);
  state=data.state;
  remote=data.remote;
  const wait=state==='starting'||state==='stopping';
  const finishing=state==='stopping'&&data.local&&data.error;
  const action={off:'Start Dual TV',starting:'Starting…',on:'End Dual TV',stopping:finishing?'Finishing playback…':'Restoring…'}[state];
  if(toggle.dataset.state!==state||button.textContent!==action){
   button.textContent=action;
   toggle.dataset.state=state;
   toggle.title=wait?'Dual TV · '+action:action;
   toggle.setAttribute('aria-label',toggle.title);
  }
  disable(wait);
  priority.checked=data.preferLocalRtx===true;
  calibration.checked=data.calibrating===true;
  hdrProfile.hidden=!data.hdrProfile;
  if(hdrProfile.textContent!==(data.hdrProfile||''))hdrProfile.textContent=data.hdrProfile||'';
  button.classList.toggle('primary',state==='on');
  button.classList.toggle('secondary',state!=='on');
  const playing=[data.local&&'this LG',data.remote&&'Moonlight'].filter(Boolean);
  const session='4K HDR '+data.rate+' Hz · '+(data.connected?'Moonlight connected':'Waiting for Moonlight')+
   (playing.length?' · Playing on '+playing.join(' and '):'');
  if(data.error)indicator('error',state+' · '+data.error);
  else if(wait)indicator('pending',state+'…');
  else if(data.calibrating)indicator('calibration','· HDR calibration · Windows desktop visible');
  else if(state==='on')indicator(data.connected?'connected':'ready','on · '+session);
  else indicator('off','off');
  const message=finishing?data.error+' Playback can continue on this LG. Normal mode will return when you close the player.':
   data.error||(data.calibrating?'HDR calibration · '+session+'. Move Windows HDR Calibration to the Moonlight display and click it to use the keyboard. When finished, close it and uncheck the box below.':
   state==='off'?'Off · One TV at a time with MPC-BE. Disconnect Moonlight and close MPC-BE before starting.':
   state==='starting'?'Waiting for the LG, audio and Sunshine. Approve the Windows display prompt when it appears. Wait for On before opening Moonlight.':
   state==='stopping'?'Restoring your usual Sunshine session…':
   'On · '+session+(data.connected?'':'. Open Lunaflix TV in Moonlight or choose Continue Streaming to return to the library')+
   '. Leave on to resume at Windows sign-in. To keep it off, close both movies, disconnect Moonlight and choose End Dual TV. Use different profiles for separate watch histories. Move the mouse or press Down here. Use Down on the LG remote in Moonlight. The gear opens audio and subtitles. Back returns to the library.');
  if(status.textContent!==message)status.textContent=message;
 }
 async function refresh(){
  if(busy||document.hidden||(controls.hidden&&!dialog.open))return;
  const id=++request;
  try{
   const response=await fetch('/api/dual-tv',{cache:'no-store'});
   if(!response.ok)throw Error();
   const data=await response.json();
   if(id===request)present(data);
  }catch{
   if(id!==request)return;
   disable(true);
   indicator('error','status unavailable');
   status.textContent='Cannot reach Lunaflix. Retrying…';
  }
 }
 async function change(options){
  if(busy)return;
  ++request;busy=true;disable(true);
  try{
   const data=await post('dual-tv',options);
   busy=false;present(data);
  }catch(e){
   if('preferLocalRtx' in options)priority.checked=!options.preferLocalRtx;
   if('calibrating' in options)calibration.checked=!options.calibrating;
   busy=false;disable(false);status.textContent=e.message;
   if(!dialog.open)toast(e.message);
  }
 }
 toggle.onclick=button.onclick=()=>change({enabled:state==='off'});
 priority.onchange=()=>change({preferLocalRtx:priority.checked});
 calibration.onchange=()=>change({calibrating:calibration.checked});
 function display(){
  controls.hidden=document.documentElement.dataset.screen!=='desktop';
  refresh();
 }
 new MutationObserver(refresh).observe(dialog,{attributes:true,attributeFilter:['open']});
 window.addEventListener('lunaflix-display',display);
 document.addEventListener('visibilitychange',refresh);
 disable(true);
 display();
 setInterval(refresh,1500);
}
