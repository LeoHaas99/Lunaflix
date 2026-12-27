import {landscapePageSize} from './cinema.js';
import {pageControl,shelfReturn} from './library-pages.js';
const $ = s => document.querySelector(s);
const root = document.documentElement;
const controls = 'button:not(:disabled),a[href],summary,select:not(:disabled),input:not(:disabled):not([type="hidden"]),textarea:not(:disabled),[tabindex="0"]';
const get = (k,d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const save = (k,v) => { try { localStorage.setItem(k,v); } catch {} };
const url = new URL(location.href);
const tvLaunch = url.searchParams.get('layout') === 'tv';
const tv = () => root.dataset.screen === 'tv';
const visible = el => !!el && !!el.getClientRects().length && !el.closest('[inert],[hidden]') && !el.disabled && (!el.closest('details:not([open])') || el.matches('summary'));
const all = el => [...el.querySelectorAll(controls)].filter(visible);
const activeNav = () => $('#libraryNav button[aria-current="page"]:is(#navStats,#openWatchlist)')||(cinema()?$('#navDirectors.active'):$('.rail #favoriteList [aria-current=page]'))||$('nav [data-view].active');
const cards = (grid=$('#grid')) => [...grid.querySelectorAll('.card,.folder-card')].filter(visible);
let onChange, lastMain, lastFocused, opener = new WeakMap(), stack = [];
let editor=null, nativeSelect=null, lastKey=0;
let railReturn=null, lastHeader=null, verticalFrom=null, verticalColumn=0;
const catalogue=()=>$('main').dataset.section!=='home';
const cinema=()=>root.dataset.look==='cinema';
const describe = el => {
 if (!el || el === document.body) return null;
 if (el.id) return '#' + CSS.escape(el.id);
 const attrs = ['id','folder','collectionId','saved','view','status','layout','viewer','avatar','addViewer','downloadPick','action','display','textSize','downloadCheck'];
 for (const a of attrs) if (Object.hasOwn(el.dataset,a)) {
  const attr = a.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
  return el.localName + (el.classList[0] ? '.'+CSS.escape(el.classList[0]) : '') + '[data-'+attr+'="'+CSS.escape(el.dataset[a])+'"]';
 }
 return null;
};
function focus(el,scroll=true) {
 if (!visible(el)) return false;
 el.focus({preventScroll:true});
 if(el.closest('#favoriteList')||el.closest('aside'))el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
 else if(el.closest('.topbar')) window.scrollTo({top:0,left:0,behavior:'instant'});
 else if(scroll&&catalogue()&&el.closest('#catalogueScroll')){
  const scroller=$('#catalogueScroll'),area=scroller.getBoundingClientRect(),r=el.getBoundingClientRect();
  const above=r.top-area.top-5,below=r.bottom-area.bottom+5;
  if(above<0 || (below>0&&r.height+10>scroller.clientHeight))scroller.scrollTop+=above;
  else if(below>0)scroller.scrollTop+=below;
 }else if(scroll) (el.closest('.daily-row')||el.closest('.continue-viewport')||el).scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
 return true;
}
export function resetCataloguePosition(){
 $('#catalogueScroll').scrollTop=0;lastMain=null;railReturn=null;verticalFrom=null;
}
function toTop(){
 if(visible($('#insights'))&&!topDialog()){($('#insights .shelf-results')||$('#insights')).scrollTop=0;return focus(pageControl(),false);}
 if(topDialog()||!$('#cardMenu')?.hidden)return false;
 resetCataloguePosition();
 if(tv()&&cinema()&&catalogue())railReturn=describe(viewControl());
 window.scrollTo({top:0,left:0,behavior:'instant'});focus($('#chooseProfile'),false);return true;
}
export function keepFocus(region) {
 const el=document.activeElement;
 if(!region.contains(el))return ()=>{};
 const selector=describe(el);
 return ()=>{if(!el.isConnected && (document.activeElement===document.body||document.activeElement===region.closest('dialog')))focus((selector&&region.querySelector(selector))||all(region)[0],false);};
}
function apply(mode,size){
 root.dataset.screen=mode==='tv'?'tv':'desktop';
 root.dataset.tvText=size==='extra'?'extra':'large';
 document.querySelectorAll('[data-display]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.display===root.dataset.screen)));
 document.querySelectorAll('[data-text-size]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.textSize===root.dataset.tvText)));
 $('#displaySwitch span').textContent=tv()?'Desktop layout':'TV layout';
 document.title=tv()?'Lunaflix TV — Your private cinema':'Lunaflix — Your private cinema';
 onChange?.();window.dispatchEvent(new Event('lunaflix-display'));
}
apply(tvLaunch?'tv':get('lunaflix.display','desktop'),get('lunaflix.tvText','large'));
function mode(value) {
 // A Moonlight window has its own launch choice. Changing it never changes the desktop default.
 if(!tvLaunch) save('lunaflix.display',value);
 apply(value,root.dataset.tvText);
}
$('#displaySwitch').onclick=()=>mode(tv()?'desktop':'tv');
document.querySelectorAll('[data-display]').forEach(b=>b.onclick=()=>mode(b.dataset.display));
document.querySelectorAll('[data-text-size]').forEach(b=>b.onclick=()=>{
 save('lunaflix.tvText',b.dataset.textSize);apply(root.dataset.screen,b.dataset.textSize);
});
export const pageSize=()=>{
 return cinema()?landscapePageSize():parseInt(getComputedStyle(root).getPropertyValue('--shelf-page'),10)||8;
};
export const isTV=tv;
function topDialog(){return stack.filter(d=>d.open).at(-1)||document.activeElement?.closest('dialog[open]')||$('dialog[open]');}
function destination(d){
 if(cinema()&&d.id==='settingsDialog')return d.querySelector('[role=tab][aria-selected=true]');
 if(d.id==='details')return d.querySelector('.actions .play,.file-row .play')||d.querySelector('.close');
 if(d.id==='collectionsDialog')return visible($('#editCollection'))?$('#editCollection'):$('#collectionName');
 if(cinema()&&d.id==='filterDialog')return d.querySelector('[data-status][aria-pressed=true]');
 if(d.id==='profilesDialog')return d.dataset.mode==='edit'?$('#viewerName'):d.querySelector('[data-viewer][aria-pressed="true"]')||d.querySelector('[data-viewer]');
 return all(d).find(el=>!el.matches('.close'))||d.querySelector('.close');
}
function nearest(from,options,key) {
 const r=from.getBoundingClientRect(), horizontal=key==='ArrowLeft'||key==='ArrowRight', forward=key==='ArrowDown'||key==='ArrowRight';
 const [a,b,c,d]=horizontal?['left','right','top','bottom']:['top','bottom','left','right'];
 const mid=(r,k,l)=>(r[k]+r[l])/2;
 const episodes=from.closest('.anchored-episodes')?.querySelector('.season-block:not([hidden]) .season-files');
 const listTop=episodes?.getBoundingClientRect().top;
 let best=null, score=Infinity;
 for(const el of options){
  if(el===from)continue;
  const t=el.getBoundingClientRect(),advance=(mid(t,a,b)-mid(r,a,b))*(forward?1:-1);
  if(advance<2)continue;
  // Earlier rows can sit behind the banner. Reach them through Up in the
  // list, without letting them intercept arrows between banner controls.
  if(episodes&&t.top<listTop-1&&episodes.contains(el))continue;
  const cross=Math.abs(mid(r,c,d)-mid(t,c,d)),overlap=Math.min(r[d],t[d])-Math.max(r[c],t[c]);
  // Prefer controls on the same row/column, then the nearest leading edge.
  if (horizontal && overlap<=0)continue;
  const gap=Math.max(0,forward?t[a]-r[b]:r[a]-t[b]);
  const cost=(overlap<=0?10000:0)+gap*3+cross+advance*.05;
  if(cost<score){score=cost;best=el;}
 }
 return best;
}
function mainFirst(){
 const saved=lastMain&&document.querySelector('main '+lastMain);
 const tab=$('#homeRows [aria-pressed=true]');
 return (visible(saved)&&saved)||cards()[0]||(visible($('#featureOpen'))&&$('#featureOpen'))||(visible(tab)&&tab)||$('#search');
}
function viewControl(){
 for(const el of [$('#movieLayouts [aria-pressed=true]'),$('#allCollections'),$('#collectionTabs [aria-pressed=true]'),$('#newCollection'),$('#favoriteKind'),$('.filters .watch-switch [aria-pressed=true]'),$('#showFilters')])if(visible(el))return el;
 return null;
}
const tileSelector='.card,.folder-card';
const tileOf=el=>el?.matches(tileSelector)?el:el?.querySelector(tileSelector);
function enterGrid(){
 const last=lastMain&&$('#catalogueScroll '+lastMain);
 return focus(visible(last)?last:tileOf($('#catalogueScroll')));
}
function enterRail(el){railReturn=describe(el);return focus(activeNav(),false);}
function across(el,list,key){
 const index=list.indexOf(el),left=key==='ArrowLeft';
 if(index===0&&left)enterRail(el);else focus(list[index+(left?-1:1)],false);
}
function catalogueArrows(el,key){
 if(el.closest('.topbar')){
  if(key==='ArrowDown')focus(viewControl(),false);
  if(key==='ArrowLeft'||key==='ArrowRight')across(el,all($('.topbar')),key);
  return true;
 }
 if(el.closest('#catalogueToolbar')){
  if(key==='ArrowUp'){
   if(tv()&&cinema())railReturn=describe(el);
   focus(visible(lastHeader)?lastHeader:$('#chooseProfile'));
  }
  else if(key==='ArrowDown')enterGrid();
  else across(el,all($('#catalogueToolbar')),key);
  return true;
 }
 if(el===$('#backToTop')){
  if(key==='ArrowUp')focus(cards().at(-1));
  else if(key==='ArrowLeft')enterRail(el);
  return true;
 }
 const grid=el.closest('#grid,.favorite-grid'),cell=el.closest('.media-cell')||el.closest(tileSelector);
 if(!grid||!cell||cell.parentElement!==grid)return false;
 const cols=Math.max(1,getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length);
 const list=grid.children,i=Array.prototype.indexOf.call(list,cell),col=i%cols,row=i-col;
 if(key==='ArrowLeft'||key==='ArrowRight'){
  verticalFrom=null;
  if(key==='ArrowLeft'){if(col)focus(tileOf(list[i-1]));else enterRail(el);}
  else if(col+1<cols&&i+1<list.length)focus(tileOf(list[i+1]));
 }else{
  const preferred=verticalFrom===cell?verticalColumn:col, next=row+(key==='ArrowUp'?-cols:cols);
  if(next>=0&&next<list.length){
   const target=list[Math.min(next+preferred,list.length-1)];
   focus(tileOf(target));verticalFrom=target;verticalColumn=preferred;
  }else{
   verticalFrom=null;
   const section=grid.closest('.favorite-group');
   const adjacent=next<0?section?.previousElementSibling:section?.nextElementSibling;
   if(adjacent)focus(nearest(el,[...adjacent.querySelectorAll(tileSelector)],key));
   else if(next<0)focus(viewControl(),false);
   else if(visible($('#backToTop')))focus($('#backToTop'));
  }
 }
 return true;
}
function firstEpisode(block){
 const list=block.querySelector('.season-files'),top=list.getBoundingClientRect().top;
 const row=[...list.children].find(el=>el.getBoundingClientRect().bottom>top+1);
 return row?.querySelector('.play');
}
function seasonArrows(el,key){
 const browser=el.closest('.episode-browser'),picker=browser?.querySelector('#episodeSeason');
 const single=browser?.classList.contains('one-season');
 const active=single&&browser.querySelector('.season-block:not(.season-missing,[hidden])');
 const tools=single&&active.querySelector('.season-more');
 if(key==='ArrowDown'&&el.id==='titleMoreOptions'&&!el.parentElement.open){
  return focus($('#details .cast-member'))||focus($('#episodeSeason')||$('.one-season .season-block:not([hidden]) .season-more'));
 }
 if(el===picker){
  if(key==='ArrowDown')return focus(single?firstEpisode(active):browser.querySelector('.season-toggle,.season-search'));
  if(key==='ArrowRight'&&single)return focus(tools);
  if(key==='ArrowUp')return focus($('#details .cast-member'))||focus($('#titleMoreOptions')||$('#details .actions .play'));
  return false;
 }
 const block=el.closest('.season-block');if(!block)return false;
 const first=b=>b?.querySelector('.season-toggle,.season-search');
 const last=b=>(b?.querySelector('.season-toggle[aria-expanded="true"]')&&b.querySelector('.file-row:last-child .play'))||first(b);
 // A single season is followed by any missing seasons, independent of scan order.
 const blocks=single?[active,...browser.querySelectorAll('.season-missing')]:[...block.parentElement.children];
 const index=blocks.indexOf(block),previous=blocks[index-1],next=blocks[index+1];
 const toggle=block.querySelector('.season-toggle');
 if(!toggle){
  if(key==='ArrowUp')return focus(last(previous));
  if(key==='ArrowDown')return focus(first(next));
  return false;
 }
 const open=toggle.getAttribute('aria-expanded')==='true',rows=open?[...block.querySelectorAll('.file-row')]:[];
 const more=block.querySelector('.season-more'),markButton=el.closest('.season-mark');
 if(markButton){
  const buttons=[...block.querySelectorAll('.season-mark')],i=buttons.indexOf(markButton);
  if(key==='ArrowUp'||key==='ArrowDown')focus(buttons[(i+(key==='ArrowDown'?1:-1)+buttons.length)%buttons.length],false);
  else if(key==='ArrowLeft')more.click();
  return true;
 }
 if(el===more){
  if(key==='ArrowLeft'){focus(single?picker:toggle);return true;}
  if(key==='ArrowRight'){more.click();return true;}
  if(single)return focus(key==='ArrowDown'?firstEpisode(active):$('#titleMoreOptions')||$('#details .actions .play'));
  const adjacent=key==='ArrowUp'?previous:next;
  if(adjacent)return focus(adjacent.querySelector('.season-more,.season-search'));
  if(key==='ArrowUp')focus(toggle);
  return true;
 }
 if(el===toggle){
  if(key==='ArrowRight'){focus(more);return true;}
  if(key==='ArrowLeft'){if(open)toggle.click();return true;}
  if(key==='ArrowDown')return focus(rows[0]?.querySelector('.play')||first(next));
  if(key==='ArrowUp')return focus(previous?last(previous):picker);
  return false;
 }
 const row=el.closest('.file-row'),i=rows.indexOf(row);
 if(i<0||!['ArrowUp','ArrowDown'].includes(key))return false;
 const target=rows[i+(key==='ArrowUp'?-1:1)];
 if(!target)return focus(key==='ArrowUp'?(single?picker||tools:toggle):first(next));
 const action=el.matches('.episode-watched')?'.episode-watched':el.matches('.episode-reset')?'.episode-reset':el.matches('.episode-info')?'.episode-info':'.play';
 return focus(target.querySelector(action)||target.querySelector('.play'));
}
function stepAlongRow(el,row,left,change){
 const next=left?el.previousElementSibling:el.nextElementSibling;
 if(next)return focus(tileOf(next));
 if(!visible(change))return false;
 change.click();
 const list=cards(row);
 return focus(left?list.at(-1):list[0],false);
}
function cinemaHome(el,key){
 const left=key==='ArrowLeft',up=key==='ArrowUp',horizontal=left||key==='ArrowRight';
 const recent=el.closest('#recentShelf'),line=el.closest('.topbar,.feature-actions,#featurePicks,.section-head');
 const daily=el.closest('.daily-row'),row=el.closest('#grid,#recentGrid,.daily-row .continue-track');
 const news=$('#libraryNews'),links=visible(news)?all(news):[];
 if(links.includes(el)){
  if(horizontal){
   const next=links[links.indexOf(el)+(left?-1:1)];
   if(next)focus(next);
   else if(left)enterRail(el);
  }else{
   const dest=up?cards($('#grid')):cards($('#recentGrid'));
   if(!focus(nearest(el,dest,key)||dest[0])&&up)focus($('#homeRows [aria-pressed=true]'))||focus($('#featureOpen'));
  }
  return true;
 }
 const shelves=()=>[$('#grid'),$('#recentGrid'),...document.querySelectorAll('.daily-row')].filter(r=>visible(r)&&r.querySelector('.card'));
 const selected=$('#grid .continue-page:not([inert]) .featured')||cards()[0];
 const tab=$('#homeRows [aria-pressed=true]');
 const kind=$('#continueKind [aria-pressed=true]');
 if(row){
  if(horizontal){
   const change=daily?daily.querySelector(left?'.page-arrows button:first-child':'.page-arrows button:last-child')
    :$(recent?(left?'#recentPrev':'#recentNext'):(left?'#continuePrev':'#continueNext'));
   if(!stepAlongRow(el,row,left,change)&&left)enterRail(el);
  }else{
   const rows=shelves(),next=rows[rows.indexOf(daily||row)+(up?-1:1)];
   if(links.length&&((row.id==='grid'&&!up)||(row.id==='recentGrid'&&up)))focus(nearest(el,links,key)||links[0]);
   else if(next)focus(nearest(el,cards(next),key)||cards(next)[0]);
   else if(up)focus(tab)||focus(kind)||focus($('#featureOpen'))||focus($('#search'));
  }
  return true;
 }
 if(!line)return false;
 if(horizontal){
  const controls=all(line),i=controls.indexOf(el);
  if(left&&!i){
   if(tv())enterRail(el);
   else if(el.closest('#featurePicks'))focus($('#featureFavorite'));
   else if(el.closest('.feature-actions'))focus(activeNav());
  }
  else if(!left&&i===controls.length-1&&el.closest('.feature-actions'))focus($('#featurePicks button'));
  else focus(controls[i+(left?-1:1)]);
 }else if(daily){
  const rows=shelves(),target=up?rows[rows.indexOf(daily)-1]:daily;
  if(target)focus(cards(target)[0]);
  else focus(tab)||focus(kind)||focus($('#featureOpen'));
 }else if(el.closest('.topbar')){
  if(!up)focus($('#featureOpen'))||focus(tab)||focus(selected)||focus(kind);
 }else if(el.closest('.hero')){
  if(up){if(tv())enterRail(el);else focus(activeNav());}
  else focus(tab)||focus(selected)||focus(kind)||focus($('#recentGrid .continue-page:not([inert]) .card'))||focus($('#dailyCategories .continue-page:not([inert]) .card'));
 }else if(up)focus(recent?selected:$('#featureOpen'))||focus(activeNav());
 else focus(recent?$('#recentGrid .continue-page:not([inert]) .card'):selected)||focus(links[0])||focus($('#recentGrid .continue-page:not([inert]) .card'))||focus($('#dailyCategories .continue-page:not([inert]) .card'));
 return true;
}
// A long filter list scrolls between a fixed heading and footer. Geometric
// navigation can jump to the footer before the remaining rows come into view.
function filterArrows(dialog,el,key){
 const tabs=all($('#filterStatus')),actions=all(dialog.querySelector('.actions'));
 if(key==='ArrowLeft'||key==='ArrowRight'){
  const row=tabs.includes(el)?tabs:actions;
  if(row.includes(el))focus(nearest(el,row,key));
  return;
 }
 const rows=[dialog.querySelector('.close'),tabs.includes(el)?el:destination(dialog),
  ...all(dialog.querySelector('.filter-body')).filter(control=>!tabs.includes(control)),
  actions.includes(el)?el:$('#doneFilters')];
 focus(rows[rows.indexOf(el)+(key==='ArrowUp'?-1:1)]);
}
// Keep the active settings section in place while moving across its fields.
function settingsArrows(dialog,el,key){
 const selected=destination(dialog),tabs=selected.parentElement,close=dialog.querySelector('.close');
 const horizontal=tabs.getAttribute('aria-orientation')==='horizontal';
 const controls=all(dialog.querySelector('.settings-page.current'));
 if(el===close){if(key==='ArrowDown'||key==='ArrowRight')focus(selected);return;}
 if(tabs.contains(el)){
  if(key===(horizontal?'ArrowDown':'ArrowRight'))focus(controls[0]);
  else if(key===(horizontal?'ArrowLeft':'ArrowUp'))focus(el.previousElementSibling||close);
  else if(key===(horizontal?'ArrowRight':'ArrowDown'))focus(el.nextElementSibling);
  else focus(close);
  return;
 }
 if(!focus(nearest(el,controls,key))&&(key==='ArrowLeft'||key==='ArrowUp'))focus(selected);
}
function arrows(key){
 const el=document.activeElement, dialog=topDialog(), menu=$('#cardMenu');
 if(menu&&!menu.hidden)return false; // The title menu already has keyboard handling.
 if(cinema()&&dialog?.id==='filterDialog'&&dialog.contains(el)){filterArrows(dialog,el,key);return true;}
 if(cinema()&&dialog?.id==='settingsDialog'&&dialog.contains(el)){settingsArrows(dialog,el,key);return true;}
 if(dialog?.id==='details'&&el.matches('.cast-member')&&(key==='ArrowLeft'||key==='ArrowRight')){
  const left=key==='ArrowLeft';
  if(!focus(left?el.previousElementSibling:el.nextElementSibling)){
   const step=el.closest('.cast-section').querySelector(left?'.cast-head [aria-label^=Previous]':'.cast-head [aria-label^=Next]');
   if(visible(step)){
    step.click();
    focus($('#details .cast-member:'+(left?'last':'first')+'-child'));
   }
  }
  return true;
 }
 const related=dialog?.id==='details'&&el.matches('.card')&&el.closest('.related');
 if(related&&(key==='ArrowLeft'||key==='ArrowRight')){
  const left=key==='ArrowLeft',buttons=related.querySelector('.page-arrows');
  stepAlongRow(el,related,left,left?buttons.firstElementChild:buttons.lastElementChild);
  return true;
 }
 if(dialog){if(!dialog.contains(el))focus(destination(dialog));else if(dialog.id!=='details'||!seasonArrows(el,key))focus(nearest(el,all(dialog),key));return true;}
 const page=$('#insights');
 if(page&&!page.hidden){
  if(el.closest('aside')){
   if(key==='ArrowRight')return focus(pageControl());
  }else{
   const controls=[...all(page),...all($('.topbar'))];
   if(!focus(nearest(el,controls,key))&&key==='ArrowLeft'&&tv())enterRail(el);
   return true;
  }
 }
 if(el.closest('aside')){
  const row=el.closest('.favorite-row');
  if(row&&key==='ArrowRight'&&el===row.firstElementChild)return focus(row.lastElementChild);
  if(row&&key==='ArrowLeft'&&el===row.lastElementChild)return focus(row.firstElementChild);
  if(key==='ArrowRight'){
   if(catalogue()){const from=railReturn&&$('main '+railReturn);focus(visible(from)?from:viewControl());}
   else focus(mainFirst())||focus($('#search'));
   railReturn=null;
  }
  if(key==='ArrowDown'&&cinema()&&catalogue()&&el.id==='chooseProfile'&&railReturn){
   const from=$('main '+railReturn);railReturn=null;
   return focus(visible(from)?from:viewControl());
  }
  if(key==='ArrowUp'||key==='ArrowDown'){
   railReturn=null;const list=all($('aside')).filter(b=>!b.matches('.favorite-remove')),i=list.indexOf(row?.firstElementChild||el);focus(list[i+(key==='ArrowUp'?-1:1)]);
  }
  return true;
 }
 if(!el.closest('main')){focus(catalogue()?viewControl():mainFirst())||focus(activeNav());return true;}
 if(catalogue()&&catalogueArrows(el,key))return true;
 if(!catalogue()&&cinema()&&cinemaHome(el,key))return true;
 const grid=el.closest('#grid'), buttons=cards();
 if(grid && ['ArrowLeft','ArrowRight'].includes(key)){
  const left=key==='ArrowLeft',neighbor=nearest(el,buttons,key);
  if(neighbor){focus(neighbor);return true;}
  const pageButton=$(left?'#continuePrev':'#continueNext');
  if(grid.classList.contains('continue-track')&&visible(pageButton)){
   pageButton.click();const next=cards();focus(left?next.at(-1):next[0],false);
  }else if(left)focus(activeNav());
  return true;
 }
 const target=nearest(el,grid&&key==='ArrowDown'?buttons:all($('main')),key);
 if(target)focus(target);else if(grid&&key==='ArrowDown'&&visible($('#backToTop')))focus($('#backToTop'));else if(key==='ArrowLeft')focus(activeNav());
 return true;
}
function back(){
 if(topDialog()||!$('#cardMenu')?.hidden)return false; // Native dialog cancel, including its existing handlers.
 if(visible($('#insights'))){
  const filters=$('#insights .actor-toolbar [aria-expanded=true]');
  if(filters){filters.click();focus(filters,false);}
  else $('#insightBack').click();
  return true;
 }
 if(catalogue()&&document.activeElement.closest('#catalogueScroll')){focus(viewControl(),false);verticalFrom=null;}
 else if(visible($('#allCollections'))&&!document.activeElement.closest('aside')){$('#allCollections').click();}
 else if(visible($('#folderBack'))&&!document.activeElement.closest('aside')){$('#folderBack').click();}
 else if(cinema()&&document.activeElement===$('#search')){$('#search').value='';$('#search').dispatchEvent(new Event('input'));focus(activeNav());}
 else if(!document.activeElement.closest('aside')&&document.activeElement!==activeNav())focus(activeNav());
 else if(activeNav()?.dataset.view!=='home')$('nav [data-view="home"]').click();
 return true;
}
export function connectTV(redraw){
 onChange=redraw;
 $('#backToTop').onclick=toTop;
 function updateTopButton(){const grid=$('#gridViewport'),scroll=$('#catalogueScroll');const long=catalogue()?grid.offsetHeight+10>scroll.clientHeight+1:grid.getBoundingClientRect().bottom+window.scrollY>=window.innerHeight+45;$('#topActions').hidden=!$('#grid').childElementCount||!long;}
 const sizeObserver=new ResizeObserver(updateTopButton);for(const el of [$('#gridViewport'),$('#catalogueScroll'),$('.content-stage')])sizeObserver.observe(el);
 window.addEventListener('resize',updateTopButton);updateTopButton();
 const full=$('#fullscreenSwitch');
 function fullLabel(){full.hidden=!document.fullscreenEnabled||(!document.fullscreenElement&&Math.abs(innerWidth-screen.width)<=2&&Math.abs(innerHeight-screen.height)<=2);full.querySelector('span').textContent=document.fullscreenElement?'Leave fullscreen':'Enter fullscreen';}
 full.onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await root.requestFullscreen({navigationUI:'hide'});}catch{const t=$('#toast');t.textContent='Use F11 to toggle fullscreen in this window.';t.style.display='block';setTimeout(()=>t.style.display='none',3500);}};
 fullLabel();window.addEventListener('resize',fullLabel);document.addEventListener('fullscreenchange',fullLabel);
 const sizes=()=>getComputedStyle(root).getPropertyValue('--shelf-page');
 let size=sizes();window.addEventListener('resize',()=>{if(sizes()!==size){size=sizes();redraw();}});
 document.addEventListener('focusin',e=>{
  const el=e.target,d=el.closest('dialog[open]');
  if(!d&&el.closest('.topbar')){lastHeader=el;window.scrollTo({top:0,left:0,behavior:'instant'});}
  if(editor!==el)editor=null;if(nativeSelect!==el)nativeSelect=null;
  if(d&&!stack.includes(d)){
   const prev=e.relatedTarget||lastFocused;
   opener.set(d,{el:prev,selector:describe(prev),shelf:shelfReturn(prev)});
   stack.push(d);
  }
  const mark=describe(el);if(el.closest('#grid,#dailyCategories')&&mark)lastMain=mark;
  lastFocused=el;
 });
 for(const d of document.querySelectorAll('dialog')){
  new MutationObserver(()=>{if((tv()||root.dataset.remote)&&d.open&&topDialog()===d)focus(destination(d),false);}).observe(d,{attributes:true,attributeFilter:['open']});
  d.addEventListener('close',()=>{
   stack=stack.filter(x=>x!==d);const prev=opener.get(d);opener.delete(d);
   if(d.id==='profilesDialog'&&d.returnValue==='home'){
    d.returnValue='';
    if(!topDialog()&&(tv()||root.dataset.remote))focus(mainFirst(),false);
    return;
   }
   if(!prev||(!tv()&&!root.dataset.remote))return;
   const scope=topDialog()||document;
   // A close event is queued. The user may already have moved on or opened another panel.
   const now=document.activeElement;
   if(scope===document&&now&&now!==document.body&&!d.contains(now)&&now!==prev.el&&visible(now))return;
   if(scope!==document&&(!prev.el||!scope.contains(prev.el))&&!scope.querySelector(prev.selector||':not(*)'))return;
   if(scope===document&&prev.el?.closest('#toolsDialog')&&!$('#toolsDialog').open){
    focus(tv()?$('#settings'):$('#libraryTools'),false);
    return;
   }
   if(document.activeElement?.closest('dialog[open]')&&scope!==document&&scope.contains(document.activeElement)&&!scope.contains(prev.el))return;
   if(scope===document&&prev.shelf&&focus(prev.shelf()))return;
   focus((visible(prev.el)&&prev.el)||(prev.selector&&scope.querySelector(prev.selector))||(scope===document?mainFirst():destination(scope)),false);
  });
 }
 document.addEventListener('click',e=>{if(e.target.closest('nav [data-view]'))resetCataloguePosition();},true);
 document.addEventListener('pointerdown',e=>{delete root.dataset.remote;if(e.target.matches('input,textarea,[contenteditable=true]'))editor=e.target;if(e.target.matches('select'))nativeSelect=e.target;},true);
 $('#profilesDialog').addEventListener('pointermove',e=>{
  if(cinema()&&(e.movementX||e.movementY))delete root.dataset.remote;
 });
 document.addEventListener('input',e=>{if(e.target.matches('input,textarea'))editor=e.target;},true);
 document.addEventListener('change',e=>{if(nativeSelect===e.target)nativeSelect=null;},true);
 document.addEventListener('keydown',e=>{
  if(e.key==='Tab'&&cinema()&&(tv()||$('#profilesDialog').open))root.dataset.remote='on';
  if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing||e.defaultPrevented)return;
  const el=e.target;
  if(!el.matches)return;
  if(e.isTrusted)lastKey=performance.now();
  // A customizable select sends key events to its focused option. Let the
  // picker handle them so Down / OK cannot activate a title behind it.
  if(el.matches('option'))return;
  if(['Home','PageUp'].includes(e.key)&&!topDialog()&&!el.matches('select,textarea,[contenteditable=true]')&&(!el.matches('input')||(e.key==='PageUp'&&editor!==el))){
   root.dataset.remote='on';if(toTop()){e.preventDefault();e.stopPropagation();}return;
  }
  if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Enter','Escape','BrowserBack','GoBack',' '].includes(e.key))return;
  if(e.key.startsWith('Arrow')||e.key==='BrowserBack'||e.key==='GoBack')root.dataset.remote='on';
  if(el.matches('select')){
   if(nativeSelect===el){if(['Enter','Escape','Tab'].includes(e.key))nativeSelect=null;return;}
   if(e.key==='Enter'||e.key===' '){nativeSelect=el;return;}
  }
  if(el.matches('input:not([type=checkbox]):not([type=button]),textarea,[contenteditable=true]')){
   if(editor===el||(!root.dataset.remote&&document.activeElement===el)){
    if(e.key==='Escape'&&editor===el){editor=null;e.preventDefault();e.stopPropagation();return;}
    if(['ArrowLeft','ArrowRight'].includes(e.key)||el.matches('[type=number],[type=range]')&&e.key.startsWith('Arrow'))return;
   }else if(e.key==='Enter'){editor=el;e.preventDefault();e.stopPropagation();return;}
  }
  if(e.key.startsWith('Arrow')){if(arrows(e.key)){e.preventDefault();e.stopPropagation();}}
  else if(['BrowserBack','GoBack'].includes(e.key)&&!$('#cardMenu').hidden){e.preventDefault();e.stopPropagation();el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));}
  else if(['BrowserBack','GoBack'].includes(e.key)&&topDialog()){e.preventDefault();e.stopPropagation();const d=topDialog();if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();}
  else if(['Escape','BrowserBack','GoBack'].includes(e.key)&&back()){e.preventDefault();e.stopPropagation();}
  else if(e.key==='Enter'&&el.matches('button,a[href],summary,input[type=checkbox],[role=button]')){
   e.preventDefault();e.stopPropagation();if(!e.repeat)el.click();
  }
 },true);
 // Some Moonlight setups forward a standard gamepad D-pad. Support both input paths.
 let held='',nextAt=0,frame=0;
 function navigate(key){
   root.dataset.remote='on';
   if(key==='Home'){if(!nativeSelect)toTop();}
   else if(!$('#cardMenu')?.hidden&&key!=='Enter'){document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));}
   else if(nativeSelect&&nativeSelect===document.activeElement){
    if(key.startsWith('Arrow')){
     const step=['ArrowUp','ArrowLeft'].includes(key)?-1:1;
     const options=[...nativeSelect.options].filter(option=>!option.hidden&&!option.disabled);
     const next=options[options.indexOf(nativeSelect.selectedOptions[0])+step];
     if(next)nativeSelect.selectedIndex=next.index;
    }else{const el=nativeSelect;nativeSelect=null;el.dispatchEvent(new Event('change',{bubbles:true}));}
   }
   else if(key.startsWith('Arrow'))arrows(key);
   else if(key==='Enter'){const el=document.activeElement;if(el.matches('select'))nativeSelect=el;else if(el.matches('input,textarea')&&el.type!=='checkbox'){editor=el;el.focus();}else if(el===document.body){focus(mainFirst());}else el.click();}
   else {const dlg=topDialog();if(dlg){if(dlg.dispatchEvent(new Event('cancel',{cancelable:true})))dlg.close();}else back();}
 }
 if(url.searchParams.get('launcher')==='moonlight'){
  window.addEventListener('lunaflix-direction',e=>{
   if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Escape','Home'].includes(e.detail))navigate(e.detail);
  });
  root.dataset.remote='on';
  return;
 }
 function pad(time){
  frame=0;if(document.hidden||!document.hasFocus())return;
  const pads=[...(navigator.getGamepads?.()||[])].filter(p=>p?.mapping==='standard');
  const mapping=[[12,'ArrowUp'],[13,'ArrowDown'],[14,'ArrowLeft'],[15,'ArrowRight'],[0,'Enter'],[1,'Escape'],[3,'Home']];
  const key=mapping.find(([n])=>pads.some(p=>p.buttons[n]?.pressed))?.[1]||'';
  if(key&&(key!==held||key.startsWith('Arrow')&&time>=nextAt)&&time-lastKey>110){
   navigate(key);
   nextAt=time+(key===held?125:370);
  }
  held=key;if(pads.length)frame=requestAnimationFrame(pad);
 }
 function resumePad(){if(!frame)frame=requestAnimationFrame(pad);}
 for(const ev of ['gamepadconnected','focus','lunaflix-display'])window.addEventListener(ev,resumePad);
 document.addEventListener('visibilitychange',resumePad);resumePad();
 if(tv()&&document.activeElement===document.body){root.dataset.remote='on';focus(mainFirst())||focus(activeNav());}
}
