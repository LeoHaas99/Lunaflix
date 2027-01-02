// This file is part of the signed app. It is never loaded by the browser version.
(() => {
 const host=window.Lunaflix;
 const capabilities=JSON.parse(host.capabilities());
 const $=id=>document.getElementById(id);
 let listener,serial=0;
 function button(label,fn){
  const el=document.createElement('button');
  el.type='button';el.className='secondary';el.textContent=label;el.onclick=fn;
  return el;
 }
 const native=window.lunaApp={
  audio:capabilities.audio,
  free:()=>host.free(),
  saved:()=>JSON.parse(host.saved()),
  remove:id=>{if(!host.remove(id))throw Error('Transfer in use');},
  exportFile:id=>host.exportFile(id),
  pick:()=>host.pick(),
  settings(install,help){
   install.textContent='Home PC';
   install.onclick=()=>host.configure();
   help.textContent=location.host+' · Android '+capabilities.version+' · '+(capabilities.hdr?'HDR10 display':'SDR display');
   const update=button('Check Android updates',async()=>{
    update.disabled=true;
    try{
     const res=await fetch('/api/android');
     if(!res.ok)throw Error();
     const info=await res.json();
     if(info.code>capabilities.code){
      if(confirm('Open Android installer for Lunaflix '+info.version+'?'))host.update();
     }else help.textContent='Android '+capabilities.version+' is up to date on this PC.';
    }catch{help.textContent='No Android update available from this PC.';}
    finally{update.disabled=false;}
   });
   help.after(update);
   const offline=$('download-reconnect');
   offline.after(button('PC',()=>host.configure()));
   const setup=button('Change PC',()=>host.configure());
   $('reconnect').after(setup);
   const connect=()=>{setup.hidden=$('reconnect').hidden&&!$('login');};
   new MutationObserver(connect).observe($('reconnect'),{attributes:true});
   connect();
  },
  quality(preference,choices,fallback){
   if(choices.hdr==='dv5'&&!capabilities.dv&&['original','auto'].includes(preference))
    return capabilities.hdr?'hdr10':'1080';
   if(preference==='auto'&&capabilities.hdr&&choices.hdr)return 'hdr10';
   return fallback(preference,choices);
  },
  usb(token,event){
   if(!native.onImport)return false;
   let row=$('usb-progress');
   if(!row){
    row=document.createElement('p');row.id='usb-progress';
    $('download-queue').before(row);
    if(!$('downloads').open)$('open-downloads').click();
   }
   row.textContent=event.error||(event.cancelled?'USB transfer cancelled.':event.status||'Saved to Downloads');
   if(event.percent!=null)row.append(' · '+event.percent+'% ');
   if(event.status)row.append(button('Cancel',()=>host.cancel(token)));
   if(event.saved)void native.onImport(event.saved);
   return true;
  },
  play(args,fn){
   listener=fn;
   host.play(JSON.stringify({...args,serial:++serial}));
  },
  event(event){if(event.serial===serial)listener?.(event);},
  stop(){listener=null;host.stop();},
  async download(job,signal,report){
   const {offlineMetadata,fetchExtras,saveExtras}=await import('/phone-storage.js');
   const {file,quality,viewer,audio,download}=job;
   const meta=offlineMetadata({...file,quality});
   if(signal.aborted)return;
   host.start(JSON.stringify({file:meta,viewer,audio,download,supportedAudio:native.audio}));
   const abort=()=>host.cancel(download);
   signal.addEventListener('abort',abort,{once:true});
   try{
    for(;;){
     const data=JSON.parse(host.status(download));
     if(data.error)throw Error(data.error);
     if(data.cancelled){job.pcCancelled=!signal.aborted;return;}
     if(data.saved){
      await fetchExtras(file,true).then(saveExtras).catch(()=>{});
      return data.saved;
     }
     report({...data,background:true});
     await new Promise(resolve=>setTimeout(resolve,650));
    }
   }finally{
    signal.removeEventListener('abort',abort);
    host.consumed(download);
   }
  },
  back(){
   const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);
   if(!dialog||dialog.id==='downloads'&&dialog.classList.contains('offline'))return false;
   if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
   return true;
  }
 };
})();
