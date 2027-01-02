import {glyph} from './avatar-presets.js';
import {searchKey} from './search.js';

const node=(tag,cls,text)=>{
 const el=document.createElement(tag);
 if(cls)el.className=cls;
 if(text!=null)el.textContent=text;
 return el;
};
const join=parts=>parts.filter(Boolean).join(' · ');
const count=(n,word)=>n+' '+word+(n===1?'':'s');
const bytes=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.ceil(n/1e6)+' MB';
const order=(a,b)=>a.title.localeCompare(b.title,undefined,{numeric:true,sensitivity:'base'});
const episode=f=>'S'+(f.season??'–')+' E'+(f.episode??'–');
const key=val=>searchKey(String(val||'')).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const edition=f=>f.edition||f.formatLabel||'Original version';
const fileLabel=f=>join([f.kind==='series'?join([episode(f),f.episodeTitle]):edition(f),bytes(f.size)]);

// Group before filtering so even very long series occupy only one spot.
// The already-loaded desktop catalogue supplies the same artwork and titles.
export function transferGroups({items,artwork={},playback={}}){
 const titles=new Map();
 for(const file of items){
  const {title,kind,groupId:id,year}=file;
  if(!titles.has(id)){
   const art=artwork[id]||{};
   titles.set(id,{title,id,kind,year:art.releaseDate?.slice(0,4)||year,poster:art.poster,backdrop:art.backdrop,
    files:[],recent:0,terms:key(join([title,art.title,year,art.releaseDate?.slice(0,4),file.collection]))});
  }
  const group=titles.get(id);
  group.recent=Math.max(group.recent,file.addedAt||file.mtimeMs||0);
  const position=playback.positions?.[file.id];
  if(position?.inProgress&&(!group.resume||position.rank<group.resume.rank))group.resume={id:file.id,rank:position.rank};
  group.files.push(file);
 }
 for(const group of titles.values()){
  group.files.sort((a,b)=>(a.season??Infinity)-(b.season??Infinity)||(a.episode??Infinity)-(b.episode??Infinity)||b.size-a.size);
  group.search=group.files.map(f=>key(join([f.episodeTitle,f.edition,f.formatLabel])));
 }
 return [...titles.values()];
}

export function transferSearch(groups,query='',kind='',sort='recent'){
 const words=key(query).split(' ').filter(Boolean);
 const code=/\bs0*(\d+)\s*e0*(\d+)\b/i.exec(query);
 const terms=code?key(query.replace(code[0],'')).split(' ').filter(Boolean):words;
 const results=[];
 for(const g of groups){
  if(kind&&g.kind!==kind||sort==='resume'&&!g.resume)continue;
  const extras=terms.filter(w=>!g.terms.includes(w));
  let match;
  if(code||extras.length){
   const index=g.files.findIndex((f,i)=>(!code||f.kind==='series'&&f.season===+code[1]&&f.episode===+code[2])&&
    extras.every(w=>g.search[i].includes(w)));
   if(index<0)continue;
   match=g.files[index];
  }
  results.push({group:g,match});
 }
 const score=g=>g.terms===terms.join(' ')?2:g.terms.startsWith(terms.join(' '))?1:0;
 return results.sort(({group:a},{group:b})=>score(b)-score(a)||
  (sort==='recent'?b.recent-a.recent:sort==='resume'?a.resume.rank-b.resume.rank:0)||order(a,b));
}

const qualityNames={
 original:['Original','All tracks'],hdr10:['HDR10','Full resolution'],'hdr10-1080':['HDR10','1080p'],
 rtx:['RTX HDR','Up to 4K'],'rtx-1080':['RTX HDR','1080p'],1080:['High','1080p'],720:['Standard','720p'],480:['Compact','480p']
};
export function qualityChoices(result,size){
 const sizes={...result.estimates,original:size};
 const modes=['original',...(result.hdr?['hdr10','hdr10-1080']:[]),
  ...(result.rtx?['rtx']:[]),...(result.rtx1080?['rtx-1080']:[]),...['1080','720','480'].filter(q=>q in sizes)];
 return modes.map(value=>({value,label:qualityNames[value][0],detail:qualityNames[value][1],
  ready:value===result.ready,size:sizes[value]}));
}

export function usbPicker({dialog,library,post,refresh}){
 const $=s=>dialog.querySelector(s);
 const request=(action,body={})=>post('phone-downloads/usb',{action,...body});
 const heading=$('.panel-heading');
 const tabs=node('div','usb-tabs');
 tabs.innerHTML='<button type="button">Send via USB-C</button><button type="button">Activity <span></span></button>';
 const [browse,activity]=tabs.children;
 const panel=node('section','usb-picker');
 panel.innerHTML=`
  <div class="usb-catalog">
   <div class="usb-search"><input type="search" placeholder="Search movies, shows or episodes" aria-label="Search movies, shows or episodes" autocomplete="off" spellcheck="false"></div>
   <div class="usb-filters">
    <button value="">All</button><button value="movie">Movies</button><button value="series">TV shows</button>
    <select aria-label="Sort library"><option value="recent">Recently added</option><option value="resume">In progress</option><option value="az">Title A–Z</option></select>
   </div>
   <div class="usb-scroll">
    <div class="usb-grid" role="group" aria-label="Choose a title"></div>
    <button class="usb-more secondary">Show more</button>
    <div class="usb-empty" hidden><strong>No matches</strong><p>Try another title or episode.</p><button class="secondary">Clear filters</button></div>
   </div>
  </div>
  <aside class="usb-side">
   <div class="usb-device"><select aria-label="Android device" name="device"></select><button type="button" aria-label="Refresh devices" title="Refresh devices"></button></div>
   <div class="usb-body">
    <p class="usb-help"></p>
    <div class="usb-pick">
     <div class="usb-scene"><div><strong></strong><p></p></div></div>
     <div class="usb-specific">
      <div class="usb-version"><select aria-label="Movie version" name="version"></select></div>
      <div class="usb-episodes"><select aria-label="Choose season" name="season"></select><div class="usb-numbers" role="group" aria-label="Choose episode"></div><p></p></div>
      <label class="usb-sound" hidden>Audio<select name="audio"></select></label>
      <fieldset class="usb-quality"><legend>Mobile quality</legend></fieldset>
      <div class="usb-wait" role="status"></div>
     </div>
    </div>
   </div>
   <div class="usb-submit"><p role="status"></p><button class="primary" type="button" disabled></button></div>
  </aside>`;
 heading.after(tabs,panel);
 const device=$('[name=device]'),reload=$('.usb-device button'),help=$('.usb-help'),submit=$('.usb-submit button'),hint=$('.usb-submit p');
 const grid=$('.usb-grid'),search=$('.usb-search input'),kindButtons=dialog.querySelectorAll('.usb-filters button');
 const orderBy=$('.usb-filters select'),scroll=$('.usb-scroll'),more=$('.usb-more'),audio=$('[name=audio]');
 const quality=$('.usb-quality'),wait=$('.usb-wait'),version=$('[name=version]'),season=$('[name=season]'),numbers=$('.usb-numbers');
 $('.usb-search').prepend(glyph('search'));
 $('.usb-device').prepend(glyph('phone'));
 reload.append(glyph('refresh'));
 let groups=[],rows=[],group,file,kind='',limit=0,probe=0,deviceRequest=0,result,mode='',active=false,pending=false,lastJobs=0;
 function setView(send){
  panel.hidden=!send;
  dialog.classList.toggle('picking',send);
  browse.setAttribute('aria-pressed',String(send));
  activity.setAttribute('aria-pressed',String(!send));
  if(send){void devices();if(file)void formats(true);}
 }
 browse.onclick=()=>setView(true);
 activity.onclick=()=>setView(false);
 function enabled(){
  submit.disabled=active||pending||!device.value||!file||!mode||!result;
  submit.replaceChildren(glyph('phone'),active?'Transfer in progress':pending?'Starting…':mode==='original'?'Send original':
   result?.ready===mode?'Send prepared copy':'Prepare and send');
 }
 async function devices(){
  const ticket=++deviceRequest,old=device.value;
  reload.disabled=true;
  if(!device.length)device.add(new Option('Looking for devices…',''));
  try{
   const {devices}=await request('devices');
   if(ticket!==deviceRequest)return;
   device.replaceChildren(...devices.map(d=>new Option(d.name,d.id)));
   if(!devices.length)device.add(new Option('No device connected',''));
   else if(devices.some(d=>d.id===old))device.value=old;
   else if(devices.length>1){device.add(new Option('Choose a device',''),0);device.value='';}
   help.textContent='Connect a data cable, allow USB debugging on this PC, then refresh.';
   help.hidden=!!devices.length;
  }catch(e){
   if(ticket!==deviceRequest)return;
   device.replaceChildren(new Option('USB unavailable',''));
   help.hidden=false;help.textContent=e.message;
  }finally{
   if(ticket===deviceRequest){device.disabled=device.options.length<2;reload.disabled=false;enabled();}
  }
 }
 reload.onclick=devices;
 device.onchange=enabled;
 function selectQuality(value){
  mode=value;
  const direct=mode==='original',ready=mode===result.ready;
  audio.parentElement.hidden=direct||audio.length<2;
  hint.textContent=direct?'Copies the source file unchanged.':ready?'Ready on this PC. Confirm on your device.':
   mode.includes('rtx')?'Creates HDR10 from SDR using your RTX GPU.':mode.startsWith('hdr10')?
    'Prepares HDR10 for compatible screens.':'Prepares an MP4 for offline playback.';
  if(!direct&&(mode.startsWith('hdr')||mode.startsWith('rtx'))&&result.dolby)hint.textContent+=' Keeps '+result.dolby.name+'.';
  enabled();
 }
 async function formats(keep=false,typing=false){
  const ticket=++probe,wanted=keep?mode:'';
  const lang=keep?audio.value:'';
  mode='';result=null;enabled();
  audio.parentElement.hidden=true;
  quality.replaceChildren(node('legend','','Mobile quality'));
  hint.textContent='';
  wait.textContent='Checking formats…';
  if(!file||panel.hidden)return;
  if(typing){
   await new Promise(resolve=>setTimeout(resolve,230));
   if(ticket!==probe||panel.hidden||!dialog.open)return;
  }
  try{
   const data=await request('options',{id:file.id,audio:lang||undefined});
   if(ticket!==probe)return;
   result=data;
   wait.textContent='';
   const names=new Intl.DisplayNames(['en'],{type:'language'});
   audio.replaceChildren(...(data.audioLanguages||[]).map(lang=>new Option(names.of(lang)||lang,lang)));
   audio.value=data.audioLanguage||'';
   const modes=qualityChoices(data,file.size);
   const selected=[wanted,data.ready,'720','original'].find(q=>modes.some(m=>m.value===q));
   for(const q of modes){
    const label=node('label','usb-choice'),input=node('input');
    input.type='radio';input.name='usb-quality';input.value=q.value;input.checked=selected===q.value;
    input.onchange=()=>selectQuality(q.value);
    const text=node('span','',q.label);text.append(node('small','',q.detail));
    if(q.ready)text.append(node('em','','Ready'));
    label.append(input,text,node('small','',q.size?(q.ready||q.value==='original'?'':'≈ ')+bytes(q.size):'Variable'));
    quality.append(label);
   }
   selectQuality(selected);
  }catch(e){
   if(ticket!==probe)return;
   const retry=node('button','secondary','Retry');retry.onclick=()=>formats(keep);
   wait.replaceChildren(e.message,' ',retry);
  }
 }
 audio.onchange=()=>formats(true);
 function selectFile(target,keep=false,typing=false){
  file=target;
  const series=group.kind==='series',files=group.files;
  $('.usb-episodes').hidden=!series;
  $('.usb-version').hidden=series||files.length<2;
  if(series){
   const current=String(file.season??'other');
   const seasons=[...new Set(files.map(f=>String(f.season??'other')))];
   season.replaceChildren(...seasons.map(n=>new Option(n==='other'?'Other episodes':n==='0'?'Specials':'Season '+n,n)));
   season.value=current;
   numbers.replaceChildren();
   for(const f of files.filter(f=>String(f.season??'other')===current)){
    const b=node('button','','E'+(f.episode??'–'));
    b.title=fileLabel(f);b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(f===file));
    b.onclick=()=>selectFile(f,true);numbers.append(b);
   }
   const checked=numbers.querySelector('[aria-pressed=true]');
   numbers.scrollLeft=checked.offsetLeft-numbers.clientWidth/2;
   if(keep)checked.focus({preventScroll:true});
   $('.usb-episodes p').textContent=join([episode(file),file.episodeTitle,bytes(file.size)]);
  }else if(files.length>1){
   version.replaceChildren(...files.map((f,i)=>new Option((i+1)+'. '+fileLabel(f),f.id)));
   version.value=file.id;
  }
  $('.usb-scene p').textContent=join([group.year,series?count(files.length,'episode'):file.formatLabel||edition(file)]);
  void formats(keep,typing);
 }
 version.onchange=()=>selectFile(group.files.find(f=>f.id===version.value));
 season.onchange=()=>selectFile(group.files.find(f=>String(f.season??'other')===season.value),true);
 function art(box,src){
  box.querySelector('img')?.remove();
  if(!src)return;
  const img=new Image();
  img.alt='';img.loading='lazy';img.decoding='async';img.onerror=()=>img.remove();img.src=src;
  box.prepend(img);
 }
 function choose(row,typing=false){
  probe++;
  group=row?.group;file=null;mode='';result=null;
  for(const b of grid.children)b.setAttribute('aria-pressed',String(b.dataset.group===group?.id));
  $('.usb-pick').hidden=!group;
  $('.usb-submit').hidden=!group;
  enabled();
  $('.usb-body').scrollTop=0;
  if(!group)return;
  $('.usb-scene strong').textContent=group.title;
  art($('.usb-scene'),group.backdrop||group.poster);
  selectFile(row.match||group.files.find(f=>f.id===group.resume?.id)||group.files[0],false,typing);
 }
 function append(){
  for(const row of rows.slice(limit,limit+32)){
   const g=row.group;
   const b=node('button','usb-title');
   b.dataset.group=g.id;
   b.setAttribute('aria-pressed',String(g===group));
   const frame=node('span','usb-poster');
   frame.append(node('span','',g.title),glyph('check'));
   art(frame,g.poster||g.backdrop);
   b.append(frame,node('strong','',g.title),node('small','',join([g.year,g.kind==='series'?
    row.match?episode(row.match):count(g.files.length,'episode'):g.files.length>1?count(g.files.length,'version'):'Movie'])));
   b.onclick=()=>choose(row);
   grid.append(b);
  }
  limit=grid.childElementCount;more.hidden=limit>=rows.length;
 }
 function draw(id,typing=false){
  rows=transferSearch(groups,search.value,kind,orderBy.value);
  const pinned=id&&rows.find(r=>r.group.files.some(f=>f.id===id));
  if(id&&pinned){
   rows.splice(rows.indexOf(pinned),1);
   rows.unshift({...pinned,match:pinned.group.files.find(f=>f.id===id)});
  }
  limit=0;
  grid.replaceChildren();scroll.scrollTop=0;
  for(const b of kindButtons)b.setAttribute('aria-pressed',String(b.value===kind));
  $('.usb-empty').hidden=!!rows.length;
  append();
  choose(rows[0],typing);
 }
 more.onclick=append;
 scroll.onscroll=()=>{if(!more.hidden&&scroll.scrollHeight-scroll.scrollTop<scroll.clientHeight+240)append();};
 search.oninput=()=>draw(undefined,true);
 search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();grid.firstElementChild?.focus();}};
 for(const b of kindButtons)b.onclick=()=>{kind=b.value;draw();};
 orderBy.onchange=()=>draw();
 $('.usb-empty button').onclick=()=>{kind='';search.value='';orderBy.value='recent';draw();search.focus();};
 submit.onclick=async()=>{
  if(submit.disabled)return;
  pending=true;enabled();
  try{
   await request('send',{device:device.value,id:file.id,quality:mode,audio:mode==='original'?undefined:audio.value||undefined});
   active=true;setView(false);refresh();
  }catch(e){hint.textContent=e.message;}
  finally{pending=false;enabled();}
 };
 return {
  open(id){
   groups=transferGroups(library()||{items:[]});
   kind='';search.value='';orderBy.value='recent';
   if(!dialog.open)dialog.showModal();
   file=null;setView(!!id||!lastJobs);
   draw(id);
   if(!panel.hidden&&!id)search.focus({preventScroll:true});
  },
  update(usb,jobs){
   lastJobs=jobs.length;
   activity.querySelector('span').textContent=lastJobs||'';
   if(active!==!!usb?.active){active=!!usb?.active;enabled();}
  }
 };
}
