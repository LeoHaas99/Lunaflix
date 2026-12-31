import {movieVersions} from './movie-versions.js';
import {buildPages,pageArrows,showPage} from './cinema.js';

const $=s=>document.querySelector(s);

export function titleInfo({api,esc,button,watch,actor,image}){
 let returning,cast;
 function clearCast(){
  cast?.resize.disconnect();
  cast=null;
 }
 function castRow(panel,people,g){
  const strip=document.createElement('section');
  strip.className='cast-section';
  strip.innerHTML=`<div class="cast-head"><h3>Cast</h3>
   <button type="button" class="cast-count" aria-controls="castGrid">${people.length}<svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron"></use></svg></button>
   ${pageArrows('cast members')}</div>
   <div class="continue-viewport"><div id="castGrid" class="cast-grid grid continue-track" aria-live="polite"></div></div>`;
  panel.append(strip);
  const grid=strip.querySelector('.cast-grid'),arrows=strip.querySelector('.page-arrows');
  const more=strip.querySelector('.cast-count'),[prev,next]=arrows.children;
  let current=0,expanded=false,columns;
  const size=()=>parseInt(getComputedStyle(grid).getPropertyValue('--people'))||7;
  const members=people.map(person=>{
    const b=button(grid,'',()=>{
     const scroll=$('#details').scrollTop;
     return actor(person,{id:g.id,focus:()=>{returning={id:g.id,person:person.id,expanded,scroll};}});
    });
    b.className='cast-member';b.dataset.actor=person.id;
    b.title=[person.name,person.role].filter(Boolean).join(' · ');
    b.setAttribute('aria-label',b.title);
    const initials=person.name.split(/\s+/).slice(0,2).map(n=>n[0]).join('');
    b.innerHTML='<span class="cast-photo"><span>'+esc(initials)+'</span></span><strong>'+esc(person.name)+'</strong><small>'+esc(person.role)+'</small>';
    if(image(person.image)){
     const portrait=new Image();portrait.alt='';portrait.loading='lazy';portrait.onerror=()=>portrait.remove();
     portrait.src=person.image;b.firstChild.append(portrait);
    }
    return b;
  });
  function page(index){
   current=showPage(grid,index,prev,next);
  }
  prev.onclick=()=>page(current-1);
  next.onclick=()=>page(current+1);
  more.onclick=()=>{expanded=!expanded;layout();};
  // Keep each portrait mounted while paging. Only regroup on resize or
  // expansion, preserving the selected actor even if the page size changed.
  function layout(selected){
   const start=selected?members.indexOf(selected):current*(columns||0);
   columns=size();
   more.hidden=members.length<=columns;
   if(more.hidden)expanded=false;
   more.title=expanded?'Show fewer cast members':'Show all '+members.length+' cast members';
   more.setAttribute('aria-label',more.title);
   more.setAttribute('aria-expanded',String(expanded));
   arrows.hidden=more.hidden||expanded;
   grid.replaceChildren(...members);
   buildPages(grid,expanded?members.length:columns);
   if(expanded)showPage(grid,0,prev,next);
   else page(Math.floor(start/columns));
   for(const animation of grid.getAnimations())animation.finish();
   selected?.focus({preventScroll:true});
  }
  const resize=new ResizeObserver(()=>{
   if(!grid.isConnected||!$('#details').open||columns===size())return;
   layout(grid.contains(document.activeElement)?document.activeElement:null);
  });
  resize.observe(grid);
  cast={id:g.id,people,strip,resize};
  if(returning?.id===g.id){
   const context=returning;returning=null;
   const target=grid.querySelector('[data-actor="'+context.person+'"]');
   expanded=context.expanded;layout(target);
   $('#details').scrollTop=context.scroll;
   target?.scrollIntoView({block:'nearest'});
  }else layout();
 }
 const languages=new Intl.DisplayNames(['en'],{type:'language'});
 const language=code=>{
  if(!code||code==='und')return 'Unknown';
  try{return languages.of(code)||code;}catch{return code;}
 };
 async function inspect(row,file){
  let block=row.querySelector('.file-specs');
  if(!block){
   block=document.createElement('dl');
   block.className='file-specs';
   row.append(block);
  }
  if(block.dataset.id===file.id)return;
  block.dataset.id=file.id;
  block.textContent='Loading details…';
  const data=await api('file',{id:file.id}).catch(()=>null);
  if(!row.isConnected||block.dataset.id!==file.id)return;
  const minutes=Math.round((data?.duration||file.duration||0)/60);
  const format=[data?.format||file.formatLabel,minutes&&(minutes>=60?Math.floor(minutes/60)+'h ':'')+minutes%60+'m',
   data?.bitrate&&data.bitrate+' Mbps'].filter(Boolean).join(' · ');
  const audio=data?.tracks?.map(t=>t.replace(/^[a-z]{2,3}(?= · |$)/,language)).join(' / ');
  const subs=data?.subtitles?.map(language).join(', ');
  const specs=[['Video',format],['Audio',audio],['Subtitles',data&&(subs||'None embedded')]];
  if(!data)specs.push(['Tracks','Play this file or scan tracks in Library health to save details.']);
  block.innerHTML=specs.filter(([,v])=>v).map(([label,value])=>'<dt>'+label+'</dt><dd>'+esc(value)+'</dd>').join('');
 }
 function fileOptions(content,g,first){
  const options=content.querySelector('.title-options');
  if(!options)return;
  let versions=options.querySelector('.versions');
  if(!versions){
   versions=document.createElement('div');versions.className='versions';
   options.querySelector('summary').after(versions);
   if(g.kind==='movie'){
    options.querySelector('summary').textContent=g.files.length===1?'File & options':'Versions & options';
    versions.append(...content.querySelectorAll('.file-row'));
   }
  }
  async function show(){
   if(!options.open)return;
   if(g.kind==='series'){
    if(versions.firstChild)return;
    const select=document.createElement('select');select.setAttribute('aria-label','Episode file');
    for(const f of g.files)select.add(new Option('S'+(f.season??'?')+' E'+(f.episode??'?')+' · '+(f.episodeTitle||f.relative),f.id));
    select.value=first.id;
    versions.append(select);
    select.onchange=()=>inspect(versions,g.files.find(f=>f.id===select.value));
    return inspect(versions,first);
   }
   for(const row of versions.querySelectorAll('.file-row')){
    if(!options.isConnected||!options.open)return;
    const file=g.files.find(f=>f.id===row.dataset.file);
    if(file)await inspect(row,file);
   }
  }
  options.addEventListener('toggle',show);
  if(options.open)show();
 }
 $('#details').addEventListener('close',()=>{if(!$('#details').open)clearCast();});
 return function attach(content,g,progress){
  if(cast?.id!==g.id||returning||!$('#details').open)clearCast();
  const actions=content.querySelector('.actions'),file=progress?.file||(g.kind==='movie'?movieVersions(g.files)[0]:g.files[0]);
  watch(actions,g);
  if(!file)return;
  fileOptions(content,g,file);
  const panel=document.createElement('section');
  panel.className='extra-facts';
  content.querySelector('.detail-top').after(panel);
  // Playback and focus updates rebuild details. Put the same row back
  // immediately so its current page, portraits and focus survive the refresh.
  if(cast)panel.append(cast.strip);
  async function fill(){
   const {facts}=await api('info',{id:file.id});
   if(!panel.isConnected||!$('#details').open)return;
   if(cast&&JSON.stringify(cast.people)===JSON.stringify(facts?.cast))return;
   clearCast();panel.replaceChildren();
   if(facts?.cast?.length)castRow(panel,facts.cast,g);
   else panel.remove();
  }
  fill().catch(()=>{if(panel.isConnected&&!panel.childElementCount)panel.remove();});
 };
}
