import {presets,defaultPresets} from './avatar-presets.js';
const $=s=>document.querySelector(s);
const context=new URL(location.href).searchParams.get('layout')==='tv'?'tv':'desk';
const key='lunaflix.viewer.'+context;
let selected='main',people=[];
try{selected=sessionStorage.getItem(key)||localStorage.getItem(key)||'main';}catch{}
export const viewerHeaders=()=>({'X-Lunaflix-Profile':selected});
function remember(id){selected=id;try{sessionStorage.setItem(key,id);localStorage.setItem(key,id);}catch{}}
export async function resolveViewer(){
 const r=await fetch('/api/profiles');if(!r.ok)throw Error('Could not load profiles.');
 people=(await r.json()).profiles;if(!people.some(p=>p.id===selected))remember(people[0].id);
}
const svgNS='http://www.w3.org/2000/svg';
function glyph(id,sheet='icons'){
 const svg=document.createElementNS(svgNS,'svg'),use=document.createElementNS(svgNS,'use');
 svg.setAttribute('aria-hidden','true');svg.setAttribute('class',sheet==='icons'?'icon':'avatar-drawing');svg.setAttribute('viewBox',sheet==='icons'?'0 0 24 24':'0 0 120 120');
 use.setAttribute('href','/'+sheet+'.svg#'+id);svg.append(use);return svg;
}
function face(avatar){
 const box=document.createElement('span');box.className='avatar-tile';
 if(avatar?.type==='photo'){
  const img=new Image();img.alt='';img.className='avatar-photo';img.src=avatar.url||avatar.data;box.append(img);
 }else{
  const preset=presets.find(p=>p.id===avatar?.id)||defaultPresets[0];box.dataset.face=preset.id;
  if(preset.image){const img=new Image();img.alt='';img.className='avatar-portrait';img.src=preset.image;box.append(img);}
  else box.append(glyph(preset.id,'avatars'));
 }
 return box;
}
function chip(){
 const p=people.find(p=>p.id===selected);if(!p)return;
 const stamp=p.id+'|'+p.name+'|'+(p.avatar?.url||p.avatar?.id||'luna');
 if($('#chooseProfile').dataset.stamp===stamp)return;
 $('#chooseProfile').dataset.stamp=stamp;$('#chipAvatar').replaceChildren(face(p.avatar));$('#chipName').textContent=p.name;
 $('#chooseProfile').setAttribute('aria-label','Switch profile. Current viewer: '+p.name);$('#chooseProfile').title=p.name+' · Switch profile';
}
export function showViewer(info){people=info.profiles;chip();}
export async function thumbnail(file){
 if(!file||file.size>20*1024*1024)throw Error('Choose a photo under 20 MB.');
 if(!(['image/jpeg','image/png','image/webp'].includes(file.type)||(!file.type&&/\.(jpe?g|png|webp)$/i.test(file.name))))throw Error('Choose a JPG, PNG, or WebP photo.');
 let img;
 try{img=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{throw Error('This photo could not be opened. Try another JPG, PNG, or WebP.');}
 try{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d',{alpha:false}),side=Math.min(img.width,img.height);
  if(!ctx||!side)throw Error('This photo could not be opened.');
  ctx.fillStyle='#20222a';ctx.fillRect(0,0,256,256);ctx.imageSmoothingQuality='high';
  ctx.drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,256,256);
  const data=canvas.toDataURL('image/webp',.85);if(!data.startsWith('data:image/webp;base64,'))throw Error('This browser could not prepare the photo.');
  return {type:'photo',data};
 }finally{img.close();}
}
export function connectViewers(post){
 const dialog=$('#profilesDialog'),chooser=$('#viewerChooser'),form=$('#viewerForm'),input=$('#viewerName'),fileInput=$('#avatarFile');
 let mode='choose',returnMode='choose',editing=null,draft,original,saving=false,generation=0,loadingPhoto=false;
 const focus=(el)=>el?.focus({preventScroll:true});
 function slot(label,attr,val,art){
  const b=document.createElement('button');b.type='button';b.className='viewer-tile';b.dataset[attr]=val;
  const cap=document.createElement('span');cap.className='viewer-caption';cap.textContent=label;
  b.append(art,cap);return b;
 }
 function grid(which='choose',highlight=selected,moveFocus=true){
  generation++;loadingPhoto=false;mode=which;editing=null;form.hidden=true;chooser.hidden=false;dialog.dataset.mode=mode;
  dialog.setAttribute('aria-labelledby','profilesHeading');$('#profilesHeading').textContent=mode==='manage'?'Manage profiles':'Who’s watching?';
  const buttons=people.map(p=>{
   const art=face(p.avatar),b=slot(p.name,'viewer',p.id,art);
   b.setAttribute('aria-pressed',String(p.id===selected));b.setAttribute('aria-label',(mode==='manage'?'Edit ':'Watch as ')+p.name);
   if(mode==='manage'){const badge=document.createElement('span');badge.className='avatar-edit-badge';badge.append(glyph('edit'));art.append(badge);}
   return b;
  });
  const plus=document.createElement('span');plus.className='avatar-tile avatar-add';plus.append(glyph('plus'));
  const add=slot('Add profile','addViewer','yes',plus);add.id='addViewer';buttons.push(add);$('#viewerList').replaceChildren(...buttons);
  $('#manageViewers').replaceChildren(...(mode==='manage'?[document.createTextNode('Done')]:[glyph('edit'),document.createTextNode('Manage profiles')]));
  if(moveFocus&&dialog.open)focus(buttons.find(b=>b.dataset.viewer===highlight)||buttons[0]);
 }
 function choose(id){const same=selected===id;remember(id);dialog.close();if(!same)location.reload();}
 async function open(){
  if(saving)return;grid('choose',selected,false);if(!dialog.open)dialog.showModal();focus($('#viewerList [aria-pressed=true]'));
  try{const r=await fetch('/api/profiles');if(r.ok){const next=(await r.json()).profiles;if(dialog.open&&mode==='choose'&&JSON.stringify(next)!==JSON.stringify(people)){const id=document.activeElement?.dataset.viewer;people=next;grid('choose',id||selected);}}}catch{}
 }
 function paint(){
  $('#viewerPreview').replaceChildren(face(draft));for(const b of $('#avatarPalette').children)b.setAttribute('aria-pressed',String(draft?.type==='preset'&&draft.id===b.dataset.avatar));
  $('#viewerSave').disabled=saving||loadingPhoto;
  $('#viewerDelete').disabled=saving||loadingPhoto;
 }
 function startEdit(person){
  returnMode=mode;mode='edit';editing=person||null;generation++;loadingPhoto=false;dialog.dataset.mode=mode;
  original=person?.avatar;draft=original||{type:'preset',id:(defaultPresets.find(p=>!people.some(v=>v.avatar?.id===p.id))||defaultPresets[0]).id};
  chooser.hidden=true;form.hidden=false;dialog.setAttribute('aria-labelledby','editorHeading');$('#editorHeading').textContent=person?'Edit profile':'Add profile';
  input.value=person?.name||'';$('#viewerSave').textContent=person?'Save changes':'Create profile';$('#viewerMessage').textContent='';fileInput.value='';
  $('#viewerDelete').hidden=!person||people.length<2;
  form.classList.remove('confirming');$('#viewerWarning').hidden=true;
  const buttons=presets.map(p=>{const b=document.createElement('button');b.className='avatar-choice';b.type='button';b.dataset.avatar=p.id;b.setAttribute('aria-label',p.name+' avatar');b.title=p.name;b.append(face({type:'preset',id:p.id}));return b;});
  $('#avatarPalette').replaceChildren(...buttons);paint();focus(input);
 }
 $('#chooseProfile').onclick=open;
 $('#manageViewers').onclick=()=>grid(mode==='manage'?'choose':'manage');
 $('#viewerList').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='addViewer')startEdit();else if(b.dataset.viewer){const p=people.find(p=>p.id===b.dataset.viewer);if(p){if(mode==='manage')startEdit(p);else choose(p.id);}}};
 $('#avatarPalette').onclick=e=>{const b=e.target.closest('[data-avatar]');if(!b||saving)return;generation++;loadingPhoto=false;draft={type:'preset',id:b.dataset.avatar};$('#viewerMessage').textContent='';paint();};
 $('#uploadAvatar').onclick=()=>{if(!saving)fileInput.click();};
 fileInput.onchange=async()=>{
  const file=fileInput.files?.[0];fileInput.value='';if(!file)return;
  const request=++generation;loadingPhoto=true;$('#viewerMessage').textContent='Preparing photo…';paint();
  try{const avatar=await thumbnail(file);if(request===generation){draft=avatar;$('#viewerMessage').textContent='';}}
  catch(err){if(request===generation)$('#viewerMessage').textContent=err.message;}
  finally{if(request===generation){loadingPhoto=false;paint();}}
 };
 function confirmDelete(show){
  form.classList.toggle('confirming',show);$('#viewerWarning').hidden=!show;
  $('#editorHeading').textContent=show?'Delete “'+editing.name+'”?':'Edit profile';
  $('#viewerMessage').textContent='';focus($(show?'#viewerKeep':'#viewerDelete'));
 }
 $('#viewerDelete').onclick=()=>confirmDelete(true);
 $('#viewerKeep').onclick=()=>confirmDelete(false);
 $('#viewerConfirm').onclick=async()=>{
  if(saving||!editing||$('#viewerWarning').hidden)return;
  saving=true;form.querySelectorAll('button,input').forEach(b=>b.disabled=true);
  try{
   people=(await post('profiles/delete',{id:editing.id})).profiles;
   if(!people.some(p=>p.id===selected)){choose(people[0].id);return;}
   chip();grid('manage');
  }catch(err){$('#viewerMessage').textContent=err.message;}
  finally{saving=false;form.querySelectorAll('button,input').forEach(b=>b.disabled=false);}
 };
 const cancelEdit=()=>$('#viewerWarning').hidden?grid(returnMode,editing?.id||selected):confirmDelete(false);
 $('#viewerCancel').onclick=()=>{if(!saving)cancelEdit();};
 $('#exitProfiles').onclick=()=>{if(!saving)dialog.close();};
 dialog.addEventListener('cancel',e=>{if(saving){e.preventDefault();return;}if(mode==='edit'){e.preventDefault();cancelEdit();}else if(mode==='manage'){e.preventDefault();grid();}});
 dialog.addEventListener('close',()=>{generation++;loadingPhoto=false;});
 form.onsubmit=async e=>{
  e.preventDefault();if(saving||loadingPhoto||!$('#viewerWarning').hidden)return;
  const isEdit=!!editing,request=generation;saving=true;form.querySelectorAll('button,input').forEach(b=>b.disabled=true);
  try{
   const body={name:input.value.trim()};if(editing)body.id=editing.id;if(draft!==original)body.avatar=draft;
   const {profile}=await post(isEdit?'profiles/edit':'profiles/create',body);
   if(isEdit)people=people.map(p=>p.id===profile.id?profile:p);else people=[...people,profile];
   chip();if(dialog.open&&request===generation)grid(isEdit?returnMode:'choose',profile.id);
  }catch(err){$('#viewerMessage').textContent=err.message;}
  finally{saving=false;form.querySelectorAll('button,input').forEach(b=>b.disabled=false);}
 };
 let chosen=false;try{chosen=!!sessionStorage.getItem(key);}catch{}
 if(people.length>1&&!chosen)open();
}
