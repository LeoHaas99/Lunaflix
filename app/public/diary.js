const longDate=value=>new Date(value+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function diaryReport(body,diary,esc,time){
 const entries=diary.entries;
 if(!entries.length)return;
 const card=document.createElement('section');card.className='diary-report';
 const likes=entries.filter(r=>r.liked).length;
 const notes=[];
 if(diary.unknown)notes.push(diary.unknown+' without a known runtime');
 if(diary.overlaps)notes.push(diary.overlaps+' already counted from playback');
 if(entries.some(r=>r.liked!=null))notes.push(likes+' liked');
 const cell=(n,label)=>'<span><b>'+esc(n)+'</b> '+label+'</span>';
 card.innerHTML='<details><summary>Movie logs · '+entries.length+' viewings</summary><div class="log-totals">'+
  cell(entries.filter(r=>r.rewatch).length,'rewatches')+'</div>'+
  '<p class="report-note"></p><div class="report-filters"><input type="search" placeholder="Search this period" aria-label="Search diary"><select aria-label="Filter diary"><option>All entries</option><option>Rewatches</option><option>Liked</option><option>Reviews</option><option>Missing runtime</option></select></div><div class="diary-list"></div></details>';
 card.querySelector('p').textContent=notes.join(' · ');
 const list=card.querySelector('.diary-list'),q=card.querySelector('input'),filter=card.querySelector('select');
 const details=card.querySelector('details');
 function draw(){
  const match=[()=>true,e=>e.rewatch,e=>e.liked,e=>e.reviewed,e=>!e.duration&&!e.overlap][filter.selectedIndex];
  const rows=entries.filter(e=>match(e)&&e.title.toLowerCase().includes(q.value.trim().toLowerCase()));
  list.replaceChildren();
  if(!rows.length)list.textContent='No diary entries match.';
  let offset=0;
  function more(){
   list.querySelector('button')?.remove();
   for(const entry of rows.slice(offset,offset+50)){
    const row=document.createElement('article');
    const label=esc(entry.title)+(entry.year?' ('+esc(entry.year)+')':'');
    const name=entry.uri?'<a href="'+esc(entry.uri)+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>':label;
    const facts=[entry.rewatch&&'Rewatch',entry.liked&&'Liked',entry.reviewed&&'Reviewed',
     entry.overlap?'Playback counted':entry.duration?'≈ '+time(entry.duration):'Runtime unavailable'].filter(Boolean);
    row.innerHTML='<time>'+longDate(entry.date)+'</time><div><strong>'+name+'</strong><small>'+esc(facts.join(' · '))+'</small></div>';
    list.append(row);
   }
   offset+=50;
   if(offset<rows.length){
    const next=document.createElement('button');next.className='secondary';next.textContent='Show more';next.onclick=more;list.append(next);
   }
  }
  more();
 }
 q.oninput=filter.onchange=draw;
 details.ontoggle=()=>{if(details.open)draw();};
 body.append(card);
}
