const url=new URL(location.href);
const launcher=url.searchParams.get('launcher');
export const roomKey=launcher==='moonlight'?url.hash.slice(1):'';

export function connectDualTV(post){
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
 const status=document.querySelector('#dualStatus');
 let state='off',busy=false,request=0;
 function present(data){
  state=data.state;
  const playing=data.local||data.remote;
  const wait=state==='starting'||state==='stopping';
  button.textContent=state==='starting'?'Starting…':state==='stopping'?'Restoring…':state==='on'?'End Dual TV':'Start Dual TV';
  button.disabled=wait||busy;
  button.classList.toggle('primary',state==='on');
  button.classList.toggle('secondary',state!=='on');
  status.textContent=data.error||(state==='off'?'Off · One TV at a time with MPC-BE. Disconnect Moonlight and close MPC-BE before starting.':
   state==='starting'?'Waiting for the LG, audio and Sunshine. Approve the Windows display prompt when it appears. Wait for On before opening Moonlight.':
   state==='stopping'?'Restoring your usual Sunshine session…':
   'On · 4K HDR '+data.rate+' Hz · '+(data.connected?'Moonlight connected':'Open Lunaflix TV in Moonlight')+
   (playing?' · Playing on '+[data.local&&'this LG',data.remote&&'Moonlight'].filter(Boolean).join(' and '):'')+
   '. Leave on to resume at Windows sign-in. To keep it off, close both movies, disconnect Moonlight and choose End Dual TV. Use different profiles for separate watch histories. Move the mouse or press Down here. Use Down on the LG remote in Moonlight. The gear opens audio and subtitles. Back returns to the library.');
 }
 async function refresh(){
  if(busy||!document.querySelector('#settingsDialog').open)return;
  const id=++request;
  try{
   const response=await fetch('/api/dual-tv',{cache:'no-store'});
   if(!response.ok)throw Error();
   const data=await response.json();
   if(id===request)present(data);
  }catch{if(id===request)status.textContent='Cannot reach Lunaflix. Reopen Settings to try again.';}
 }
 button.onclick=async()=>{
  if(busy)return;
  ++request;busy=true;button.disabled=true;
  try{
   const data=await post('dual-tv',{enabled:state==='off'});
   busy=false;present(data);
  }catch(e){busy=false;button.disabled=false;status.textContent=e.message;}
 };
 new MutationObserver(refresh).observe(document.querySelector('#settingsDialog'),{attributes:true,attributeFilter:['open']});
 setInterval(refresh,1500);
}
