const longDate=value=>new Date(value+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function diaryReport(body,diary,esc,time,still,owned){
 const entries=diary.entries.concat(diary.playback||[]).sort((a,b)=>b.date.localeCompare(a.date));
 if(!entries.length)return;
 const card=document.createElement('details');
 card.className='diary-report';
 const filters=[
  ['All entries',()=>true],['Rewatches',e=>e.rewatch],['Liked',e=>e.liked],
  ['Reviews',e=>e.reviewed],['Missing runtime',e=>!e.duration&&!e.seconds]
 ].filter(([,match])=>entries.some(match));
 card.innerHTML=`<summary>Viewing log · ${entries.length} ${entries.length===1?'entry':'entries'}</summary>
  <div class="report-filters"><input type="search" placeholder="Search this period" aria-label="Search viewing log">
   <select aria-label="Filter viewing log" ${filters.length===1?'hidden':''}>${filters.map(([name])=>`<option>${name}</option>`).join('')}</select>
  </div><div class="diary-list"></div>`;
 const list=card.lastChild,q=card.querySelector('input'),filter=card.querySelector('select');
 function draw(){
  const match=filters[filter.selectedIndex][1],term=q.value.trim().toLowerCase();
  const rows=entries.filter(e=>match(e)&&e.title.toLowerCase().includes(term));
  list.replaceChildren();
  if(!rows.length)list.textContent='No entries match.';
  let offset=0;
  function more(){
   const previous=list.querySelector('.secondary');
   const refocus=previous&&previous===document.activeElement;
   previous?.remove();
   let first;
   for(const entry of rows.slice(offset,offset+30)){
    const local=owned.has(entry.id);
    const row=document.createElement('article');
    const label=esc(entry.title)+(entry.year?' ('+esc(entry.year)+')':'');
    const name=local?`<button type="button" data-recap-id="${esc(entry.id)}">${label}</button>`:label;
    const link=entry.uri?`<a href="${esc(entry.uri)}" aria-label="Open log for ${esc(entry.title)}" target="_blank" rel="noopener noreferrer">↗</a>`:'';
    const duration=entry.seconds!=null?time(entry.seconds):entry.duration?'≈ '+time(entry.duration):'Runtime unknown';
    const facts=[duration,entry.rewatch&&'Rewatch',entry.liked&&'Liked',entry.reviewed&&'Reviewed'].filter(Boolean);
    row.innerHTML=`<span class="recap-thumb">${still(entry)}</span><div>
     <strong>${name}</strong> ${link}
     <small><time datetime="${esc(entry.date)}">${longDate(entry.date)}</time> · ${esc(facts.join(' · '))}</small></div>`;
    list.append(row);
    first??=row.querySelector('button,a');
   }
   offset+=30;
   if(offset<rows.length){
    const next=document.createElement('button');next.className='secondary';next.textContent='Show more';next.onclick=more;list.append(next);
   }
   if(refocus)first?.focus();
  }
  more();
 }
 q.oninput=filter.onchange=draw;
 card.ontoggle=()=>{if(card.open&&!list.childNodes.length)draw();};
 body.append(card);
}
