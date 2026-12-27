import {diaryImport,diaryReport} from './diary.js';
const $=s=>document.querySelector(s);
const size=n=>n>1e12?(n/1e12).toFixed(2)+' TB':(n/1e9).toFixed(1)+' GB';
const time=s=>s<60?s+'s':Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m';
const labels={titles:'Most time watching',directors:'Directors',actors:'Actors',decades:'Decades',genres:'Genres'};
export function reports({api,esc,detail,open,dialog,button,library,load}){
 function metric(value,label){return '<article><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></article>';}
 function bars(title,entries,format){
  const max=Math.max(...entries.map(([,n])=>n),1);
  const list=entries.map(([key,n])=>'<div class="stat-row"><span>'+esc(key)+'</span><strong>'+esc(format(n))+'</strong><progress value="'+n+'" max="'+max+'"></progress></div>').join('');
  return '<section class="report-chart"><h3>'+title+'</h3>'+list+'</section>';
 }
 $('#openStats').onclick=()=>{
  const root=open('Viewing statistics');
  const now=new Date();
  root.innerHTML='<div class="report-filters"><select aria-label="Year"></select><select aria-label="Month"><option value="0">Year in review</option></select><select aria-label="History source" hidden><option value="all">Playback + diary</option><option value="playback">Lunaflix playback</option><option value="diary">Letterboxd diary</option></select></div><section class="stats-content"></section>';
  const [year,month,source]=root.querySelectorAll('select'),body=root.lastChild;
  year.add(new Option(now.getFullYear(),now.getFullYear()));
  for(let n=0;n<12;n++)month.add(new Option(new Date(2020,n,1).toLocaleString([],{month:'long'}),n+1));
  let rev=0;
  async function show(){
   const stamp=++rev;
   try{
    const stats=await api('statistics',{year:+year.value,month:+month.value,source:source.value});
    if(!root.isConnected||rev!==stamp)return;
    for(const y of stats.years.sort().reverse())if(![...year.options].some(o=>o.value===y))year.add(new Option(y,y));
    const {types,calendar,rankings,diary}=stats;
    source.hidden=!diary.total;
    const count=Object.keys(calendar).length;
    body.innerHTML='<h3 class="recap-title">'+esc(+month.value?month.selectedOptions[0].text+' '+year.value:'Lunaflix Wrapped · '+year.value)+'</h3>'+
     '<div class="scoreboard">'+metric(time(types.movie+types.series),diary.estimated?'Estimated time':'Time watching')+metric(stats.count,'Distinct titles')+metric(count,'Days active')+metric(stats.watched,'Marked watched · all time')+'</div>'+
     '<p class="report-note">Movies '+time(types.movie)+' &nbsp; · &nbsp; TV '+time(types.series)+' &nbsp; · &nbsp; '+
     (source.value==='diary'?'Diary hours use known runtimes.':time(types.movie+types.series-diary.estimated)+' measured from playback. Pauses and large jumps are excluded.')+'</p>';
    diaryReport(body,diary,esc,time);
    const months=+month.value?[+month.value]:Array.from({length:12},(_,i)=>i+1);
    let grid='';
    for(const m of months){
     let days='';
     for(let d=1;d<=new Date(+year.value,m,0).getDate();d++){
      const key=year.value+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'),s=calendar[key]||0;
      const logs=diary.days[key]||0;
      days+='<i data-intensity="'+(s>7200?3:s>1800?2:s>0||logs?1:0)+'" title="'+key+' · '+(s||!logs?time(s):'Runtime unknown')+(logs?' · '+logs+' logged':'')+'"></i>';
     }
     grid+='<div><span>'+new Date(2020,m-1,1).toLocaleString([],{month:'short'})+'</span>'+days+'</div>';
    }
    body.insertAdjacentHTML('beforeend','<h3>Viewing calendar</h3><div class="view-calendar" aria-label="Brighter days have more viewing time">'+grid+'</div>');
    if(!count)body.insertAdjacentHTML('beforeend','<p class="empty-report">No viewing history for this period and source.</p>');
    const charts=Object.entries(rankings).filter(([,entries])=>entries.length).map(([key,entries])=>bars(labels[key],entries,time)).join('');
    body.insertAdjacentHTML('beforeend','<div class="report-charts">'+charts+'</div>');
    if(stats.filmographies.length)body.insertAdjacentHTML('beforeend',bars('All released films watched · saved TMDB director credits',stats.filmographies,n=>n+' films'));
    if(stats.complete.length)body.insertAdjacentHTML('beforeend',bars('Completed director shelves · all owned films',stats.complete,n=>n+' films'));
   }catch(e){body.textContent=e.message;}
  }
  diaryImport({root,api,library,refresh:async latest=>{
   if(![...year.options].some(o=>o.value===latest))year.add(new Option(latest,latest));
   year.value=latest;month.value='0';source.value='all';await show();
  }});
  year.onchange=month.onchange=source.onchange=show;void show();
 };
 $('#openHealth').onclick=()=>{
  const root=open('Library health','READ-ONLY REVIEW');
  root.innerHTML='<div class="scoreboard"></div><div class="report-filters"><label>Audio <input maxlength="3" placeholder="en" aria-label="Audio language code"></label><label>Subtitles <input maxlength="3" placeholder="de" aria-label="Subtitle language code"></label></div><p class="report-note">Enter a language code or leave blank to check each saved preference. Only embedded, tagged tracks are checked. Equal sizes and multiple editions are clues for review.</p><p class="health-progress" role="status"></p><section class="storage-summary"></section><div class="report-filters health-tabs"></div><section class="health-results"></section>';
  const actions=root.querySelector('.report-filters'),[audio,subtitles]=actions.querySelectorAll('input'),message=root.querySelector('.health-progress'),results=root.querySelector('.health-results');
  let rev=0,filter='All',job;
  const current=()=>root.isConnected&&dialog.open;
  async function show(){
   const stamp=++rev;
   try{
    const data=await api('health',{audio:audio.value,subtitles:subtitles.value});
    if(!current()||stamp!==rev)return;
    root.firstChild.innerHTML=metric(size(data.bytes),'Indexed storage')+metric(data.files,'Video files')+metric(data.checked,'Tracks inspected')+metric(data.issues.length,'Review items');
    const storage=root.querySelector('.storage-summary');
    storage.innerHTML='<details><summary>Storage by resolution, dynamic range and format</summary>'+bars('Video files',data.storage,size)+'</details>';
    const tabs=root.querySelector('.health-tabs');tabs.replaceChildren();
    function draw(type){
     filter=type;
     for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.type===type));
     results.replaceChildren();
     const list=data.issues.filter(i=>type==='All'||i.type===type);
     if(!list.length)results.textContent='No issues in the checked data.';
     let offset=0;
     function page(){
      for(const item of list.slice(offset,offset+50)){
       const b=button(results,'',()=>{dialog.close();detail(item.id);});
       b.className='health-row';
       b.innerHTML='<span>'+esc(item.type)+'</span><strong>'+esc(item.title)+'</strong><small>'+esc(item.detail)+'</small>';
      }
      offset+=50;
      if(list.length>offset)button(results,'Show more',b=>{b.remove();page();});
     }
     page();
    }
    const types=['All',...new Set(data.issues.map(i=>i.type))];
    for(const name of types)button(tabs,name,()=>draw(name)).dataset.type=name;
    draw(types.includes(filter)?filter:'All');
   }catch(e){message.textContent=e.message;}
  }
  const media=button(actions,'Inspect files',()=>run(true)),episodes=button(actions,'Check episodes',()=>run(false));
  const cancel=button(actions,'Stop',()=>{job=null;});cancel.hidden=true;
  async function run(files){
   const token=job={};
   cancel.hidden=false;media.disabled=episodes.disabled=true;
   const unique=new Map();
   const catalog=library().items;
   for(const f of catalog)if(f.kind==='series'&&f.season>0)unique.set(f.groupId+'-'+f.season,f);
   const queue=files?catalog:[...unique.values()];
   const batch=files?4:1;
   try{
    for(let i=0;i<queue.length&&current()&&token===job;i+=batch){
     message.textContent=(files?'Inspecting tracks':'Checking seasons')+' · '+i+' / '+queue.length;
     if(files)await api('probe',{ids:queue.slice(i,i+batch).map(f=>f.id)});
     else await api('season',{id:queue[i].id});
    }
    if(current()){
     message.textContent=token===job?'Review complete. Unreadable files or unavailable metadata may limit results.':'Stopped. Completed checks are saved.';
     if(!files)await load();
     await show();
    }
   }catch(e){message.textContent=e.message;}
   finally{media.disabled=episodes.disabled=false;cancel.hidden=true;}
  }
  audio.onchange=subtitles.onchange=show;void show();
 };
}
