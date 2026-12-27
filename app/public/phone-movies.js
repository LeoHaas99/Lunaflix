import {glyph} from './avatar-presets.js';
import {playbackTarget} from './phone-library.js';
import {rowNavigation} from './phone-row.js';

const $=id=>document.getElementById(id);

export function movieRuntime(seconds){
 if(!(seconds>0&&Number.isFinite(seconds)))return '';
 const minutes=Math.max(1,Math.round(seconds/60));
 const hours=Math.floor(minutes/60);
 return [hours&&hours+'h',minutes%60&&minutes%60+'m'].filter(Boolean).join(' ');
}

export function versionName(file,files){
 const label=file.edition?.trim()||'';
 const same=files.filter(f=>(f.edition?.trim()||'')===label);
 if(label&&same.length===1)return label;
 return [label,'Version '+(same.indexOf(file)+1)].filter(Boolean).join(' · ');
}

export function movieDetails({api,handleError,play,makeCard,showTitle,openRelated,downloads}){
 const info=$('movie-info'),edition=$('edition'),primary=$('play-movie');
 const progress=$('movie-progress'),bar=progress.querySelector('progress');
 const row=$('related-movies'),syncNavigation=rowNavigation(row,$('related-controls'));
 const details=new WeakMap();
 let groups,history,conversion,files,selected,file;

 function update(latest){
  if(info.hidden)return;
  history=latest;
  const target=selected||playbackTarget({kind:'movie',files},history,conversion)?.file||files[0];
  if(file!==target){
   if(target.offline)details.set(target,target);
   if(file?.groupId!==target.groupId||details.has(target))describe(details.get(target));
   file=target;
   downloads?.title([file]);
   edition.value=file.id;
   if(!details.has(file))void load(file);
  }
  const data=details.get(file);
  const saved=history.positions?.[file.id];
  const watched=history.states?.[file.id]?.watched??history.states?.[file.groupId]?.watched;
  const duration=data?.duration||file.duration||saved?.duration;
  $('show-meta').textContent=[data?.year||file.year,movieRuntime(duration),files.length===1&&file.edition,
   watched&&'Watched'].filter(Boolean).join('  ·  ');
  primary.disabled=!file.playable&&!conversion;
  const action=primary.disabled?'Format unavailable':saved?.inProgress?'Resume':watched?'Replay':'Play';
  primary.replaceChildren(action);
  if(!primary.disabled)primary.prepend(glyph('play'));
  $('restart-movie').hidden=primary.disabled||!saved?.inProgress;
  progress.hidden=!saved?.inProgress||!(duration>saved.position);
  if(!progress.hidden){
   bar.max=duration;
   bar.value=saved.position;
   progress.querySelector('small').textContent=Math.ceil((duration-saved.position)/60)+' min left';
  }
 }

 function describe(data){
  $('synopsis').textContent=data?.overview||'';
  const by=$('director');
  by.replaceChildren();
  const shelves=Array.from($('shelf-links').querySelectorAll('[data-type=director]'),button=>button.textContent);
  if(data?.directors?.some(name=>!shelves.includes(name))){
   const names=document.createElement('strong');
   names.textContent=data.directors.join(', ');
   by.append('Directed by ',names);
  }
  const more=data?.more;
  const related=more?groups.filter(([f])=>more.ids.includes(f.groupId))
   .sort(([a],[b])=>b.year-a.year).slice(0,12):[];
  $('related').hidden=!related.length;
  $('related-title').textContent=more?'More by '+more.name:'';
  row.replaceChildren(...related.map(group=>{
   const card=makeCard(group[0],group[0].year);
   card.onclick=()=>openRelated(group);
   return card;
  }));
  row.scrollLeft=0;
  syncNavigation();
 }

 async function load(target){
  try{
   const data=await api('/api/movie/'+target.id);
   details.set(target,data);
   if(file!==target)return;
   describe(data);
   update(history);
  }catch(error){
   if(file!==target)return;
   if(error.status===401)handleError(error);
   else $('synopsis').textContent='Movie details couldn’t load.';
  }
 }

 function show(group,choice){
  files=group;
  showTitle(files);
  selected=choice;
  const {title,backdrop,poster}=files[0];
  $('title').textContent=title;
  const art=$('show-art');
  art.hidden=!(backdrop||poster);
  art.onerror=()=>{
   if(poster&&art.getAttribute('src')!==poster)art.src=poster;
   else art.hidden=true;
  };
  if(!art.hidden)art.src=backdrop||poster;
  edition.hidden=files.length===1;
  edition.replaceChildren(...files.map(f=>new Option(versionName(f,files),f.id)));
  update(history);
  $('detail').querySelector('.detail-head').scrollTop=0;
 }

 edition.onchange=()=>{
  selected=files[edition.selectedIndex];
  update(history);
 };
 // Only a manual selection should pin a version after a resume point is cleared.
 primary.onclick=()=>{void play(file);};
 $('restart-movie').onclick=()=>{void play(file,{position:0});};
 return {
  update,
  get choice(){return selected;},
  render(group,library,latest,canConvert,choice){
   groups=library;
   history=latest;
   conversion=canConvert;
   info.hidden=false;
   show(group,choice);
  },
  clear(){
   file=selected=files=groups=history=undefined;
   info.hidden=true;
   row.replaceChildren();
  },
 };
}
