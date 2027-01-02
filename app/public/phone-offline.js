import {glyph} from './avatar-presets.js';
import {savedProgress} from './phone-storage.js';
import {exportableQuality,qualityName} from './phone-formats.js';
import {isWatched,playbackTarget} from './phone-library.js';
import {searchKey} from './search.js';
import {movieRuntime} from './phone-movies.js';

const $=id=>document.getElementById(id);
const count=(n,word)=>n+' '+word+(n===1?'':'s');
const join=parts=>parts.filter(Boolean).join(' · ');
export const bytes=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.max(1,Math.round(n/1e6))+' MB';
const byTitle=(a,b)=>a.title.localeCompare(b.title,undefined,{numeric:true,sensitivity:'base'});
const byEpisode=(a,b)=>(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0)||
 (a.edition||a.episodeTitle||'').localeCompare(b.edition||b.episodeTitle||'');

export function savedFileInfo(file){
 const tracks=file.subtitles?.count;
 return join([exportableQuality(file.quality)?qualityName(file.quality):file.quality&&'Up to '+file.quality+'p',bytes(file.size),
  file.audioLanguage&&file.audioLanguage.toUpperCase()+' audio',
  tracks?count(tracks,'subtitle'):tracks===0&&'No subtitles']);
}

// Use the same episode selection and continuation rules as the live library,
// with device-local history and only the files actually available to play.
export function offlineHistory(files,viewer){
 const positions={},states={};
 for(const file of files){
  const {updated,position,duration,completed,watched,rank,exitedAtStart}=savedProgress(file.id,viewer);
  states[file.id]={watched:watched??!!completed};
  // A zero from Start Over must still outrank an earlier episode.
  if(position||completed||Number.isFinite(rank))positions[file.id]={position,duration:duration||file.duration,
   completed,exitedAtStart,rank:rank??-(updated||0),inProgress:position>0&&!completed};
 }
 return {positions,states};
}

export function offlineGroups(files,viewer){
 const groups=new Map();
 for(const file of files){
  if(file.incomplete)continue;
  const {groupId,id,kind,title}=file,key=groupId||id;
  if(!groups.has(key))groups.set(key,{id:key,title,kind,files:[],size:0,added:0});
  const group=groups.get(key);
  group.files.push({...file,offline:true});
  group.size+=file.size+(file.subtitles?.size||0);
  group.added=Math.max(group.added,file.downloadedAt||0);
  group.poster||=file.poster;
  group.backdrop||=file.backdrop;
  group.overview||=file.overview;
 }
 for(const group of groups.values()){
  group.files.sort(byEpisode);
  const history=offlineHistory(group.files,viewer);
  group.watched=isWatched(group,history);
  group.last=Math.max(0,...Object.values(history.positions).map(p=>-p.rank));
  group.entry=playbackTarget(group,history,false);
  group.terms=searchKey([group.title,...group.files.flatMap(f=>
   [f.year,f.seriesYear,f.episodeTitle,f.edition,...(f.directors||[])])].join(' '));
  for(const file of group.files){
   file.poster=group.poster;
   file.backdrop=group.backdrop;
   file.overview||=group.overview;
  }
 }
 return [...groups.values()];
}

export function selectDownloads(groups,tab,query,sort){
 const term=searchKey(query.trim());
 const results=groups.filter(g=>(!term||g.terms.includes(term))&&
  (tab==='progress'?g.entry?.inProgress:!tab||g.kind===tab));
 const field={size:'size',watched:'last',recent:'added'}[sort];
 return results.sort((a,b)=>(field&&b[field]-a[field])||byTitle(a,b));
}

function node(tag,text,cls){
 const element=document.createElement(tag);
 if(cls)element.className=cls;
 if(text)element.textContent=text;
 return element;
}
function image(src,lazy){
 const img=new Image();
 img.alt='';
 if(lazy)img.loading='lazy';
 img.onerror=()=>img.remove();
 img.src=src;
 return img;
}
function progress(entry){
 const bar=node('progress');
 bar.max=entry.duration;
 bar.value=entry.position;
 bar.setAttribute('aria-label','Playback progress');
 return bar;
}
function caption(group){
 const {file,position,duration,inProgress}=group.entry;
 const code=file.episode!=null?(file.season!=null?'S'+file.season+' ':'')+'E'+file.episode:'';
 const time=inProgress?(duration>position?Math.ceil((duration-position)/60)+' min left':Math.floor(position/60)+' min in'):
  group.kind==='series'?count(group.files.length,'episode'):movieRuntime(file.duration);
 return join([inProgress?code:file.seriesYear||file.year,time])||(group.kind==='series'?'TV Show':'Movie');
}

export function offlineLibrary(openGroup,remove){
 const feature=$('saved-feature'),list=$('download-list'),order=$('saved-order'),search=$('download-search');
 const tabs=$('saved-tabs'),find=$('find-downloads'),empty=$('saved-empty'),reset=$('saved-reset');
 const manage=$('manage-saved'),removeSelection=$('remove-selection'),selected=new Set();
 let groups=[],tab='',featured,managing=false;
 function selection(){
  const files=groups.filter(g=>selected.has(g.id)).flatMap(g=>g.files);
  const total=files.reduce((sum,file)=>sum+file.size+(file.subtitles?.size||0),0);
  removeSelection.disabled=!files.length;
  removeSelection.textContent=files.length?'Delete '+count(files.length,'file')+' · '+bytes(total):'Choose titles to delete';
  return files;
 }
 function edit(enabled){
  selected.clear();
  managing=enabled;
  manage.setAttribute('aria-pressed',String(enabled));
  manage.textContent=enabled?'Done':'Manage';
  $('saved-selection').hidden=!enabled;
 }
 manage.onclick=()=>{edit(!managing);draw();};
 removeSelection.onclick=async()=>{
  const files=selection();
  removeSelection.disabled=true;
  if(await remove(files))edit(false);
  draw();
 };
 function hero(group){
  const {entry,files,title}=group,{file,inProgress,nextUp}=entry;
  const play=node('button',inProgress?'Resume':group.watched?'Replay':'Play','primary');
  play.prepend(glyph('play'));
  play.onclick=()=>openGroup(files,file);
  const info=node('button','More info');
  info.prepend(glyph('info'));
  info.onclick=()=>openGroup(files);
  const actions=node('div',null,'actions');
  actions.append(play,info);
  const src=group.backdrop||file.still||group.poster;
  feature.replaceChildren();
  if(src)feature.append(image(src));
  const heading=node('div',inProgress?'Continue watching':nextUp?'Up next':'On this phone','saved-kicker');
  const meta=caption(group);
  const code=file.episode!=null?(file.season!=null?'S'+file.season+' ':'')+'E'+file.episode:'';
  const quality=node('span',qualityName(file.quality||'original'),'saved-format');
  feature.append(heading,node('h3',title),node('p',join([!inProgress&&code,meta,bytes(group.size)])),quality);
  if(inProgress&&entry.duration)feature.append(progress(entry));
  feature.append(actions);
  if(groups.length>1){
   const shuffle=node('button',null,'saved-shuffle');
   shuffle.append(glyph('shuffle'));
   shuffle.setAttribute('aria-label','Feature another download');
   shuffle.onclick=()=>{
    const choices=groups.filter(g=>g!==group);
    featured=choices[Math.floor(Math.random()*choices.length)].id;
    draw();
    feature.querySelector('.saved-shuffle').focus({preventScroll:true});
   };
   feature.append(shuffle);
  }
 }
 function card(group){
  const {entry,title,files,watched}=group;
  const tile=node('article',null,'saved-card');
  const details=node('button',null,'card');
  const cover=node('span',null,'cover');
  const src=group.poster||group.backdrop||entry.file.still;
  cover.append(node('span',title,'fallback'));
  if(src)cover.append(image(src,true));
  if(watched){
   const badge=node('span',null,'badge');
   badge.append(glyph('eye'));cover.append(badge);
  }
  if(entry.inProgress&&entry.duration)cover.append(progress(entry));
  const meta=caption(group);
  const format=join([group.kind==='series'?count(files.length,'episode'):qualityName(entry.file.quality||'original'),bytes(group.size)]);
  const copy=node('span',null,'saved-copy');
  copy.append(node('strong',title),node('small',meta),node('small',format,'saved-format'));
  details.append(cover,copy);
  if(managing){
   const checked=selected.has(group.id);
   details.setAttribute('aria-pressed',String(checked));
   details.setAttribute('aria-label',join([title,meta]));
   const badge=node('span',null,'selection-mark');
   if(checked)badge.append(glyph('check'));
   cover.append(badge);
   details.onclick=()=>{
    if(checked)selected.delete(group.id);else selected.add(group.id);
    const replacement=card(group);
    tile.replaceWith(replacement);
    replacement.firstChild.focus({preventScroll:true});
    selection();
   };
   tile.append(details);
   return tile;
  }
  details.setAttribute('aria-label',join([title,meta,watched&&'Watched','Details']));
  details.onclick=()=>openGroup(files);
  const play=node('button',null,'saved-play');
  play.append(glyph('play'));
  play.setAttribute('aria-label',(entry.inProgress?'Resume ':'Play ')+title);
  play.onclick=()=>openGroup(files,entry.file);
  tile.append(details,play);
  return tile;
 }
 function draw(){
  const mixed=groups.some(g=>g.kind==='movie')&&groups.some(g=>g.kind==='series');
  const partial=groups.some(g=>g.entry.inProgress)&&groups.some(g=>!g.entry.inProgress);
  if(tab==='progress'?!partial:!mixed)tab='';
  const visible=selectDownloads(groups,tab,search.value,order.value);
  const hasTitles=!!groups.length;
  $('saved-tools').hidden=find.hidden=!hasTitles;
  tabs.hidden=!mixed&&!partial;
  order.parentElement.hidden=groups.length<2;
  if(!hasTitles){toggleSearch(false);edit(false);}
  if(managing)selection();
  for(const button of tabs.children){
   button.hidden=button.value==='progress'?!partial:!!button.value&&!mixed;
   button.setAttribute('aria-pressed',String(tab===button.value));
  }
  $('saved-count').textContent=count(visible.length,'title');
  $('saved-order-name').textContent=order.selectedOptions[0].text;
  feature.hidden=groups.length!==1||!!tab||!search.hidden||managing;
  if(!feature.hidden){
   const ongoing=groups.filter(g=>g.entry.inProgress||g.entry.nextUp).sort((a,b)=>b.last-a.last);
   hero(groups.find(g=>g.id===featured)||ongoing[0]||visible[0]);
  }
  list.hidden=!feature.hidden;
  list.replaceChildren(...(list.hidden?[]:visible.map(card)));
  empty.hidden=!!visible.length;
  if(!visible.length){
   empty.querySelector('h3').textContent=hasTitles?'No matching downloads':'No downloads yet';
   empty.querySelector('p').textContent=hasTitles?'Try another title or clear your filters.':
    'On home Wi-Fi, open a movie or show and tap Download to watch it here.';
   reset.hidden=!hasTitles&&$('library').hidden;
   reset.textContent=hasTitles?'Clear filters':'Browse library';
   reset.onclick=()=>{
    if(!hasTitles){$('downloads').close();document.querySelector('#navigation [data-view="all"]').click();return;}
    tab='';toggleSearch(false);draw();
   };
  }
 }
 function toggleSearch(show){
  search.hidden=!show;
  find.setAttribute('aria-expanded',String(show));
  if(!show)search.value='';
 }
 find.onclick=()=>{
  toggleSearch(search.hidden);draw();
  if(!search.hidden)search.focus();
 };
 search.oninput=draw;
 search.onkeydown=event=>{if(event.key==='Enter')search.blur();};
 for(const button of tabs.children)button.onclick=()=>{tab=button.value;draw();};
 order.onchange=draw;
 return {
  render(files){
   groups=offlineGroups(files,$('profile').value);
   draw();
  },
  reset(){tab='';featured=null;toggleSearch(false);edit(false);},
 };
}
