const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const many=(n,word)=>n+' '+word+(n===1?'':'s');
export function connectDirectorReview({post,prepareDirectorMove,refresh,configured,online,toast}){
 const dialog=$('#directorDialog'),list=$('#directorGroups'),status=$('#directorMessage'),note=$('#directorNote'),retry=$('#directorRetry'),restore=$('#directorRestore');
 let generation=0,preview=null,decisions=new Map(),scanning=false,writing=null;
 const current=turn=>turn===generation&&dialog.open;
 function controls(){
  restore.disabled=!!writing||scanning||!preview?.ignored;
  restore.textContent='Restore ignored suggestions'+(preview?.ignored?' ('+preview.ignored+')':'');
  retry.disabled=scanning||!!writing;
  for(const b of list.querySelectorAll('button[data-choice]')){
   const group=preview.groups[Number(b.dataset.group)];
   b.disabled=scanning||!!writing||(b.dataset.choice==='move'&&(!group.folder||!online()));
  }
 }
 function paint(){
  list.innerHTML=(preview?.groups||[]).map((g,gi)=>`<section class="director-group" aria-labelledby="director-name-${gi}">
   <header><div><h3 id="director-name-${gi}">${esc(g.name)}</h3>${g.folder&&g.folder!==g.name?`<small>Filme / ${esc(g.folder)}</small>`:''}</div><span>${many(g.count,'movie')}</span></header>
   <ul>${g.movies.map((m,mi)=>{
    const decision=decisions.get(m.id),label=esc(m.title+(m.year?' ('+m.year+')':''));
    const co=(m.directors||[]).filter(d=>d.key!==g.key),withText=co.length?`<small>Co-directed with ${esc(co.map(d=>d.name).join(', '))}</small>`:'';
    return `<li><div class="director-film"><strong>${esc(m.title)}</strong>${m.year?`<span>${esc(m.year)}</span>`:''}${withText}</div>${decision?`<span class="director-outcome">${esc(decision)}</span>`:`<div class="director-actions"><button type="button" class="secondary" data-choice="move" data-group="${gi}" data-movie="${mi}" aria-label="Move ${label} to ${esc(g.name)}" title="${g.folder?'Move to Filme / '+esc(g.folder):'Use Move to folder to choose a valid folder name'}">${co.length?'Move…':'Move'}</button><button type="button" class="director-skip" data-choice="ignore" data-group="${gi}" data-movie="${mi}" aria-label="Ignore ${label}">Ignore</button></div>`}</li>`;}).join('')}</ul>
  </section>`).join('');controls();
 }
 function summary(){
  const gs=preview.groups,ids=new Set(gs.flatMap(g=>g.movies.map(m=>m.tmdbId)));
  if(gs.length)return many(gs.length,'director')+' · '+many(ids.size,'distinct movie')+'.';
  return preview.pending.length?'No suggestions in the available credits yet.':preview.eligible?'No shared directors or co-directed films among the remaining unsorted movies.':'No unsorted movies left to review.';
 }
 async function start(){
  const turn=++generation;preview=null;decisions=new Map();scanning=true;
  if(!dialog.open)dialog.showModal();
  list.innerHTML='';note.textContent='';retry.hidden=true;status.textContent='Checking unsorted movies…';controls();
  let problem='';
  try{
   if(writing)await writing.catch(()=>{});if(!current(turn))return;
   let result=await post('movies/director-review',{});if(!current(turn))return;
   preview=result;paint();
   const todo=[...result.pending];
   if(todo.length&&!configured())problem='Connect TMDB in Settings to look up the remaining credits.';
   else for(let i=0;i<todo.length;i+=4){
    status.textContent='Checking director credits · '+(result.matched-result.pending.length)+' of '+result.matched+' movies';
    const batch=todo.slice(i,i+4);
    result=await post('movies/director-review',{lookup:batch});if(!current(turn))return;
    preview=result;paint();
    if(result.failed){problem=result.error||'Some credits could not be loaded.';if(result.failed===batch.length)break;}
   }
   status.textContent=summary();
  }catch(error){if(!current(turn))return;problem=error.message;status.textContent=preview?summary():'Could not load director suggestions.';}
  if(!current(turn))return;scanning=false;controls();
  const notes=[];if(problem)notes.push(problem);
  if(preview?.unmatched)notes.push(many(preview.unmatched,'movie')+' still '+(preview.unmatched===1?'needs':'need')+' a TMDB match.');
  if(preview&&!online())notes.push('Connect the movie drive to move files.');
  note.textContent=notes.join(' ');retry.hidden=!problem;
 }
 function focusNext(gi,mi,choice){
  const buttons=[...list.querySelectorAll('button[data-choice="'+choice+'"]:not(:disabled)')];
  const next=buttons.find(b=>+b.dataset.group===gi&&+b.dataset.movie>mi)||buttons.find(b=>+b.dataset.group===gi)||buttons.find(b=>+b.dataset.group>gi)||buttons[0]||(!restore.disabled&&restore)||dialog.querySelector('.close');
  next?.focus({preventScroll:true});next?.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 list.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-choice]');if(!b||b.disabled||scanning||writing||!preview)return;
  const gi=Number(b.dataset.group),mi=Number(b.dataset.movie),g=preview.groups[gi],m=g?.movies[mi],choice=b.dataset.choice,move=choice==='move';
  if(!m||decisions.has(m.id)||(move&&(!g.folder||!online())))return;
  const turn=generation,request=(async()=>{
   if(!move){await post('movies/director',{id:m.id,ignore:true});return {label:'Ignored'};}
   const plan=await prepareDirectorMove(m,g.folder,()=>current(turn),true);if(!plan||!current(turn))return null;
   const moved=await post('movies/move',{id:m.id,folder:g.folder,unsortedOnly:true,directors:plan.directors});
   return {label:'Moved to '+g.folder+(!moved.warning&&plan.also?.length?' · also listed under '+plan.also.join(', '):''),warning:moved.warning};
  })();
  const returnFocus=list.contains(document.activeElement);writing=request;controls();
  let success=false;
  try{
   const outcome=await request;if(!outcome)return;success=true;
   if(current(turn)){decisions.set(m.id,outcome.label);if(!move)preview.ignored++;note.textContent=outcome.warning||'';}
   toast(outcome.warning||m.title+' · '+outcome.label);
  }catch(error){if(current(turn))note.textContent=error.message;}
  finally{if(writing===request)writing=null;if(current(turn)){if(success)paint();else controls();if(returnFocus){if(success)focusNext(gi,mi,choice);else b.focus({preventScroll:true});}}}
  if(success&&move){try{await refresh();}catch{toast('Movie moved. Refresh the library to update its folder.');}}
 });
 restore.addEventListener('click',async()=>{
  if(restore.disabled||writing)return;const turn=generation,request=post('movies/director-restore',{});writing=request;controls();
  try{await request;}catch(error){if(current(turn))note.textContent=error.message;return;}
  finally{if(writing===request)writing=null;if(current(turn))controls();}
  if(current(turn)){toast('Ignored suggestions restored.');start();}
 });
 $('#organizeDirectors').addEventListener('click',start);retry.addEventListener('click',start);
 dialog.addEventListener('close',()=>{if(!dialog.open){generation++;scanning=false;preview=null;decisions.clear();}});
}
