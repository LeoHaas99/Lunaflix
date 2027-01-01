import {yearLabel} from './release-dates.js';

// Keep the catalogue's order, including gaps between years and an incomplete last row.
export function movieYearRows(years,columns){
 if(!Number.isInteger(columns)||columns<1)return [];
 const rows=[];
 for(let start=0;start<years.length;start+=columns){
  const first=years[start],end=Math.min(start+columns,years.length),last=years[end-1];
  const changes=[];
  if(first!==last)for(let i=start;i<end;i++){
   if(i===start||years[i]!==years[i-1])changes.push(i);
  }
  rows.push({start,label:first===last?first:first+' → '+last,changes});
 }
 return rows;
}

export function connectMovieYears(grid){
 // TV navigation indexes the direct children of the grid. Keep all labels outside it.
 const viewport=grid.parentElement,rail=document.createElement('div');
 rail.className='movie-years';
 rail.setAttribute('aria-hidden','true');
 const entries=new Map();
 let years=[],active;
 function select(card){
  const next=entries.get(card);
  if(next===active)return;
  if(active)active.card.classList.remove('current-year');
  if(active?.row!==next?.row){
   if(active){
    const {row}=active;
    row.node.classList.remove('current');
    row.value.textContent=row.label;
    for(const marker of row.markers)delete marker.card.dataset.yearStart;
   }
   if(next){
    next.row.node.classList.add('current');
    for(const marker of next.row.markers)marker.card.dataset.yearStart=marker.year;
   }
  }
  active=next;
  if(next){
   next.row.value.textContent=next.year;
   card.classList.add('current-year');
  }
 }
 function layout(){
  if(!years.length||!grid.offsetWidth)return;
  const columns=getComputedStyle(grid).gridTemplateColumns.split(/\s+/).length;
  const rows=movieYearRows(years,columns);
  // Read the unscaled card positions together so hovering never shifts the year column.
  for(const row of rows){
   const first=grid.children[row.start];
   row.top=first.offsetTop;
   row.height=first.offsetHeight;
  }
  const previous=active?.card;
  select(null);
  entries.clear();
  for(const row of rows){
   row.node=document.createElement('div');
   row.node.style.top=row.top+'px';
   row.node.style.height=row.height+'px';
   row.value=document.createElement('strong');
   row.value.textContent=row.label;
   row.node.append(row.value);
   if(row.changes.length){
    const range=document.createElement('span');
    range.textContent=row.label;
    row.node.append(range);
   }
   for(let i=row.start;i<Math.min(row.start+columns,years.length);i++){
    const card=grid.children[i];
    entries.set(card,{row,card,year:years[i]});
   }
   row.markers=row.changes.map(i=>entries.get(grid.children[i]));
  }
  rail.replaceChildren(...rows.map(r=>r.node));
  select(previous||document.activeElement);
  if(!active&&!document.documentElement.dataset.remote)select(grid.querySelector('.card:hover'));
 }
 const observer=new ResizeObserver(layout);
 grid.addEventListener('focusin',e=>select(e.target));
 grid.addEventListener('focusout',()=>select(null));
 function point(e){
  if(!years.length||e.pointerType==='touch')return;
  // A parked pointer can cross cards while the remote scrolls the grid.
  if(document.documentElement.dataset.remote&&!e.movementX&&!e.movementY)return;
  select(e.target.closest('.card'));
 }
 grid.addEventListener('pointerover',point);
 grid.addEventListener('pointermove',point);
 grid.addEventListener('pointerleave',()=>select(document.activeElement));
 return (movies,artwork)=>{
  if(!years.length&&!movies?.length)return;
  observer.disconnect();
  // render() has replaced every card, including the previous selection.
  entries.clear();
  active=null;
  years=(movies||[]).map(g=>yearLabel(g,artwork?.[g.id])||'?');
  viewport.classList.toggle('with-years',years.length>0);
  rail.replaceChildren();
  if(!years.length){rail.remove();return;}
  viewport.append(rail);
  observer.observe(grid);
 };
}
