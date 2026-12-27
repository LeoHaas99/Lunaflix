const $=s=>document.querySelector(s);

// Library pages share the regular navigation. Moving from a title to an
// actor's credits keeps the originating page, filters and scroll position.
export function libraryPages({library,detail}){
 const main=$('main'),page=$('#insights'),body=$('#insightBody'),back=$('#insightBack');
 const title=$('#insightTitle'),label=$('#insightKicker');
 const stack=[],previousNav=[],search=$('#search');
 const scroller=()=>body.querySelector('.shelf-results')||page;
 function setSearch(input){
  $('#shelfSearch')?.remove();
  search.hidden=!!input;
  if(input)search.after(input);
 }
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
  page.hidden=true;body.replaceChildren();setSearch(null);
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
   stack.push({from,prev:page.hidden?null:{name:title.textContent,kicker:label.textContent,kind:page.dataset.page,root:body.firstChild,top:scroller().scrollTop,query:$('#shelfSearch')}});
   if($('#details').open)$('#details').close();
  }else stack.length=0;
  const root=document.createElement('div');
  if(kind==='watchlist'||kind==='actor'){
   const input=document.createElement('input');
   input.id='shelfSearch';input.type='search';
   input.placeholder=kind==='watchlist'?'Search watchlist':'Search titles or roles';
   input.setAttribute('aria-label',input.placeholder);
   setSearch(input);
  }else setSearch(null);
  body.replaceChildren(root);display(name,kicker,kind);
  page.scrollTop=0;window.scrollTo({top:0,behavior:'instant'});
  requestAnimationFrame(()=>{if(root.isConnected&&!$('dialog[open]'))back.focus({preventScroll:true});});
  return root;
 }
 back.onclick=()=>{
  const last=stack.pop();
  if(last?.prev){
   const {name,kicker,kind,root,top,query}=last.prev;
   display(name,kicker,kind);body.replaceChildren(root);setSearch(query);scroller().scrollTop=top;
  }else leave(true);
  if(last?.from){
   detail(last.from.id);
   last.from.focus();
  }
 };
 document.addEventListener('click',e=>{
  if(e.target.closest('#navSearch')&&$('#shelfSearch'))return;
  if(!page.hidden&&e.target.closest('#libraryNav [data-view],#navDirectors,#navSearch,.rail .brand,.topbar .brand,#favoriteList'))leave();
 },true);
 $('#search').addEventListener('focus',()=>leave());
 return {open,sync(id){if(viewer!==id)leave();viewer=id;}};
}
