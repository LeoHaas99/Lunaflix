import {diaryReport,logEntries,searchKey} from './diary.js';

function time(seconds){
 if(seconds<60)return Math.floor(seconds)+'s';
 const minutes=Math.floor(seconds/60);
 return (minutes>=60?Math.floor(minutes/60)+'h ':'')+(minutes%60)+'m';
}
const monthName=(m,format='long')=>new Date(2020,m-1,1).toLocaleString('en',{month:format});
const dayLabel=date=>new Date(date+'T00:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});
const plural=(n,label)=>n+' '+label+(n===1?'':'s');
const pad=n=>String(n).padStart(2,'0');
const categories={directors:'Top directors',actors:'Top actors',genres:'Top genres',decades:'Top decades'};
const tabs={overview:'Overview',daily:'Daily activity',log:'Viewing log',directors:'Directors',actors:'Actors'};
const icon=name=>`<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;
const dateText=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'});
const clockText=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit'});
const viewingDate=e=>dateText.format(new Date(e.date+'T00:00:00'))+(e.at?' · '+clockText.format(e.at):'');
const weekday=new Intl.DateTimeFormat('en-GB',{weekday:'long'});
const elapsed=s=>s>=60&&s%60?time(s)+' '+Math.floor(s%60)+'s':time(s);

export function finishLabel(row,date){
 const {finishes,kind,pending}=row;
 if(!finishes.length)return kind==='movie'?'In progress':'';
 const moments=finishes.map(f=>{
  const when=f.date===date?'':dateText.format(new Date(f.date+'T00:00:00'));
  return [when,f.at&&clockText.format(f.at)].filter(Boolean).join(' · ');
 }).filter(Boolean);
 let status=finishes.length===1?(finishes[0].rewatch?'Rewatch finished':'Finished'):'Finished '+finishes.length+' times';
 if(kind==='series')status=finishes.length===1?'Episode finished':finishes.length+' episodes finished';
 return [status,moments.join(', '),pending&&'In progress'].filter(Boolean).join(' · ');
}

// Consecutive calendar dates, including days with a film of unknown length.
// Compare UTC midnights so daylight saving never breaks a streak.
export function viewingPeriod(calendar){
 const months=Array.from({length:12},(_,i)=>({number:i+1,seconds:0,days:0}));
 let streak=0,longest=0,last;
 for(const date of Object.keys(calendar).sort()){
  const day=Date.parse(date)/86400000;
  streak=day===last+1?streak+1:1;
  longest=Math.max(longest,streak);
  last=day;
  const month=months[Number(date.slice(5,7))-1];
  month.seconds+=calendar[date];month.days++;
 }
 return {months,longest};
}

// Prefer artwork beyond the top five, which already appear immediately below.
export function montage(titles,artwork){
 const pictures=new Set();
 for(const t of [...titles.slice(5),...titles.slice(0,5)]){
  const src=artwork[t.id]?.backdrop;
  if(src)pictures.add(src);
  if(pictures.size===3)break;
 }
 return [...pictures];
}

function yearChart(months,year){
 const peak=months.reduce((a,b)=>a.seconds>b.seconds||a.seconds===b.seconds&&a.days>=b.days?a:b);
 const caption=m=>monthName(m.number)+' · '+(m.seconds?time(m.seconds):'Runtime unknown')+' · '+plural(m.days,'active day');
 function shortTime(s){
  if(s>=3600)return Math.round(s/360)/10+'h';
  if(s>=60)return Math.floor(s/60)+'m';
  return s?time(s):'–';
 }
 return `<section class="recap-activity">
  <h2>Monthly activity <span>${year}</span></h2>
  <div class="recap-histogram">${months.map(m=>{
   const label=monthName(m.number,'short');
   if(!m.days)return `<span><i></i>${label}</span>`;
   const height=Math.max(2,100*m.seconds/Math.max(1,peak.seconds));
   return `<button type="button" data-period="${year}-${pad(m.number)}" aria-label="${caption(m)}" ${m===peak?'class="peak"':''}>
    <span class="bar-space"><b style="height:${height}%"><em>${shortTime(m.seconds)}</em></b></span>${label}</button>`;
  }).join('')}</div>
  <p class="recap-peak">${peak.seconds?'Busiest month':'Most active days'} <strong>${caption(peak)}</strong></p>
 </section>`;
}

function monthCalendar(year,month,calendar,daily,still,esc){
 const start=(new Date(year,month-1,1).getDay()+6)%7;
 let grid=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<b>${d}</b>`).join('');
 for(let i=0;i<start;i++)grid+='<span></span>';
 for(let d=1;d<=new Date(year,month,0).getDate();d++){
  const date=year+'-'+pad(month)+'-'+pad(d);
  if(!Object.hasOwn(calendar,date)){grid+=`<span>${d}</span>`;continue;}
  const rows=daily[date];
  const label=dayLabel(date)+' · '+(calendar[date]?elapsed(calendar[date]):'Time unknown')+' · '+rows.map(t=>t.title).join(', ');
  grid+=`<button type="button" data-day="${date}" title="${esc(label)}" aria-label="${esc(label)}">
   ${still(rows[0])}<strong>${d}</strong></button>`;
 }
 return `<section class="recap-activity">
  <div class="recap-heading"><h2>${monthName(month)} ${year}</h2><button type="button" data-period="${year}">Full year</button></div>
  <div class="recap-calendar">${grid}</div>
 </section>`;
}

function yearlyActivity(calendar){
 const years=new Map();
 for(const [date,seconds] of Object.entries(calendar)){
  const year=date.slice(0,4);
  years.set(year,(years.get(year)||0)+seconds);
 }
 return `<section><h2>Yearly activity</h2>${[...years.keys()].sort().reverse().map(y=>
  `<button class="recap-year" data-period="${y}">${y}<span>${time(years.get(y))}</span>${icon('arrow')}</button>`).join('')}</section>`;
}

export function viewingStatistics({open,api,library,groups,detail,esc}){
 const root=open('Viewing statistics');
 root.innerHTML=`<div class="recap-toolbar">
  <div class="recap-tabs" role="group" aria-label="Viewing statistics">
   ${Object.entries(tabs).map(([key,name])=>`<button type="button" data-tab="${key}" aria-pressed="${key==='overview'}">${name}${key==='log'?'<span></span>':''}</button>`).join('')}
  </div>
  <label class="select-control recap-period">
   <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>
   <select aria-label="Viewing period"><option value="0">All time</option></select>
  </label>
 </div><div class="recap-content shelf-results" aria-busy="true"></div>`;
 const select=root.querySelector('select'),body=root.lastChild;
 let tab='overview',revision=0,stats,progress='',creditError='',refreshPeople,logControls={};
 const current=stamp=>root.isConnected&&stamp===revision;
 function changeTab(key,person){
  tab=key;
  for(const button of root.querySelectorAll('.recap-tabs button'))button.setAttribute('aria-pressed',String(button.dataset.tab===tab));
  if(stats)paint(person);
  body.scrollTop=0;
 }
 function updateProgress(message){
  progress=message;
  const note=body.querySelector('.recap-progress');
  if(note)note.textContent=message;
 }
 async function loadCredits(){
  const stamp=revision;
  const [year,month=0]=select.value.split('-').map(Number);
  const {missing}=stats;
  if(!missing.length||progress||body.hasAttribute('aria-busy'))return;
  progress='Loading cast…';
  creditError='';
  refreshPeople?.();
  let loaded=0;
  try{
   for(let i=0;i<missing.length;i+=4){
    updateProgress('Loading cast · '+i+' of '+missing.length);
    const batch=await api('statistics-credits',{ids:missing.slice(i,i+4)});
    if(!current(stamp))return;
    loaded+=batch.loaded;
    if(batch.paused||!batch.loaded)break;
   }
   if(loaded){
    const fresh=await api('statistics',{year,month});
    if(!current(stamp))return;
    stats=fresh;
   }
   if(stats.missing.length)creditError='Some credits are unavailable. Try again later.';
  }catch{
   if(!current(stamp))return;
   creditError='Could not load credits. Try again later.';
  }
  updateProgress('');
  refreshPeople?.();
 }
 function removeViewing(entry,button){
  const dialog=document.querySelector('#insights .recap-confirm');
  dialog.querySelector('strong').textContent=entry.title;
  dialog.querySelector('time').textContent=' · '+viewingDate(entry);
  dialog.querySelector('[role=alert]').textContent='';
  const [cancel,remove]=dialog.querySelectorAll('button');
  dialog.oncancel=null;
  cancel.disabled=remove.disabled=false;
  cancel.onclick=()=>dialog.close();
  remove.onclick=async()=>{
   const scroll=body.scrollTop,index=[...body.querySelectorAll('[data-remove-viewing]')].indexOf(button);
   cancel.disabled=remove.disabled=true;
   dialog.oncancel=e=>e.preventDefault();
   try{
    await api('statistics-remove',{key:entry.key});
   }catch(error){
    dialog.querySelector('[role=alert]').textContent=error.message;
    cancel.disabled=remove.disabled=false;
    dialog.oncancel=null;
    cancel.focus();
    return;
   }
   dialog.close();
   if(!root.isConnected)return;
   await show();
   if(!root.isConnected||tab!=='log')return;
   body.scrollTop=scroll;
   const buttons=body.querySelectorAll('[data-remove-viewing]');
   (buttons[index]||buttons[index-1]||body.querySelector('input')||root.querySelector('[data-tab=log]')).focus({preventScroll:true});
  };
  dialog.showModal();
 }
 async function show(){
  const stamp=++revision;
  const [year,month=0]=select.value.split('-').map(Number);
  const period={year,month};
  body.setAttribute('aria-busy','true');
  try{
   const result=await api('statistics',period);
   if(!current(stamp))return;
   stats=result;
   const value=select.value;
   select.length=1;
   for(const y of stats.years.sort().reverse()){
    select.add(new Option(y,y));
    for(const key of stats.periods.filter(p=>p.startsWith(y+'-'))){
     select.add(new Option(monthName(+key.slice(5))+' '+y,key));
    }
   }
   select.value=value;
   if(!select.value){
    // The last viewing in the selected month or year was removed.
    select.value='0';
    return show();
   }
   progress=creditError='';
   changeTab(tab);
  }catch(error){
   if(current(stamp)){stats=null;body.textContent=error.message;}
  }finally{
   if(current(stamp))body.removeAttribute('aria-busy');
  }
 }
 function paint(person){
  const {titles,types,diary,calendar,daily}=stats;
  const [year,month]=select.value.split('-').map(Number);
  const {longest,months}=viewingPeriod(calendar);
  const art={...library().artwork},owned=new Set(groups().map(g=>g.id));
  const byId=new Map(titles.map(t=>[t.id,t])),entries=logEntries(diary),history=new Map();
  for(const entry of entries){
   const {id,backdrop}=entry;
   if(backdrop&&!art[id]?.backdrop)art[id]={...art[id],backdrop};
   if(!history.has(id))history.set(id,[]);
   history.get(id).push(entry);
  }
  const dates=Object.keys(calendar).sort().reverse(),days=dates.length,total=types.movie+types.series;
  const movies=titles.filter(t=>t.kind==='movie').length,shows=titles.length-movies;
  const image=(src,eager=false,backup)=>src?`<img alt="" decoding="async" ${eager?'':'loading="lazy"'} src="${esc(src)}"${backup?' data-backup="'+esc(backup)+'"':''}>`:'';
  function still(t,eager=false){
   const {backdrop,poster}=art[t.id]||{};
   return image(backdrop||poster,eager,backdrop&&poster);
  }
  function titleLink(t,content,style){
   return owned.has(t.id)?`<button type="button" class="${style}" data-recap-id="${esc(t.id)}">${content}</button>`
    :`<div class="${style}">${content}</div>`;
  }
  // The diary keeps every viewing. A person's gallery has one tile per
  // title, with the latest viewing date and time across all its entries.
  function card(entry,summary,role){
   const t=byId.get(entry.id),year=entry.year||t.year;
   const seconds=summary?summary.seconds:entry.seconds??entry.duration;
   const duration=seconds?(!summary&&entry.seconds==null?'≈ ':'')+time(seconds):'Runtime unknown';
   const views=summary?history.get(t.id).length:1;
   const label=views>1?views+' entries':entry.rewatch?'Rewatch':'';
   const link=/^https:\/\/(?:www\.)?(?:letterboxd\.com|boxd\.it)\//i.test(entry.uri)?
    `<a href="${esc(entry.uri)}" aria-label="Open log for ${esc(t.title)}" target="_blank" rel="noopener noreferrer">${icon('external')}</a>`:'';
   const remove=tab==='log'?`<button type="button" data-remove-viewing="${esc(entry.key)}" title="Remove from stats"
    aria-label="Remove ${esc(entry.title)} on ${viewingDate(entry)} from stats">${icon('circle-minus')}</button>`:'';
   return `<article class="recap-card">${titleLink(t,`<span class="recap-still">${icon('film')}${still(t)}
     <span class="recap-flags">${label?'<span>'+label+'</span>':''}</span>
     <span class="recap-date"><time datetime="${esc(entry.date)}">${viewingDate(entry)}</time>${duration}</span>
    </span><strong>${esc(summary?t.title:entry.title)}${year?' <span>'+esc(year)+'</span>':''}</strong>
    ${role?'<span class="recap-role">'+esc(role)+'</span>':''}`,'recap-title')}${link}${remove}</article>`;
  }
  const members=(key,name)=>stats.credits[key][name].ids.map(id=>byId.get(id));
  function list(rows,roles){
   return `<div class="recap-grid">${rows.map(t=>card(history.get(t.id)[0],t,roles?.[t.id])).join('')}</div>`;
  }
  function dailySection(date){
   const rows=daily[date],stamp=new Date(date+'T00:00:00');
   const duration=(seconds,estimated)=>seconds?(estimated?'≈ ':'')+elapsed(seconds):'Time unknown';
   const items=rows.map(row=>{
    const type=row.kind==='movie'?'Movie':'TV show';
    const status=finishLabel(row,date);
    return titleLink(row,`<span class="recap-thumb">${icon('film')}${still(row)}</span>
     <span class="daily-title"><strong>${esc(row.title)}</strong><span>${type}${row.year?' · '+esc(row.year):''}</span></span>
     <span class="daily-finish">${esc(status)}</span>
     <strong class="daily-length">${duration(row.seconds,row.estimated)}</strong>`,'daily-row');
   }).join('');
   return `<section class="daily-section" data-date="${date}" tabindex="-1">
    <div class="daily-total"><h3><time datetime="${date}">${weekday.format(stamp)}, ${dateText.format(stamp)}</time></h3>
     <strong>${duration(calendar[date],rows.some(r=>r.estimated))}</strong></div>
    <div class="daily-rows">${items}</div></section>`;
  }
  function dailyReport(preview=false){
   const more=preview?`<button type="button" data-view-all="daily">View all ${plural(days,'day')}${icon('arrow')}</button>`:'';
   const note=!preview&&diary.estimated?'<span>≈ Includes estimated runtime</span>':'';
   const count=preview?'':' <span>'+plural(days,'active day')+'</span>';
   return `<section class="daily-report"><div class="recap-heading"><h2>Daily activity${count}</h2>${more}${note}</div>
    ${(preview?dates.slice(0,1):dates).map(dailySection).join('')}</section>`;
  }
  const frames=montage(titles,art);
  function overview(){
   const label=diary.estimated?'Estimated watch time':'Watch time';
   const item=(value,unit)=>`<div><dt>${unit}</dt><dd>${value}</dd></div>`;
   const split=types.movie&&types.series?`<p class="recap-split">Movies ${time(types.movie)} &nbsp; · &nbsp; TV ${time(types.series)}</p>`:'';
   const duration=total?time(total).replace(/([hms])/g,'<span>$1</span>'):'Unknown';
   const rewatches=entries.filter(e=>e.rewatch).length;
   return `<section class="recap-hero">
    <div class="recap-montage" aria-hidden="true">${frames.map(src=>`<div>${image(src,true)}</div>`).join('')}</div>
    <div class="recap-lead">
     <p>${label}</p><div class="recap-duration">${duration}</div>${split}
     <dl>${movies?item(movies,movies===1?'Movie':'Movies'):''}${shows?item(shows,shows===1?'TV show':'TV shows'):''}
      ${item(days,days===1?'Active day':'Active days')}${item(plural(longest,'day'),'Longest streak')}
      ${rewatches?item(rewatches,rewatches===1?'Rewatch':'Rewatches'):''}</dl>
    </div>
   </section>`;
  }
  function heading(key,label,count){
   return `<div class="recap-heading"><h2>${label}</h2><button type="button" data-view-all="${key}">View all ${count}${icon('arrow')}</button></div>`;
  }
  function recent(){
   if(!entries.length)return '';
   return `<section>${heading('log','Recent viewings',entries.length)}
    <div class="recap-shelf">${entries.slice(0,5).map(e=>card(e)).join('')}</div></section>`;
  }
  function mostWatched(){
   const rows=titles.slice(0,5).filter(t=>t.seconds>0);
   if(!rows.length)return '';
   return `<section class="recap-top"><h2>Most watched</h2><div class="recap-shelf">
    ${rows.map((t,i)=>titleLink(t,`${still(t,true)}<span class="recap-caption">
     <b aria-hidden="true">${i+1}</b><span><strong>${esc(t.title)}</strong><span>${time(t.seconds)}</span></span></span>`,'recap-film')).join('')}
   </div></section>`;
  }

  function personRow(key,name,index,selected){
   const {ids,image:portrait}=stats.credits[key][name];
   const actor=key==='actors',face=/^https:\/\/image\.tmdb\.org\/t\/p\/w185\/[\w-]+\.jpg$/i.test(portrait);
   const initials=name.split(/\s+/).slice(0,2).map(n=>n[0]).join('');
   const art=actor?esc(initials)+(face?image(portrait):''):still(byId.get(ids[0]));
   return `<button type="button" class="recap-person" data-people="${key}" data-name="${esc(name)}" ${selected===undefined?'':'aria-pressed="'+(name===selected)+'"'}>
    <span class="recap-rank">${index+1}</span><span class="recap-thumb${actor?' recap-face':''}">${art}</span>
    <strong>${esc(name)}</strong><span>${plural(ids.length,actor?'title':'film')}</span></button>`;
  }
  function coverage(key){
   const actor=key==='actors',count=actor?titles.length:movies;
   const known=stats.coverage[key],what=actor?'Cast':'Directors';
   const note=actor&&progress?`<span class="recap-progress" role="status">${progress}</span>`:
    what+' available for '+known+' of '+plural(count,actor?'title':'film');
   const load=actor&&!progress&&stats.missing.length?`<button type="button" data-load-cast
    title="Send matched title IDs to TMDB to look up cast and cache the results">Load cast for ${stats.missing.length} more from TMDB</button>`:'';
   return `<p class="recap-coverage">${note} ${load}${actor&&creditError?'<br>'+creditError:''}</p>`;
  }
  function emptyPeople(key){
   if(key==='actors'&&progress)return '';
   return `<p class="empty-report">${key==='actors'?'No actors found in two or more titles.':'No directing credits found.'}</p>`;
  }
  function preview(key){
   const rows=stats.rankings[key];
   if(!rows.length&&key==='directors'&&!movies)return '';
   const head=rows.length?heading(key,categories[key],rows.length):`<h2>${categories[key]}</h2>`;
   return head+(rows.length?rows.slice(0,5).map(([name],i)=>personRow(key,name,i)).join(''):emptyPeople(key))+coverage(key);
  }
  function peopleView(key){
   const actors=key==='actors',label=actors?'actors':'directors';
   body.innerHTML=`<div class="recap-tools">
    <h2>${tabs[key]} <span role="status"></span></h2>
    <label class="recap-search">${icon('search')}<input type="search" placeholder="Search ${label} or titles" aria-label="Search ${label} or titles"></label>
    <label class="select-control"><select aria-label="Sort ${label}">
     <option value="rank">Most ${actors?'titles':'films'}</option><option value="time">Watch time</option><option value="name">Name A–Z</option>
    </select></label>
   </div>
   <div class="recap-explorer">
    <div class="recap-directory"><div class="recap-names"></div><div class="recap-source"></div></div>
    <section class="recap-gallery" aria-live="polite"></section>
   </div>`;
   const names=body.querySelector('.recap-names'),gallery=body.querySelector('.recap-gallery');
   const q=body.querySelector('input'),sort=body.querySelector('select'),count=body.querySelector('[role=status]');
   let manual=!!person;
   function pick(name){
    person=name;
    for(const b of names.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.name===name));
    if(!name){
     gallery.innerHTML=stats.rankings[key].length?'<p class="empty-report">No matches.</p>':emptyPeople(key);
     return;
    }
    const titles=members(key,name).sort((a,b)=>history.get(b.id)[0].date.localeCompare(history.get(a.id)[0].date));
    const seconds=titles.reduce((s,t)=>s+t.seconds,0);
    const summary=[plural(titles.length,actors?'title':'film'),seconds&&time(seconds)].filter(Boolean);
    gallery.innerHTML=`<div class="recap-heading"><h2>${esc(name)}</h2><span>${summary.join(' · ')}</span></div>${list(titles,stats.credits[key][name].roles)}`;
    gallery.scrollTop=0;
   }
   function draw(){
    const term=searchKey(q.value),all=stats.rankings[key];
    const rows=all.filter(([name])=>!term||searchKey(name).includes(term)||members(key,name).some(t=>searchKey(t.title).includes(term)));
    if(sort.value==='name')rows.sort(([a],[b])=>a.localeCompare(b));
    if(sort.value==='time')rows.sort((a,b)=>b[1]-a[1]);
    count.textContent=rows.length===all.length?rows.length:rows.length+' of '+all.length;
    if(!rows.some(([name])=>name===person))person=rows[0]?.[0];
    names.innerHTML=rows.map(([name],i)=>personRow(key,name,i,person)).join('');
    body.querySelector('.recap-source').innerHTML=(actors?'<span>Actors in at least two titles</span>':'')+coverage(key);
    pick(person);
    names.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
   }
   names.onclick=e=>{
    const b=e.target.closest('button');
    if(b){manual=true;pick(b.dataset.name);}
   };
   q.oninput=sort.onchange=()=>{person=null;manual=false;draw();};
   refreshPeople=()=>{
    const focused=names.contains(document.activeElement);
    if(!manual&&!focused)person=null;
    draw();
    if(focused)names.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
   };
   draw();
  }
  const shown=new Set([...frames,...entries.slice(0,5).map(t=>art[t.id]?.backdrop)]);
  function categoriesRow(key){
   const rows=stats.rankings[key];
   if(!rows.length)return '';
   return `<section class="recap-category"><h2>${categories[key]}</h2>
    <div class="recap-shelf">${rows.map(([name,seconds])=>{
     const matches=members(key,name);
     const pick=matches.find(t=>art[t.id]?.backdrop&&!shown.has(art[t.id].backdrop))||matches[0];
     shown.add(art[pick.id]?.backdrop);
     return `<button type="button" class="recap-film" aria-expanded="false" data-category="${key}" data-name="${esc(name)}">
       ${still(pick)}<span class="recap-caption"><span><strong>${esc(name)}</strong>
       <span>${plural(matches.length,'title')} · ${time(seconds)}</span></span>${icon('chevron')}</span></button>`;
    }).join('')}</div><div class="recap-selection"></div>
   </section>`;
  }
  function allTime(){
   const count=plural(stats.watched,'title')+' marked watched';
   if(!stats.filmographies.length)return stats.watched?`<p class="recap-footer">All time · ${count}</p>`:'';
   const films=stats.filmographies.map(([name,n])=>`<li>${esc(name)} · ${plural(n,'film')}</li>`).join('');
   return `<section class="recap-library"><div class="recap-heading"><h2>All-time library</h2><span>${count}</span></div>
    <details><summary>Full filmographies watched · ${stats.filmographies.length}</summary><ul>${films}</ul></details></section>`;
  }
  refreshPeople=null;
  root.querySelector('[data-tab=log] span').textContent=entries.length;
  body.dataset.tab=tab;
  if(!days){
   body.innerHTML=`<p class="empty-report">No dated viewing history for this profile.</p>${allTime()}`;
  }else if(tab==='daily')body.innerHTML=dailyReport();
  else if(tab==='log'&&!entries.length)body.innerHTML='<p class="empty-report">No completed movies or TV viewings in this period.</p>';
  else if(tab==='log')diaryReport(body,entries,card,time,logControls);
  else if(tab==='actors'||tab==='directors')peopleView(tab);
  else{
   const activity=month?monthCalendar(year,month,calendar,daily,still,esc):
    !year&&stats.years.length>1?yearlyActivity(calendar):yearChart(months,year||stats.years[0]);
   body.innerHTML=`${overview()}${dailyReport(true)}${recent()}
    <div class="recap-columns">${activity}<section class="recap-directors"></section><section class="recap-actors"></section></div>
    ${mostWatched()}${categoriesRow('genres')}${categoriesRow('decades')}${allTime()}`;
   refreshPeople=()=>{
    for(const key of ['directors','actors'])body.querySelector('.recap-'+key).innerHTML=preview(key);
   };
   refreshPeople();
  }
  body.onclick=event=>{
   const b=event.target.closest('button');
   if(!b)return;
   const {recapId,period,day,viewAll,people,name,category}=b.dataset;
   if(b.dataset.removeViewing){
    const entry=entries.find(e=>e.key===b.dataset.removeViewing);
    if(entry&&!body.hasAttribute('aria-busy'))removeViewing(entry,b);
    return;
   }
   if(recapId){detail(recapId);return;}
   if(b.hasAttribute('data-load-cast')){void loadCredits();return;}
   if(viewAll||people&&tab==='overview'){
    changeTab(viewAll||people,name);
    (body.querySelector('.recap-person[aria-pressed=true]')||root.querySelector('[data-tab="'+tab+'"]')).focus({preventScroll:true});
    return;
   }
   if(period){
    logControls={};
    select.value=period;
    select.focus({preventScroll:true});
    void show();
   }
   if(category){
    const section=b.closest('.recap-category'),target=section.querySelector('.recap-selection');
    const active=b.getAttribute('aria-expanded')==='true';
    for(const button of section.querySelectorAll('[data-category]'))button.setAttribute('aria-expanded',String(!active&&button===b));
    target.innerHTML=active?'':list(members(category,name));
   }
   if(day){
    changeTab('daily');
    const target=body.querySelector('[data-date="'+day+'"]');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
   }
  };
 }
 body.addEventListener('error',event=>{
  const img=event.target;
  if(!img.matches('img'))return;
  if(img.dataset.backup){img.src=img.dataset.backup;delete img.dataset.backup;}
  else img.remove();
 },true);
 for(const b of root.querySelectorAll('.recap-tabs button'))b.onclick=()=>changeTab(b.dataset.tab);
 select.onchange=()=>{logControls={};void show();};
 void show();
}
