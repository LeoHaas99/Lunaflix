import {discovery} from './discovery.js';
import {reports} from './insights.js';
const $=selector=>document.querySelector(selector);
const format=n=>Number(n).toLocaleString();
export function libraryTools({post,esc,toast,load,detail,library,groups,showMissingDetails}){
 const usage=$('#providerRows');
 const dialog=$('#insights'),body=$('#insightBody');
 function open(title,kicker=library().profile.name){
  if($('#toolsDialog').open)$('#toolsDialog').close();
  $('#insightTitle').textContent=title;
  $('#insightKicker').textContent=kicker;
  const root=document.createElement('div');
  body.replaceChildren(root);
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  return root;
 }
 const api=(route,arg)=>post('insights/'+route,arg);
 const context={api,esc,toast,detail,open,dialog,button,library,groups,showMissingDetails,load};
 const explore=discovery(context);
 reports(context);
 async function service(options){
  try{
   const state=await api('services',options);
   $('#imdbEnable').checked=state.imdb;
   $('#omdbKey').placeholder=state.omdb?'Key saved · enter to replace':'Enter an API key';
   $('#removeOmdb').disabled=!state.omdb;
   $('#serviceStatus').textContent=options?'Saved. Changes apply when you open a title.':'';
   $('#omdbKey').value='';
  }catch(e){$('#serviceStatus').textContent=e.message;}
 }
 $('#imdbEnable').onchange=e=>service({imdb:e.target.checked});
 $('#saveOmdb').onclick=()=>service({omdb:$('#omdbKey').value});
 $('#removeOmdb').onclick=()=>service({omdb:''});
 $('#reloadProviders').onclick=async()=>{
  try{
   void service();
   const {rows}=await post('providers');
   usage.innerHTML=rows.map(({name,budget,requests,hits,retryAt,interval})=>
    `<div class="provider-row"><div><strong>${esc(name)}</strong><small>${retryAt?'Paused until '+esc(new Date(retryAt).toLocaleString()):'Ready · '+(interval<1000?(1000/interval).toFixed(1).replace(/\.0$/,'')+' per second':'1 every '+interval/1000+'s')}</small></div>
     <div><span>${format(requests)} / ${format(budget)}</span><progress value="${requests}" max="${budget}" aria-label="${esc(name)} daily usage"></progress></div><small>${format(hits)} hits</small></div>`).join('');
  }catch(error){usage.textContent=error.message;}
 };
 async function save(arg){
  const id=library().profile.id;
  await post('experience',arg);
  if(id===library().profile.id)await load();
 }
 for(const box of document.querySelectorAll('[data-experience],#onlineSegments')){
  box.onchange=async()=>{
   box.disabled=true;
   try{
    if(box.id==='onlineSegments'){
     await post('segments',{enabled:box.checked});
     library().onlineSegments=box.checked;
    }else await save({option:box.dataset.experience,enabled:box.checked});
   }catch(error){box.checked=!box.checked;toast(error.message);}
   finally{box.disabled=false;}
  };
 }
 function sync(lib){
  if(library()?.profile?.id!==dialog.dataset.profile&&dialog.open)dialog.close();
  dialog.dataset.profile=lib.profile.id;
  for(const box of document.querySelectorAll('[data-experience]'))if(!box.disabled)box.checked=!!lib.experience?.[box.dataset.experience];
  if(!$('#onlineSegments').disabled)$('#onlineSegments').checked=lib.onlineSegments;
  for(const f of lib.items)f.preferred=lib.experience?.editions?.[f.groupId]===f.id;
 }
 const hidden=(g,p)=>library().experience?.hidden?.[g.id]===p.rank;
 const dismissLabel=(g,p)=>hidden(g,p)?'Restore to Continue Watching':'Remove from Continue Watching';
 async function dismiss(g,p){
  if(!p)return;
  const enabled=!hidden(g,p);
  await save({option:'dismiss',id:p.file.id,enabled});
  toast(enabled?'Removed from Home. Your position is saved.':'Restored to Continue Watching.');
  if($('#details').open)detail(g.id);
 }
 function button(container,label,click){
  const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
  b.onclick=async()=>{b.disabled=true;try{await click(b);}catch(error){toast(error.message);}finally{b.disabled=false;}};
  container.append(b);return b;
 }
 function attach(content,g,p){
  explore.attachTitle(content,g,p);
  const options=content.querySelector('.title-options > div:last-child');
  if(p&&options)button(options,dismissLabel(g,p),()=>dismiss(g,p));
  if(p&&!options)button(content.querySelector('.actions'),dismissLabel(g,p),()=>dismiss(g,p));
  if(g.kind==='movie'&&g.files.length>1){
   for(const f of g.files){
    const row=content.querySelector('.file-row[data-file="'+CSS.escape(f.id)+'"]');
    if(row)button(row,f.preferred?'✓ Preferred':'Prefer this edition',async()=>{
     await save({option:'edition',id:f.id,enabled:!f.preferred});
     if($('#details').open)detail(g.id);
    });
   }
  }
 }
 return {sync,attach,dismiss,dismissLabel,...explore};
}
