import {searchKey} from './search.js';
import {collectionLinks,collectionLinkTypes,sourceKey,linkSummary,collectionPicks,pickKey} from './collection-links.js';
import {connectTitlePicks} from './collection-picks.js';
import {directorNameParts} from './director-names.js';
const $=s=>document.querySelector(s);

// Give every member a random place for this visit. Polls, focus changes and typing in search
// can repaint the grid without making the covers jump.
export function createShelfSampler(random=Math.random){
 let overview=null;const cards=new Map();
 return {
  enter(next){if(next!==overview){overview=next;cards.clear();}},
  order(card,rows){
   if(!cards.has(card))cards.set(card,new Map());
   const ranks=cards.get(card);
   for(const {id} of rows)if(!ranks.has(id))ranks.set(id,random());
   return rows.sort((a,b)=>ranks.get(a.id)-ranks.get(b.id));
  }
 };
}
const sampler=createShelfSampler();
export const enterShelf=next=>sampler.enter(next);
export function cardPictures(titles,artwork,collection,key,visit=sampler,cinema=false){
 const candidates=titles.map(t=>{
  const a=t.art||artwork?.[t.id],poster=a?.poster,still=(collection||cinema)&&a?.backdrop;
  return {id:t.id,kind:t.kind,src:still||poster,still:!!still,poster,pick:!!t.pick};
 }).filter(p=>p.src);
 visit.order(key,candidates);
 // Fill gaps with TMDB picks after the available library covers, even offline.
 if(cinema)candidates.sort((a,b)=>a.pick-b.pick||b.still-a.still);
 const picked=[],used=new Set();
 const add=p=>{if(p&&!used.has(p.src)&&picked.length<3){picked.push(p);used.add(p.src);}};
 add(candidates[0]);
 if(collection&&picked.length)add(candidates.find(p=>p.kind!==picked[0].kind&&!used.has(p.src)));
 for(const p of candidates){add(p);if(picked.length===3)break;}
 return picked;
}

function directorName(name,esc,families){
 const {prefix,family,suffix}=directorNameParts(name,families);
 return [prefix&&`<span class="name-prefix">${esc(prefix)}</span>`,esc(family),suffix&&`<span class="name-suffix">${esc(suffix)}</span>`].filter(Boolean).join(' ');
}

function shelfCard({collection=false,id,name,summary,titles,artwork,esc,cinema=false,saved,families}){
 const pictures=cardPictures(titles,artwork,collection,(collection?'collection:':'folder:')+id,sampler,cinema);
 const treatment=collection?(pictures.some(p=>p.still)?'stills':'posters'):cinema?'director':'folder';
 const tones=[212,156,34,262,192,14,326,223];
 const seed=[...name].reduce((n,ch)=>(Math.imul(n,31)+ch.codePointAt(0))>>>0,0);
 const images=pictures.map(p=>`<span class="shelf-frame" data-shape="${p.still?'wide':'tall'}"><img data-shelf-image src="${esc(p.src)}"${p.still&&p.poster&&p.poster!==p.src?` data-fallback="${esc(p.poster)}"`:''} loading="lazy" decoding="async" alt=""></span>`).join('');
 const art=`<span class="shelf-art" data-art="${treatment}" data-count="${pictures.length}" style="--shelf-hue:${tones[seed%tones.length]}" aria-hidden="true">
   <span class="shelf-frames">${images}</span><span class="shelf-empty"><svg class="icon"><use href="/icons.svg#${collection?'library':'director'}"></use></svg></span>
  </span>`;
 const kind=saved?.type||(collection?'collection':'director');
 const label=kind==='director'?directorName(name,esc,families):esc(name);
 if(cinema){
  const key=saved?'data-saved':collection?'data-collection-id':'data-folder';
  return `<button type="button" class="folder-card scene-card${collection?' collection-card':''}" data-kind="${kind}" ${key}="${esc(id)}" ${saved?.unavailable?'aria-disabled="true"':''} aria-label="${esc(name)}, ${esc(summary)}">
    ${art}
    <span class="scene-caption"><strong>${label}</strong><span class="scene-count">${esc(summary)}</span></span>
  </button>`;
 }
 const key=collection?'data-collection-id':'data-folder';
 return `<button type="button" class="folder-card${collection?' collection-card':''}" ${key}="${esc(id)}" aria-label="Open ${kind} ${esc(name)}, ${esc(summary)}">
  ${art}<h3 class="shelf-name" title="${esc(name)}">${label}</h3><p class="shelf-count">${esc(summary)}</p>
 </button>`;
}

function withPicks(titles,picks,artwork){
 if(!picks.length||titles.filter(t=>artwork?.[t.id]?.poster||artwork?.[t.id]?.backdrop).length>=3)return titles;
 const ids=new Set(titles.map(t=>(t.kind==='series'?'tv:':'movie:')+artwork?.[t.id]?.tmdbId));
 return titles.concat(picks.filter(f=>!ids.has(pickKey(f))&&(f.poster||f.backdrop))
  .map(f=>({id:'tmdb:'+pickKey(f),kind:f.media==='tv'?'series':'movie',art:f,pick:true})));
}

export function savedCard({entry,titles,picks=[]},artwork,esc,families){
 // Unavailable titles have no library artwork or playback controls.
 if(entry.type==='title')return `<button type="button" class="folder-card scene-card" data-kind="title" data-saved="${esc(entry.id)}">
   <span class="scene-caption"><strong>${esc(entry.name)}</strong><span class="scene-count">Unavailable</span></span>
  </button>`;
 const summary=titles.length?collectionSummary(titles):picks.length?picks.length+' TMDB '+(picks.length===1?'pick':'picks'):'Empty collection';
 return shelfCard({cinema:true,collection:entry.type==='collection',saved:entry,id:entry.id,name:entry.name,families,
  summary:entry.unavailable?'Unavailable':summary,titles:withPicks(titles,picks,artwork),artwork,esc});
}

export function folderCard(name,movies,artwork,esc,total=movies.length,cinema=false,artTitles=movies,families){
 const visible=new Set(movies.map(g=>artwork?.[g.id]?.tmdbId||g.id)).size;
 return shelfCard({id:name,name,summary:`${visible<total?visible+' of ':''}${total} ${total===1?'movie':'movies'}`,titles:artTitles,artwork,esc,cinema,families});
}

export function bindShelfArtwork(grid){
 grid.addEventListener('error',e=>{
  const img=e.target;if(!img.matches?.('img[data-shelf-image]'))return;
  const art=img.closest('.shelf-art'),frame=img.parentElement;
  if(!art||!frame)return;
  if(img.dataset.fallback){const url=img.dataset.fallback;delete img.dataset.fallback;frame.dataset.shape='tall';img.src=url;}
  else frame.remove();
  art.dataset.count=String(art.querySelectorAll('.shelf-frame').length);
  if(art.dataset.art==='stills'&&!art.querySelector('[data-shape="wide"]'))art.dataset.art='posters';
 },true);
}

function collectionSummary(titles){
 const movies=titles.filter(t=>t.kind==='movie').length, shows=titles.length-movies;
 return [movies&&`${movies} movie${movies===1?'':'s'}`,shows&&`${shows} TV show${shows===1?'':'s'}`].filter(Boolean).join(' · ')||'Empty collection';
}

export function paintCollections({collections,source='all',groups,artwork,query,order,esc,cinema=false}){
 const byId=new Map(groups.map(g=>[g.id,g])), q=searchKey(query.trim());
 const selected=source==='all'?collections:collections.filter(c=>collectionLinkTypes(c).includes(source));
 const matches=selected.map(c=>({c,titles:c.members.map(id=>byId.get(id)).filter(Boolean),picks:collectionPicks(c)}))
  .filter(({c,titles,picks})=>!q||searchKey(c.name).includes(q)||titles.some(g=>searchKey(g.title).includes(q))||picks.some(f=>searchKey(f.title).includes(q)));
 const entries=order(matches);
 $('#grid').innerHTML=entries.map(({c,titles,picks})=>{
  const unavailable=c.members.length-titles.length;
  const summary=[linkSummary(c),titles.length||!unavailable&&!picks.length?collectionSummary(titles):'',picks.length?picks.length+' TMDB '+(picks.length===1?'pick':'picks'):'',unavailable?`${unavailable} unavailable`: ''].filter(Boolean).join(' · ');
  const previews=cinema||!titles.length?withPicks(titles,picks,artwork):titles;
  return shelfCard({collection:true,id:c.id,name:c.name,summary,titles:previews,artwork,esc,cinema});
 }).join('');
 $('#empty').hidden=!!entries.length;
 $('#empty').textContent=!collections.length?'Create your first collection to keep movies and TV shows together.':
  !selected.length?(source==='actor'?'No collections are linked to an actor yet.':'No collections are linked to a studio yet.'):
  'No collections match this search. Try a collection name or a title.';
 return entries.length;
}

export function connectCollectionsEditor({data,groups,post,load,esc,toast,onSaved,onDeleted}){
 const dialog=$('#collectionsDialog'),picker=$('#editCollection'),name=$('#collectionName'),search=$('#collectionSearch'),kind=$('#collectionKind'),rows=$('#collectionMembers');
 const type=$('#collectionType'),sourceKind=$('#collectionSourceKind'),query=$('#collectionSourceQuery'),choices=$('#collectionSourceResults'),linkedList=$('#linkedCollectionSources'),sourceStatus=$('#collectionSourceStatus');
 const titlePicks=connectTitlePicks(post,esc);
 let mode='create',suggested=null,suggestedTitle=null,unavailable=[],saving=false,links=[],matches=[],generation=0,nextPage=null,snapshot=new Set();
 const typeLabel=s=>s.type==='studio'?'Studio':'Actor';
 function drawLinks(){
  linkedList.innerHTML=links.map(s=>`<li><span><strong>${esc(s.name)}</strong><small>${typeLabel(s)} · TMDB ${s.tmdbId}</small></span><button type="button" class="secondary" data-remove-source="${esc(sourceKey(s))}" aria-label="Remove ${esc(s.name)}, ${typeLabel(s)}, TMDB ${s.tmdbId}">Remove</button></li>`).join('');
 }
 function drawMatches(){
  const existing=new Set(links.map(sourceKey));
  choices.innerHTML=matches.map(s=>{
   const key=sourceKey(s),added=existing.has(key);
   return `<li><button type="button" class="secondary" data-add-source="${esc(key)}"${added?' disabled':''}><span><strong>${esc(s.name)}</strong><small>${esc([s.detail,'TMDB '+s.tmdbId].filter(Boolean).join(' · '))}</small></span><span>${added?'Added':'Add'}</span></button></li>`;
  }).join('');
  $('#collectionSourceChoices').hidden=!matches.length;$('#moreCollectionSources').hidden=!nextPage;
 }
 function clearMatches(clearQuery=true){
  generation++;matches=[];nextPage=null;if(clearQuery)query.value='';
  drawMatches();sourceStatus.textContent='';$('#findCollectionSource').disabled=false;
 }
 function showMode(){
  const linked=type.value==='linked';
  $('#collectionSourceFields').hidden=!linked;$('#collectionMemberHint').hidden=!linked;
 }
 async function findSource(more=false){
  const term=query.value.trim()||name.value.trim();if(!term){sourceStatus.textContent='Enter a name to search.';query.focus();return;}
  const page=more?nextPage:1;if(!page)return;
  const stamp=++generation;query.value=term;
  if(!more)matches=[];nextPage=null;drawMatches();$('#findCollectionSource').disabled=true;sourceStatus.textContent='Searching TMDB…';
  try{
   const result=await post('collections/sources',{type:sourceKind.value,query:term,page});if(stamp!==generation)return;
   const keys=new Set(matches.map(sourceKey));
   for(const s of result.results)if(!keys.has(sourceKey(s))){matches.push(s);keys.add(sourceKey(s));}
   nextPage=result.nextPage;drawMatches();sourceStatus.textContent=matches.length?'Choose a match to add.':'No matches. Try another spelling.';
   choices.querySelector('button:enabled')?.focus();
  }catch(e){if(stamp===generation)sourceStatus.textContent=e.message;}finally{if(stamp===generation)$('#findCollectionSource').disabled=false;}
 }
 choices.onclick=e=>{
  const key=e.target.closest('button[data-add-source]')?.dataset.addSource,s=matches.find(m=>sourceKey(m)===key);
  if(!s||links.some(m=>sourceKey(m)===key))return;
  links.push({type:s.type,tmdbId:s.tmdbId,name:s.name});if(!name.value.trim())name.value=s.name;
  drawLinks();drawMatches();sourceStatus.textContent='Added '+s.name+'. You can search again or save the collection.';query.focus();query.select();
 };
 linkedList.onclick=e=>{
  const key=e.target.closest('button[data-remove-source]')?.dataset.removeSource,i=links.findIndex(m=>sourceKey(m)===key);
  if(i<0)return;const [removed]=links.splice(i,1);drawLinks();drawMatches();sourceStatus.textContent='Removed '+removed.name+'.';
  const buttons=linkedList.querySelectorAll('button');(buttons[Math.min(i,buttons.length-1)]||query).focus();
 };
 sourceKind.onchange=()=>{clearMatches();query.focus();};
 query.oninput=()=>clearMatches(false);
 query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();findSource();}};
 $('#findCollectionSource').onclick=()=>findSource();$('#moreCollectionSources').onclick=()=>findSource(true);
 dialog.addEventListener('close',()=>{generation++;});
 type.onchange=()=>{
  const c=record();if(type.value==='custom'&&collectionLinks(c).length){
   const current=new Set(c.members.filter(id=>!c.manualMembers?.includes(id)));
   for(const input of rows.querySelectorAll('input'))if(current.has(input.value)&&!input.checked){snapshot.add(input.value);input.checked=true;}
  }else if(snapshot.size){for(const input of rows.querySelectorAll('input'))if(snapshot.has(input.value))input.checked=false;snapshot.clear();}
  clearMatches();showMode();update();
 };
 const record=()=>data().find(c=>c.id===picker.value);
 function update(){
  const q=searchKey(search.value.trim());let visible=0,selected=unavailable.length;
  for(const row of rows.querySelectorAll('label')){
   row.hidden=!!(kind.value&&row.dataset.kind!==kind.value||q&&!row.dataset.title.includes(q));
   if(!row.hidden)visible++;
   if(row.querySelector('input').checked)selected++;
  }
  rows.querySelector('.no-members').hidden=visible>0;
  $('#memberCount').textContent=`${selected} selected`+(unavailable.length?` · ${unavailable.length} unavailable, kept in this collection`:'');
 }
 function populate(){
  const c=record(),all=groups().slice().sort((a,b)=>a.title.localeCompare(b.title)||a.kind.localeCompare(b.kind)),ids=new Set(all.map(g=>g.id)),selected=new Set(c?.manualMembers||c?.members||[]);
  titlePicks.reset(c,suggestedTitle);
  links=collectionLinks(c).map(s=>({...s}));type.value=links.length?'linked':'custom';sourceKind.value=links[0]?.type||'studio';snapshot.clear();clearMatches();drawLinks();showMode();
  unavailable=[...selected].filter(id=>!ids.has(id));
  if(suggested)selected.add(suggested);
  name.value=c?.name||'';search.value='';kind.value='';$('#collectionMessage').textContent='';
  $('#collectionEditorHeading').textContent=mode==='choose'?'Add to collection':c?'Edit collection':'New collection';
  $('#deleteCollection').hidden=mode!=='edit'||!c;
  rows.innerHTML=all.map(g=>{
   const type=g.kind==='series'?'TV show':'Movie',meta=g.kind==='series'?`${g.files.length} episode${g.files.length===1?'':'s'}`:g.year;
   return `<label class="check member-row" data-kind="${esc(g.kind)}" data-title="${esc(searchKey(g.title))}"><input type="checkbox" value="${esc(g.id)}"${selected.has(g.id)?' checked':''}><span><strong>${esc(g.title)}</strong><small>${esc([type,meta].filter(Boolean).join(' · '))}</small></span></label>`;
  }).join('')+'<p class="muted no-members">No titles match.</p>';update();
 }
 function open(options={}){
  if(saving)return;
  mode=options.mode||'create';suggested=options.titleId||null;suggestedTitle=options.tmdbTitle||null;
  picker.innerHTML='<option value="">Create a new collection</option>'+data().slice().sort((a,b)=>a.name.localeCompare(b.name)).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  picker.value=options.collectionId||'';$('#collectionChooser').hidden=mode!=='choose';
  const title=suggestedTitle||(suggested&&groups().find(g=>g.id===suggested));
  $('#collectionIntro').textContent=title?`“${title.title}” is selected. Choose an existing collection or name a new one.`:'Choose movies and TV shows from your library or TMDB, or link actors and studios.';
  populate();dialog.showModal();(mode==='choose'?picker:name).focus({preventScroll:true});
 }
 picker.onchange=populate;search.oninput=kind.onchange=rows.onchange=update;
 $('#collectionsForm').onsubmit=async e=>{
  e.preventDefault();if(saving)return;saving=true;
  const btn=$('#collectionsForm button[type=submit]');btn.disabled=true;
  try{
   const members=[...unavailable,...[...rows.querySelectorAll('input:checked')].map(i=>i.value)];
   const sources=type.value==='linked'?links.map(({type,tmdbId,name})=>({type,tmdbId,name})):[];
   if(type.value==='linked'&&!sources.length)throw Error('Add at least one actor or studio, or choose Custom for a handpicked collection.');
   $('#collectionMessage').textContent=sources.length?'Saving collection and checking TMDB credits…':'Saving collection…';
   const {collection}=await post('collections/save',{id:picker.value||undefined,name:name.value,members,sources,...titlePicks.changes()});
   const context=mode;await load();dialog.close();onSaved(collection,context);toast('Collection saved.');
  }catch(err){$('#collectionMessage').textContent=err.message;}finally{saving=false;btn.disabled=false;}
 };
 $('#deleteCollection').onclick=async()=>{
  if(saving||!record())return;saving=true;const btn=$('#deleteCollection');btn.disabled=true;
  try{const id=picker.value;await post('collections/delete',{id});await load();dialog.close();onDeleted(id);toast('Collection deleted. All titles are still in your library.');}
  catch(err){$('#collectionMessage').textContent=err.message;}finally{saving=false;btn.disabled=false;}
 };
 return {open};
}
