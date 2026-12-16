import {glyph} from './avatar-presets.js';
import {continueFor} from './continue.js';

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

function relatedNavigation(row){
 const controls=$('related-controls'),prev=$('related-prev'),next=$('related-next');
 function sync(){
  const end=row.scrollWidth-row.clientWidth;
  controls.hidden=end<=1;
  prev.disabled=row.scrollLeft<=1;
  next.disabled=row.scrollLeft>=end-1;
 }
 for(const button of [prev,next]){
  button.append(glyph('arrow'));
  button.onclick=()=>{
   const [first,second]=row.children;
   if(!second)return;
   const step=second.offsetLeft-first.offsetLeft;
   const count=Math.max(1,Math.floor(row.clientWidth/step));
   const behavior=matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
   row.scrollBy({left:(button===next?1:-1)*step*count,behavior});
  };
 }
 row.addEventListener('scroll',sync);
 new ResizeObserver(sync).observe(row);
 return sync;
}

export function movieDetails({api,handleError,play,makeCard}){
 const info=$('movie-info'),edition=$('edition'),primary=$('play-movie'),previous=$('previous-movie');
 const progress=$('movie-progress'),bar=progress.querySelector('progress');
 const row=$('related-movies'),syncNavigation=relatedNavigation(row);
 const stack=[],details=new WeakMap();
 let groups,history,conversion,files,selected,file;

 function update(latest){
  if(info.hidden)return;
  history=latest;
  const resume=continueFor({kind:'movie',files},history.positions)?.file;
  const target=selected||[resume,...files].find(f=>f&&(f.playable||conversion))||files[0];
  if(file!==target){
   if(file?.groupId!==target.groupId||details.has(target))describe(details.get(target));
   file=target;
   edition.value=file.id;
   if(!details.has(file))void load(file);
  }
  const data=details.get(file);
  const saved=history.positions?.[file.id];
  const watched=history.states?.[file.id]?.watched??history.states?.[file.groupId]?.watched;
  const duration=data?.duration||file.duration||saved?.duration;
  $('show-meta').textContent=[file.year||data?.year,movieRuntime(duration),files.length===1&&file.edition,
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
  if(data?.directors.length){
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
   card.onclick=()=>{
    stack.push({files,choice:file,offset:row.scrollLeft});
    show(group);
   };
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
  selected=choice;
  const {title,backdrop,poster}=files[0];
  $('title').textContent=title;
  previous.hidden=!stack.length;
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
  info.parentElement.scrollTop=0;
  if($('detail').open)(previous.hidden?$('close'):previous).focus({preventScroll:true});
 }

 edition.onchange=()=>{
  selected=files[edition.selectedIndex];
  update(history);
 };
 primary.onclick=()=>{selected=file;void play(file);};
 $('restart-movie').onclick=()=>{selected=file;void play(file,{position:0});};
 previous.append(glyph('arrow'));
 previous.onclick=()=>{
  const {files,choice,offset}=stack.pop();
  show(files,choice);
  row.scrollLeft=offset;
 };
 return {
  update,
  render(group,library,latest,canConvert){
   groups=library;
   history=latest;
   conversion=canConvert;
   info.hidden=false;
   show(group);
  },
  clear(){
   file=selected=files=groups=history=undefined;
   stack.length=0;
   previous.hidden=info.hidden=true;
   row.replaceChildren();
  },
 };
}
