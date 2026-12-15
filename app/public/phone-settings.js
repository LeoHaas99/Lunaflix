import {glyph} from './avatar-presets.js';

export function preferredSubtitle(tracks,language){
 if(!language)return null;
 const matches=tracks.filter(t=>t.language===language);
 const full=matches.filter(t=>!/\bforced\b/i.test(t.label));
 return full.find(t=>!t.pgs)||full[0]||matches[0]||null;
}

export function phoneSettings(){
 const $=id=>document.getElementById(id);
 const root=document.documentElement;
 const settings=$('settings');
 const groups=['themes','posters','captions'];
 const defaults={themes:'forest',posters:'medium',captions:'medium',language:''};
 let viewer,key,values;
 const value=button=>button.dataset.theme||button.value;

 function apply(){
  for(const group of groups){
   const buttons=Array.from($(group).children);
   if(!buttons.some(b=>value(b)===values[group]))values[group]=defaults[group];
   for(const button of buttons)button.setAttribute('aria-pressed',String(value(button)===values[group]));
  }
  $('language').value=values.language;
  if($('language').selectedIndex<0)$('language').value=values.language='';
  root.dataset.theme=values.themes;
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
 $('defaults').onclick=()=>{values={...defaults};save();};
 $('open-settings').append(glyph('settings'));
 $('open-settings').onclick=()=>{settings.showModal();settings.scrollTop=0;};
 $('close-settings').onclick=$('done-settings').onclick=()=>settings.close();
 return {
  load(person){
   viewer=person.name;
   key='lunaflix-phone-settings.'+person.id;
   values={...defaults};
   try{values={...defaults,...JSON.parse(localStorage.getItem(key))};}catch{}
   $('settings-note').textContent='Changes apply to '+viewer+' on this phone.';
   apply();
  },
  get language(){return values.language;},
 };
}
