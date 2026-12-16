import {glyph} from './avatar-presets.js';

export function rowNavigation(row,controls){
 const [prev,next]=controls.children;
 function sync(){
  const end=row.scrollWidth-row.clientWidth;
  controls.hidden=end<=1;
  prev.disabled=row.scrollLeft<=1;
  next.disabled=row.scrollLeft>=end-1;
 }
 for(const button of [prev,next]){
  button.append(glyph('arrow'));
  button.onclick=()=>{
   const [first,second]=row.children;
   if(!second)return;
   const step=second.offsetLeft-first.offsetLeft;
   const count=Math.max(1,Math.floor(row.clientWidth/step));
   const behavior=matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
   row.scrollBy({left:(button===next?1:-1)*step*count,behavior});
  };
 }
 row.addEventListener('scroll',sync);
 new ResizeObserver(sync).observe(row);
 return sync;
}
