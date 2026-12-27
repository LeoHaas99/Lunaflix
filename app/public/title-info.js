import {movieVersions} from './movie-versions.js';

const $=s=>document.querySelector(s);

export function titleInfo({api,esc,button,watch,actor,image}){
 let returning,resize;
 function castRow(panel,people,g){
  const strip=document.createElement('section');
  strip.className='cast-section';
  strip.innerHTML='<div class="cast-head"><h3>Cast</h3><div></div></div><div class="cast-grid"></div>';
  panel.append(strip);
  const grid=strip.lastChild,controls=strip.firstChild.lastChild;
  let start=0,expanded=false,columns;
  const size=()=>parseInt(getComputedStyle(grid).getPropertyValue('--people'))||7;
  const more=button(controls,'Show all',()=>{expanded=!expanded;start=0;draw();});
  const prev=button(controls,'‹',()=>page(-1)),next=button(controls,'›',()=>page(1));
  prev.setAttribute('aria-label','Previous cast members');next.setAttribute('aria-label','Next cast members');
  function page(step){
   start=Math.max(0,Math.min(start+step*size(),Math.floor((people.length-1)/size())*size()));
   draw();
   if(document.activeElement===document.body)(step>0?grid.firstChild:grid.lastChild)?.focus();
  }
  function draw(){
   const count=columns=size();
   if(people.length<=count){start=0;expanded=false;}
   more.hidden=people.length<=count;
   more.textContent=expanded?'Show fewer':'Show all '+people.length;
   prev.hidden=next.hidden=more.hidden||expanded;
   prev.disabled=!start;next.disabled=start+count>=people.length;
   grid.replaceChildren();
   const members=expanded?people:people.slice(start,start+count);
   for(const person of members){
    const b=button(grid,'',()=>{
     const scroll=$('#details').scrollTop;
     return actor(person,{id:g.id,focus:()=>{returning={id:g.id,person:person.id,start,expanded,scroll};}});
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
   }
  }
  resize=new ResizeObserver(()=>{
   if(!grid.isConnected||!$('#details').open||columns===size())return;
   const selected=grid.contains(document.activeElement)?document.activeElement.dataset.actor:null;
   if(selected&&!expanded)start=Math.floor(people.findIndex(p=>String(p.id)===selected)/size())*size();
   draw();
   if(selected)grid.querySelector('[data-actor="'+selected+'"]')?.focus({preventScroll:true});
  });
  resize.observe(grid);
  if(returning?.id===g.id){
   const context=returning;returning=null;
   start=context.start;expanded=context.expanded;draw();
   $('#details').scrollTop=context.scroll;
   const target=grid.querySelector('[data-actor="'+context.person+'"]');
   target?.focus({preventScroll:true});
   target?.scrollIntoView({block:'nearest'});
  }else draw();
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
  block.textContent='Reading file…';
  const data=await api('file',{id:file.id}).catch(()=>null);
  if(!row.isConnected||block.dataset.id!==file.id)return;
  const minutes=Math.round((data?.duration||file.duration||0)/60);
  const format=[data?.format||file.formatLabel,minutes&&(minutes>=60?Math.floor(minutes/60)+'h ':'')+minutes%60+'m',
   data?.bitrate&&data.bitrate+' Mbps'].filter(Boolean).join(' · ');
  const audio=data?.tracks?.map(t=>t.replace(/^[a-z]{2,3}(?= · |$)/,language)).join(' / ');
  const subs=data?.subtitles?.map(language).join(', ');
  const specs=[['Video',format],['Audio',audio],['Subtitles',data&&(subs||'None embedded')]];
  if(!data)specs.push(['File','Track information unavailable']);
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
 $('#details').addEventListener('close',()=>{if(!$('#details').open)resize?.disconnect();});
 return function attach(content,g,progress){
  resize?.disconnect();
  const actions=content.querySelector('.actions'),file=progress?.file||(g.kind==='movie'?movieVersions(g.files)[0]:g.files[0]);
  watch(actions,g);
  if(!file)return;
  fileOptions(content,g,file);
  const panel=document.createElement('section');
  panel.className='extra-facts';
  content.querySelector('.detail-top').after(panel);
  async function fill(){
   const {facts}=await api('info',{id:file.id});
   if(!panel.isConnected||!$('#details').open)return;
   if(facts?.cast?.length)castRow(panel,facts.cast,g);
   else panel.remove();
  }
  fill().catch(()=>{if(panel.isConnected)panel.remove();});
 };
}
