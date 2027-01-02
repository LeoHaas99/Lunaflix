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
  capacity:()=>host.capacity(),
  saved:()=>JSON.parse(host.saved()),
  remove:id=>{if(!host.remove(id))throw Error('Transfer in use');},
  exportFile:id=>host.exportFile(id),
  pick:()=>host.pick(),
  subtitles(id){
   return new Promise((resolve,reject)=>{
    if(!host.subtitles(id))return reject(Error('Download in use'));
    native.synced=(key,result)=>{
     if(key!==id)return;
     delete native.synced;
     if(result)resolve(result);else reject(Error('Subtitle refresh failed'));
    };
   });
  },
  settings(install,help){
   install.textContent='Home PC';
   install.onclick=()=>host.configure();
   help.textContent=location.host+' · Android '+capabilities.version+' · '+(capabilities.hdr?'HDR10 display':'SDR display');
   const notice=document.createElement('div');
   notice.id='android-update';
   notice.hidden=true;
   notice.setAttribute('role','status');
   $('masthead').after(notice);
   const update=button('Check Android updates',()=>check(false));
   update.id='check-android';
   $('update-status').hidden=true;
   async function check(startup){
    if(update.disabled)return;
    update.disabled=true;
    try{
     const res=await fetch('/api/android',{cache:'no-store',signal:AbortSignal.timeout(9000)});
     if(!res.ok)throw Error();
     const info=await res.json();
     if(info.code>capabilities.code){
      const prompt='Lunaflix '+info.version+' is available';
      if(startup){
       notice.replaceChildren(prompt,button('Update',()=>host.update()),button('Later',()=>{notice.hidden=true;}));
       notice.hidden=false;
      }else if(confirm(prompt+'. Download from this PC?'))host.update();
     }else if(!startup)help.textContent='Android '+capabilities.version+' is up to date on this PC.';
    }catch{if(!startup)help.textContent='Couldn’t check for updates. Connect to your home PC and try again.';}
    finally{update.disabled=false;}
   }
   help.after(update);
   if(host.checkOnLaunch())void check(true);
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
    row=document.createElement('div');row.id='usb-progress';
    $('download-queue').before(row);
    if($('downloads').hidden)$('open-downloads').click();
   }
   const title=document.createElement('strong'),info=document.createElement('small');
   title.textContent=event.title||'USB transfer';
   info.textContent=event.error||(event.cancelled?'USB transfer cancelled.':event.status||'Saved to Downloads');
   row.replaceChildren(title,info);
   if(event.percent!=null){
    const bar=document.createElement('progress');
    bar.max=100;bar.value=event.percent;bar.setAttribute('aria-label','USB transfer');
    info.append(' · '+event.percent+'%');row.append(bar);
   }
   if(event.status)row.append(button('Cancel',()=>host.cancel(token)));
   else if(event.saved){row.remove();void native.onImport(event.saved);}
   else row.append(button('Dismiss',()=>row.remove()));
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
   if(!dialog){
    if(!$('downloads').hidden&&!$('library').hidden){
     if(!$('download-search').hidden)$('find-downloads').click();
     else if($('manage-saved').getAttribute('aria-pressed')==='true')$('manage-saved').click();
     else if($('storage-panel').open)$('storage-panel').open=false;
     else $('navigation').querySelector('[data-previous]')?.click();
     return true;
    }
    if(!$('return').hidden&&!$('browse').hidden){$('return').click();return true;}
    if(!$('browse').hidden){$('brand').click();return true;}
    return false;
   }
   if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
   return true;
  }
 };
})();
