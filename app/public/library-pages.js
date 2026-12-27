const $=s=>document.querySelector(s);

// Library pages share the regular navigation. Moving from a title to an
// actor's credits keeps the originating page, filters and scroll position.
export function libraryPages({library,detail}){
 const main=$('main'),page=$('#insights'),body=$('#insightBody'),back=$('#insightBack');
 const title=$('#insightTitle'),label=$('#insightKicker');
 const stack=[],previousNav=[];
 let viewer,returnTo,previousY=0;
 function display(name,kicker,kind){
  title.textContent=name;label.textContent=kicker;page.dataset.page=kind;
  main.dataset.page=kind;
  main.classList.add('reading-page');
  page.hidden=false;
  for(const [id,active] of [['openWatchlist',kind==='watchlist'],['navStats',kind==='stats']]){
   $('#'+id).classList.toggle('active',active);
   if(active)$('#'+id).setAttribute('aria-current','page');
   else $('#'+id).removeAttribute('aria-current');
  }
 }
 function leave(restore=false){
  if(page.hidden)return;
  stack.length=0;
  page.hidden=true;body.replaceChildren();
  main.classList.remove('reading-page');delete main.dataset.page;
  for(const b of [$('#openWatchlist'),$('#navStats')]){
   b.classList.remove('active');b.removeAttribute('aria-current');
  }
  for(const b of previousNav.splice(0)){
   b.classList.add('active');b.setAttribute('aria-current','page');
  }
  if(restore){
   window.scrollTo({top:previousY,behavior:'instant'});
   if(returnTo?.isConnected)returnTo.focus({preventScroll:true});
  }
 }
 function open(name,kicker=library().profile.name,from=null){
  const kind=from?'actor':name==='Watchlist'?'watchlist':name==='Library health'?'health':'stats';
  if($('#toolsDialog').open)$('#toolsDialog').close();
  if(page.hidden){
   for(const b of document.querySelectorAll('#libraryNav button.active')){
    previousNav.push(b);b.classList.remove('active');b.removeAttribute('aria-current');
   }
   previousY=window.scrollY;
   returnTo=from?null:document.activeElement;
  }
  if(from){
   stack.push({from,prev:page.hidden?null:{name:title.textContent,kicker:label.textContent,kind:page.dataset.page,root:body.firstChild,top:page.scrollTop}});
   if($('#details').open)$('#details').close();
  }else stack.length=0;
  const root=document.createElement('div');
  body.replaceChildren(root);display(name,kicker,kind);
  page.scrollTop=0;window.scrollTo({top:0,behavior:'instant'});
  requestAnimationFrame(()=>{if(root.isConnected&&!$('dialog[open]'))back.focus({preventScroll:true});});
  return root;
 }
 back.onclick=()=>{
  const last=stack.pop();
  if(last?.prev){
   const {name,kicker,kind,root,top}=last.prev;
   display(name,kicker,kind);body.replaceChildren(root);page.scrollTop=top;
  }else leave(true);
  if(last?.from){
   detail(last.from.id);
   last.from.focus();
  }
 };
 document.addEventListener('click',e=>{
  if(!page.hidden&&e.target.closest('#libraryNav [data-view],#navDirectors,#navSearch,.rail .brand,.topbar .brand,#favoriteList'))leave();
 },true);
 $('#search').addEventListener('focus',()=>leave());
 return {open,sync(id){if(viewer!==id)leave();viewer=id;}};
}
