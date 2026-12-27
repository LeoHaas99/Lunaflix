import {diaryReport} from './diary.js';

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

function yearChart(months){
 const peak=months.reduce((a,b)=>a.seconds>b.seconds||a.seconds===b.seconds&&a.days>=b.days?a:b);
 const caption=m=>monthName(m.number)+' · '+(m.seconds?time(m.seconds):'Runtime unknown')+' · '+plural(m.days,'active day');
 function shortTime(s){
  if(s>=3600)return Math.round(s/360)/10+'h';
  if(s>=60)return Math.floor(s/60)+'m';
  return s?time(s):'–';
 }
 return `<section class="recap-activity">
  <h2>Monthly activity</h2>
  <div class="recap-histogram">${months.map(m=>{
   const label=monthName(m.number,'short');
   if(!m.days)return `<span><i></i>${label}</span>`;
   const height=Math.max(2,100*m.seconds/Math.max(1,peak.seconds));
   return `<button type="button" data-month="${m.number}" aria-label="${caption(m)}" ${m===peak?'class="peak"':''}>
    <span class="bar-space"><b style="height:${height}%"><em>${shortTime(m.seconds)}</em></b></span>${label}</button>`;
  }).join('')}</div>
  <p class="recap-peak">${peak.seconds?'Busiest month':'Most active days'} <strong>${caption(peak)}</strong></p>
 </section>`;
}

function monthCalendar(year,month,calendar,titles,still,esc){
 const start=(new Date(year,month-1,1).getDay()+6)%7;
 let grid=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<b>${d}</b>`).join('');
 for(let i=0;i<start;i++)grid+='<span></span>';
 for(let d=1;d<=new Date(year,month,0).getDate();d++){
  const date=year+'-'+pad(month)+'-'+pad(d);
  if(!Object.hasOwn(calendar,date)){grid+=`<span>${d}</span>`;continue;}
  const rows=titles.filter(t=>Object.hasOwn(t.days,date)).sort((a,b)=>b.days[date]-a.days[date]);
  const label=dayLabel(date)+' · '+(calendar[date]?time(calendar[date]):'Runtime unknown')+' · '+rows.map(t=>t.title).join(', ');
  grid+=`<button type="button" data-day="${date}" aria-pressed="false" title="${esc(label)}" aria-label="${esc(label)}">
   ${still(rows[0])}<strong>${d}</strong></button>`;
 }
 return `<section class="recap-activity">
  <div class="recap-heading"><h2>${monthName(month)} ${year}</h2><button type="button" data-month="0">Full year</button></div>
  <div class="recap-calendar">${grid}</div><div class="recap-day"></div>
 </section>`;
}

export function viewingStatistics({open,api,library,groups,detail,esc}){
 const root=open('Viewing statistics');
 const now=new Date();
 root.innerHTML=`<div class="recap-period">
   <select aria-label="Year"></select>
   <select aria-label="Month"><option value="0">Year in review</option></select>
  </div><div class="recap-content" aria-busy="true"></div>`;
 const [year,month]=root.querySelectorAll('select'),body=root.lastChild;
 year.add(new Option(now.getFullYear(),now.getFullYear()));
 for(let m=1;m<=12;m++)month.add(new Option(monthName(m),m));
 let revision=0;
 async function show(){
  const stamp=++revision;
  body.setAttribute('aria-busy','true');
  try{
   const stats=await api('statistics',{year:+year.value,month:+month.value});
   if(!root.isConnected||stamp!==revision)return;
   for(const y of stats.years.sort().reverse())if(![...year.options].some(o=>o.value===y))year.add(new Option(y,y));
   paint(stats);
  }catch(error){
   if(stamp===revision)body.textContent=error.message;
  }finally{
   if(stamp===revision)body.removeAttribute('aria-busy');
  }
 }
 function paint(stats){
  const {titles,types,diary,calendar,credits,rankings}=stats;
  const {longest,months}=viewingPeriod(calendar);
  const art={...library().artwork},owned=new Set(groups().map(g=>g.id));
  for(const {id,backdrop} of diary.entries){
   if(backdrop&&!art[id]?.backdrop)art[id]={...art[id],backdrop};
  }
  const total=types.movie+types.series,days=Object.keys(calendar).length;
  const image=(src,eager=false,backup)=>src?`<img alt="" decoding="async" ${eager?'':'loading="lazy"'} src="${esc(src)}"${backup?' data-backup="'+esc(backup)+'"':''}>`:'';
  function still(t,eager=false){
   const {backdrop,poster}=art[t.id]||{};
   return image(backdrop||poster,eager,backdrop&&poster);
  }
  function thumbnail(content,face=false){
   return `<span class="recap-thumb${face?' recap-face':''}"><svg class="icon" aria-hidden="true"><use href="/icons.svg#film"/></svg>${content}</span>`;
  }
  function titleLink(t,content,style){
   return owned.has(t.id)?`<button type="button" class="${style}" data-recap-id="${esc(t.id)}">${content}</button>`
    :`<div class="${style}">${content}</div>`;
  }
  function list(rows,day){
   return rows.map(t=>{
    const seconds=day?t.days[day]:t.seconds;
    return titleLink(t,`${thumbnail(still(t))}<span>${esc(t.title)}</span>
     <span>${seconds?time(seconds):'Runtime unknown'}</span>`,'recap-item');
   }).join('');
  }
  const frames=montage(titles,art);
  function overview(){
   const label=diary.estimated?'Estimated watch time':'Watch time';
   const movies=titles.filter(t=>t.kind==='movie').length,shows=titles.length-movies;
   const item=(value,unit)=>`<div><dt>${unit}</dt><dd>${value}</dd></div>`;
   const split=movies&&shows?`<p class="recap-split">Movies ${time(types.movie)} &nbsp; · &nbsp; TV ${time(types.series)}</p>`:'';
   const duration=total?time(total).replace(/([hms])/g,'<span>$1</span>'):'Unknown';
   return `<section class="recap-hero">
    <div class="recap-montage" aria-hidden="true">${frames.map(src=>`<div>${image(src,true)}</div>`).join('')}</div>
    <div class="recap-lead">
     <p>${label}</p><div class="recap-duration">${duration}</div>${split}
     <dl>${movies?item(movies,movies===1?'Movie':'Movies'):''}${shows?item(shows,shows===1?'TV show':'TV shows'):''}
      ${item(days,days===1?'Active day':'Active days')}${item(plural(longest,'day'),'Longest streak')}</dl>
    </div>
   </section>`;
  }
  function mostWatched(){
   const rows=titles.slice(0,5).filter(t=>t.seconds>0);
   if(!rows.length)return '';
   return `<section class="recap-top"><h2>Most watched</h2><div class="recap-shelf">
    ${rows.map((t,i)=>titleLink(t,`${still(t,true)}<span class="recap-caption">
     <b aria-hidden="true">${i+1}</b><span><strong>${esc(t.title)}</strong><span>${time(t.seconds)}</span></span></span>`,'recap-film')).join('')}
   </div></section>`;
  }
  // Keep a new frame in each ranking wherever the period has enough artwork.
  const shown=new Set([...frames,...titles.slice(0,5).map(t=>art[t.id]?.backdrop)]);
  const members=(key,name)=>{
   const ids=new Set(credits[key][name].ids);
   return titles.filter(t=>ids.has(t.id));
  };
  function picture(rows){
   const withArt=rows.filter(t=>art[t.id]?.backdrop);
   const pick=withArt.find(t=>!shown.has(art[t.id].backdrop))||withArt[0]||rows[0];
   shown.add(art[pick.id]?.backdrop);
   return still(pick);
  }
  function people(key){
   const rows=rankings[key];
   if(!rows.length)return '';
   return `<section class="recap-ranking"><h2>${categories[key]}</h2>${rows.map(([name,seconds])=>{
    const {image:portrait}=credits[key][name],matches=members(key,name);
    const face=key==='actors'&&/^https:\/\/image\.tmdb\.org\/t\/p\/w185\/[\w-]+\.jpg$/i.test(portrait);
    return `<details><summary>
     ${thumbnail(face?image(portrait):picture(matches),face)}
     <span class="recap-meter"><span><strong>${esc(name)}</strong><span>${plural(matches.length,key==='directors'?'film':'title')} · ${time(seconds)}</span></span>
      <i><i style="width:${100*seconds/rows[0][1]}%"></i></i></span>
     <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron"/></svg></summary>
     <div class="recap-list">${list(matches)}</div></details>`;
   }).join('')}</section>`;
  }
  function categoriesRow(key){
   const rows=rankings[key];
   if(!rows.length)return '';
   return `<section class="recap-category"><h2>${categories[key]}</h2>
    <div class="recap-shelf">${rows.map(([name,seconds])=>{
     const matches=members(key,name);
     return `<button type="button" class="recap-film" aria-expanded="false" data-category="${key}" data-name="${esc(name)}">
       ${picture(matches)}<span class="recap-caption"><span><strong>${esc(name)}</strong>
       <span>${plural(matches.length,'title')} · ${time(seconds)}</span></span>
       <svg class="icon" aria-hidden="true"><use href="/icons.svg#chevron"/></svg></span></button>`;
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
  const activity=+month.value?monthCalendar(+year.value,+month.value,calendar,titles,still,esc):yearChart(months);
  const period=+month.value?monthName(+month.value)+' '+year.value:year.value;
  const content=days?`${overview()}${mostWatched()}
   <div class="recap-columns">${people('directors')}${activity}${people('actors')}</div>
   ${categoriesRow('genres')}${categoriesRow('decades')}`
   :`<p class="empty-report">No viewing history for ${esc(period)}.</p>`;
  body.innerHTML=content;
  diaryReport(body,diary,esc,time,t=>thumbnail(still(t)),owned);
  body.insertAdjacentHTML('beforeend',allTime());
  body.onclick=event=>{
   const b=event.target.closest('button');
   if(!b)return;
   const {recapId,month:m,day}=b.dataset;
   if(recapId){detail(recapId);return;}
   if(m!==undefined){
    month.value=m;
    root.closest('#insights').scrollTop=0;
    month.focus({preventScroll:true});
    void show();
   }
   if(b.dataset.category){
    const section=b.closest('.recap-category'),target=section.querySelector('.recap-selection');
    const active=b.getAttribute('aria-expanded')==='true';
    for(const button of section.querySelectorAll('[data-category]'))button.setAttribute('aria-expanded',String(!active&&button===b));
    target.innerHTML=active?'':list(members(b.dataset.category,b.dataset.name));
    if(!active)target.scrollIntoView({block:'nearest'});
   }
   if(day){
    const active=b.getAttribute('aria-pressed')==='true';
    for(const d of body.querySelectorAll('[data-day]'))d.setAttribute('aria-pressed',String(!active&&d===b));
    const target=body.querySelector('.recap-day');
    target.innerHTML=active?'':`<h3>${dayLabel(day)}</h3>${list(titles.filter(t=>Object.hasOwn(t.days,day)),day)}`;
    if(!active)target.scrollIntoView({block:'nearest'});
   }
  };
 }
 body.addEventListener('error',event=>{
  const img=event.target;
  if(!img.matches('img'))return;
  if(img.dataset.backup){img.src=img.dataset.backup;delete img.dataset.backup;}
  else img.remove();
 },true);
 year.onchange=month.onchange=show;
 void show();
}
