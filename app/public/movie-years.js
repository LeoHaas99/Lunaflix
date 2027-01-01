import {yearLabel} from './release-dates.js';

// Keep the catalogue's order, including gaps between years and an incomplete last row.
export function movieYearRows(years,columns){
 if(!Number.isInteger(columns)||columns<1)return [];
 const rows=[];
 for(let start=0;start<years.length;start+=columns){
  const first=years[start],last=years[Math.min(start+columns,years.length)-1];
  rows.push({start,label:first===last?first:first+' → '+last,mixed:first!==last});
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
  if(active?.row!==next?.row){
   if(active){
    const {row}=active;
    row.node.classList.remove('current');
    if(row.mixed)row.value.textContent=row.label;
   }
   next?.row.node.classList.add('current');
  }
  if(next&&next.row.value.textContent!==next.year)next.row.value.textContent=next.year;
  active=next;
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
  active=null;
  entries.clear();
  for(const row of rows){
   row.node=document.createElement('div');
   row.node.style.top=row.top+'px';
   row.node.style.height=row.height+'px';
   row.value=document.createElement('strong');
   row.value.textContent=row.label;
   row.node.append(row.value);
   if(row.mixed){
    const range=document.createElement('span');
    range.textContent=row.label;
    row.node.append(range);
   }
   for(let i=row.start;i<Math.min(row.start+columns,years.length);i++){
    const card=grid.children[i];
    entries.set(card,{row,card,year:years[i]});
   }
  }
  rail.replaceChildren(...rows.map(r=>r.node));
  select(previous||document.activeElement);
  if(!active&&!document.documentElement.dataset.remote)select(grid.querySelector('.card:hover'));
 }
 const observer=new ResizeObserver(layout);
 grid.addEventListener('focusin',e=>select(e.target));
 grid.addEventListener('focusout',e=>select(e.relatedTarget));
 function point(e){
  if(!years.length||e.pointerType==='touch')return;
  // Remote scrolling can fire pointerover under a parked mouse. The first
  // real pointermove can report zero movement when the cursor reappears.
  if(e.type==='pointerover'&&document.documentElement.dataset.remote)return;
  // Keep the last year while crossing a gap. Only leaving the grid ends the hover.
  const card=e.target.closest('.card');
  if(card)select(card);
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
