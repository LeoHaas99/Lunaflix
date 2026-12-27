const monthLabel=date=>new Date(date+'T00:00:00').toLocaleDateString('en-GB',{month:'long',year:'numeric'});
const duration=e=>e.seconds??e.duration;
export const rating=e=>Number(e.rating)||0;
export const searchKey=text=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();

export function logEntries({entries,playback}){
 return entries.concat(playback).sort((a,b)=>b.date.localeCompare(a.date)||(b.at||0)-(a.at||0));
}

export function filterLog(entries,term,filter,sort){
 const key=searchKey(term);
 const rows=entries.filter(e=>(!key||searchKey(e.title+' '+(e.year||'')).includes(key))&&
  (filter==='all'||(filter==='missing'?!duration(e):e[filter])));
 if(sort==='oldest')rows.sort((a,b)=>a.date.localeCompare(b.date)||(a.at||0)-(b.at||0));
 if(sort==='rating')rows.sort((a,b)=>rating(b)-rating(a));
 if(sort==='time')rows.sort((a,b)=>duration(b)-duration(a));
 return rows;
}

export function diaryReport(body,entries,card,time,controls={}){
 const filters=[['all','All entries'],['rewatch','Rewatches'],['liked','Liked'],['reviewed','Reviewed'],['rating','Rated'],['missing','Missing runtime']]
  .filter(([key])=>key==='all'||entries.some(e=>key==='missing'?!duration(e):e[key]));
 body.innerHTML=`<div class="recap-tools">
  <h2>Viewing log <span role="status"></span></h2>
  <label class="recap-search"><svg class="icon" aria-hidden="true"><use href="/icons.svg#search"/></svg>
   <input type="search" placeholder="Search titles or years" aria-label="Search viewing log"></label>
  <label class="select-control" ${filters.length===1?'hidden':''}><select aria-label="Filter viewing log">
   ${filters.map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select></label>
  <label class="select-control"><select aria-label="Sort viewing log">
   <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
   ${entries.some(rating)?'<option value="rating">Highest rated</option>':''}<option value="time">Longest first</option>
  </select></label>
 </div><div class="diary-list"></div>`;
 const list=body.lastChild,q=body.querySelector('input'),[filter,sort]=body.querySelectorAll('select');
 const count=body.querySelector('[role=status]');
 q.value=controls.term||'';
 if(controls.filter)filter.value=controls.filter;
 if(controls.sort)sort.value=controls.sort;
 if(!filter.value)filter.value='all';
 if(!sort.value)sort.value='newest';
 function draw(){
  Object.assign(controls,{term:q.value,filter:filter.value,sort:sort.value});
  const rows=filterLog(entries,q.value,filter.value,sort.value);
  count.textContent=rows.length===entries.length?rows.length:rows.length+' of '+entries.length;
  body.scrollTop=0;
  if(!rows.length){list.innerHTML='<p class="empty-report">No entries match.</p>';return;}
  const grid=group=>`<div class="recap-grid">${group.map(e=>card(e)).join('')}</div>`;
  if(sort.value==='time'||sort.value==='rating'){list.innerHTML=grid(rows);return;}
  const months=new Map();
  for(const row of rows){
   const key=row.date.slice(0,7);
   if(!months.has(key))months.set(key,[]);
   months.get(key).push(row);
  }
  list.innerHTML=[...months.values()].map(group=>{
   const total=group.reduce((s,e)=>s+duration(e),0);
   return `<section><h3>${monthLabel(group[0].date)} <span>${group.length} ${group.length===1?'entry':'entries'}${total?' · '+time(total):''}</span></h3>
    ${grid(group)}</section>`;
  }).join('');
 }
 q.oninput=filter.onchange=sort.onchange=draw;
 draw();
}
