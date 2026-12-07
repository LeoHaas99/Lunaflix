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
export function cardPictures(titles,artwork,collection,key,visit=sampler){
 const candidates=titles.map(t=>{
  const a=artwork?.[t.id],poster=a?.poster,still=collection&&a?.backdrop;
  return {id:t.id,kind:t.kind,src:still||poster,still:!!still,poster};
 }).filter(p=>p.src);
 visit.order(key,candidates);
 const picked=[],used=new Set();
 const add=p=>{if(p&&!used.has(p.src)&&picked.length<3){picked.push(p);used.add(p.src);}};
 add(candidates[0]);
 if(collection&&picked.length)add(candidates.find(p=>p.kind!==picked[0].kind&&!used.has(p.src)));
 for(const p of candidates){add(p);if(picked.length===3)break;}
 return picked;
}

function shelfCard({collection=false,id,name,summary,titles,artwork,esc}){
 const pictures=cardPictures(titles,artwork,collection,(collection?'collection:':'folder:')+id);
 const treatment=collection?(pictures.some(p=>p.still)?'stills':'posters'):'folder';
 const tones=[212,156,34,262,192,14,326,223];
 const seed=[...name].reduce((n,ch)=>(Math.imul(n,31)+ch.codePointAt(0))>>>0,0);
 const images=pictures.map(p=>`<span class="shelf-frame" data-shape="${p.still?'wide':'tall'}"><img data-shelf-image src="${esc(p.src)}"${p.still&&p.poster&&p.poster!==p.src?` data-fallback="${esc(p.poster)}"`:''} loading="lazy" decoding="async" alt=""></span>`).join('');
 const type=collection?'collection':'director',key=collection?'data-collection-id':'data-folder';
 return `<button type="button" class="folder-card${collection?' collection-card':''}" ${key}="${esc(id)}" aria-label="Open ${type?type+' ':''}${esc(name)}, ${esc(summary)}">
  <span class="shelf-art" data-art="${treatment}" data-count="${pictures.length}" style="--shelf-hue:${tones[seed%tones.length]}" aria-hidden="true">
   <span class="shelf-frames">${images}</span><span class="shelf-empty"><svg class="icon"><use href="/icons.svg#${collection?'library':'folder'}"></use></svg></span>
  </span><h3 class="shelf-name" title="${esc(name)}">${esc(name)}</h3><p class="shelf-count">${esc(summary)}</p>
 </button>`;
}

export function folderCard(name,movies,artwork,esc,total=movies.length){
 const visible=new Set(movies.map(g=>artwork?.[g.id]?.tmdbId||g.id)).size;
 return shelfCard({id:name,name,summary:`${visible<total?visible+' of ':''}${total} ${total===1?'movie':'movies'}`,titles:movies,artwork,esc});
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

export function paintCollections({collections,groups,artwork,query,esc}){
 const byId=new Map(groups.map(g=>[g.id,g])), q=query.trim().toLocaleLowerCase();
 const entries=collections.map(c=>({c,titles:c.members.map(id=>byId.get(id)).filter(Boolean)}))
  .filter(({c,titles})=>!q||c.name.toLocaleLowerCase().includes(q)||titles.some(g=>g.title.toLocaleLowerCase().includes(q)))
  .sort((a,b)=>a.c.name.localeCompare(b.c.name));
 $('#grid').innerHTML=entries.map(({c,titles})=>{
  const unavailable=c.members.length-titles.length;
  const summary=[c.source?(c.source.type==='actor'?'Actor':'Studio'):'',titles.length||!unavailable?collectionSummary(titles):'',unavailable?`${unavailable} unavailable`: ''].filter(Boolean).join(' · ');
  return shelfCard({collection:true,id:c.id,name:c.name,summary,titles,artwork,esc});
 }).join('');
 $('#empty').hidden=!!entries.length;
 $('#empty').textContent=collections.length?'No collections match this search. Try a collection name or a title.':'Create your first collection to keep movies and TV shows together.';
 return entries.length;
}

export function connectCollectionsEditor({data,groups,post,load,esc,toast,onSaved,onDeleted}){
 const dialog=$('#collectionsDialog'),picker=$('#editCollection'),name=$('#collectionName'),search=$('#collectionSearch'),kind=$('#collectionKind'),rows=$('#collectionMembers');
 const type=$('#collectionType'),query=$('#collectionSourceQuery'),choices=$('#collectionSourceResults'),sourceStatus=$('#collectionSourceStatus');
 let mode='create',suggested=null,unavailable=[],saving=false,source=null,matches=[],generation=0,nextPage=null,snapshot=new Set();
 function sourceControls(){
  const linked=type.value!=='custom';
  $('#collectionSourceFields').hidden=!linked;$('#collectionMemberHint').hidden=!linked;
  $('#collectionSourceLabel').textContent=type.value==='studio'?'Production company on TMDB':'Actor on TMDB';
 }
 function resetSource(value){
  generation++;source=value||null;matches=source?[source]:[];nextPage=null;query.value=source?.name||'';
  choices.replaceChildren(new Option('Choose a TMDB match',''));
  if(source){choices.add(new Option(source.name+' · TMDB '+source.tmdbId,String(source.tmdbId)));choices.value=String(source.tmdbId);}
  $('#collectionSourceChoices').hidden=!source;$('#moreCollectionSources').hidden=true;
  sourceStatus.textContent=source?'Linked to '+source.name+'.':'';
  $('#findCollectionSource').disabled=false;sourceControls();
 }
 async function findSource(more=false){
  const term=query.value.trim()||name.value.trim();if(!term){sourceStatus.textContent='Enter a name to search.';query.focus();return;}
  const page=more?nextPage:1;if(!page)return;
  const stamp=++generation;query.value=term;
  if(!more){matches=[];source=null;choices.replaceChildren(new Option('Choose a TMDB match',''));$('#collectionSourceChoices').hidden=true;}
  nextPage=null;$('#moreCollectionSources').hidden=true;$('#findCollectionSource').disabled=true;sourceStatus.textContent='Searching TMDB…';
  try{
   const result=await post('collections/sources',{type:type.value,query:term,page});if(stamp!==generation)return;
   for(const r of result.results){if(matches.some(m=>m.tmdbId===r.tmdbId))continue;matches.push(r);choices.add(new Option([r.name,r.detail,'TMDB '+r.tmdbId].filter(Boolean).join(' · '),String(r.tmdbId)));}
   nextPage=result.nextPage;$('#moreCollectionSources').hidden=!nextPage;$('#collectionSourceChoices').hidden=!matches.length;
   sourceStatus.textContent=matches.length?'Choose the matching '+(type.value==='actor'?'actor':'production company')+'.':'No matches. Try another spelling.';
   if(matches.length)choices.focus();
  }catch(e){if(stamp===generation)sourceStatus.textContent=e.message;}finally{if(stamp===generation)$('#findCollectionSource').disabled=false;}
 }
 choices.onchange=()=>{source=matches.find(r=>String(r.tmdbId)===choices.value)||null;sourceStatus.textContent=source?'Selected '+source.name+'.':'';if(source&&!name.value.trim())name.value=source.name;};
 query.oninput=()=>{const term=query.value;resetSource(null);query.value=term;};
 query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();findSource();}};
 $('#findCollectionSource').onclick=()=>findSource();$('#moreCollectionSources').onclick=()=>findSource(true);
 dialog.addEventListener('close',()=>{generation++;});
 type.onchange=()=>{
  const c=record();if(type.value==='custom'&&c?.source){
   const current=new Set(c.members);
   for(const input of rows.querySelectorAll('input'))if(current.has(input.value)&&!input.checked){snapshot.add(input.value);input.checked=true;}
  }else if(snapshot.size){for(const input of rows.querySelectorAll('input'))if(snapshot.has(input.value))input.checked=false;snapshot.clear();}
  resetSource(type.value===c?.source?.type?c.source:null);update();
 };
 const record=()=>data().find(c=>c.id===picker.value);
 function update(){
  const q=search.value.trim().toLocaleLowerCase();let visible=0,selected=unavailable.length;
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
  type.value=c?.source?.type||'custom';snapshot.clear();resetSource(c?.source);
  unavailable=[...selected].filter(id=>!ids.has(id));
  if(suggested)selected.add(suggested);
  name.value=c?.name||'';search.value='';kind.value='';$('#collectionMessage').textContent='';
  $('#collectionEditorHeading').textContent=mode==='choose'?'Add to collection':c?'Edit collection':'New collection';
  $('#deleteCollection').hidden=mode!=='edit'||!c;
  rows.innerHTML=all.map(g=>{
   const type=g.kind==='series'?'TV show':'Movie',meta=g.kind==='series'?`${g.files.length} episode${g.files.length===1?'':'s'}`:g.year;
   return `<label class="check member-row" data-kind="${esc(g.kind)}" data-title="${esc(g.title.toLocaleLowerCase())}"><input type="checkbox" value="${esc(g.id)}"${selected.has(g.id)?' checked':''}><span><strong>${esc(g.title)}</strong><small>${esc([type,meta].filter(Boolean).join(' · '))}</small></span></label>`;
  }).join('')+'<p class="muted no-members">No titles match.</p>';update();
 }
 function open(options={}){
  if(saving)return;
  mode=options.mode||'create';suggested=options.titleId||null;
  picker.innerHTML='<option value="">Create a new collection</option>'+data().slice().sort((a,b)=>a.name.localeCompare(b.name)).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  picker.value=options.collectionId||'';$('#collectionChooser').hidden=mode!=='choose';
  const title=suggested&&groups().find(g=>g.id===suggested);
  $('#collectionIntro').textContent=title?`“${title.title}” is selected. Choose an existing collection or name a new one.`:'Choose a handpicked list, an actor or a production company. Your files stay in place.';
  populate();dialog.showModal();(mode==='choose'?picker:name).focus({preventScroll:true});
 }
 picker.onchange=populate;search.oninput=kind.onchange=rows.onchange=update;
 $('#collectionsForm').onsubmit=async e=>{
  e.preventDefault();if(saving)return;saving=true;
  const btn=$('#collectionsForm button[type=submit]');btn.disabled=true;
  try{
   const members=[...unavailable,...[...rows.querySelectorAll('input:checked')].map(i=>i.value)];
   if(type.value!=='custom'&&!source){throw Error('Search TMDB and choose the actor or studio to link.');}
   $('#collectionMessage').textContent=source?'Saving collection and checking TMDB credits…':'Saving collection…';
   const {collection}=await post('collections/save',{id:picker.value||undefined,name:name.value,members,source:type.value==='custom'?null:source});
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
