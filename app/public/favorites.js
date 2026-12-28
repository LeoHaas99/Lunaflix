import {searchKey} from './search.js';
import {collectionPicks} from './collection-links.js';

const same=(a,b)=>!!a&&!!b&&a.type===b.type&&a.id===b.id;
const fold=s=>s.normalize('NFC').toLowerCase();

// Use a confirmed TMDB person when one exists. Physical folders still work offline.
export function favoriteCatalog(directorNames=[],credits={},collections=[],groups=[]){
 const directors=new Map(),byShelf=new Map(),byFold=new Map(),people=new Map();
 for(const list of Object.values(credits))for(const {shelf,key} of list){
  if(!key?.startsWith('person:'))continue;
  if(!people.has(shelf))people.set(shelf,new Set());people.get(shelf).add(key);
 }
 for(const name of directorNames){
  const keys=people.get(name),id=keys?.size===1?[...keys][0]:'shelf:'+name;
  const entry={type:'director',id,name};directors.set(id,entry);byShelf.set(name,entry);
  const lower=fold(name);byFold.set(lower,byFold.has(lower)?null:entry);
 }
 const records=new Map(collections.map(({id,name})=>[id,{type:'collection',id,name}]));
 const titles=new Map(groups.map(({id,title})=>[id,{type:'title',id,name:title}]));
 function find(type,id){return (type==='director'?directors:type==='collection'?records:type==='title'?titles:null)?.get(id);}
 function resolve(entry){
  const exact=find(entry.type,entry.id);if(exact||entry.type!=='director')return exact;
  const byName=byShelf.get(entry.name)||byFold.get(fold(entry.name));
  // A once-unmatched folder can gain a person ID, or be temporarily missing its credits.
  if(byName&&(entry.id.startsWith('shelf:')||byName.id.startsWith('shelf:')))return byName;
 }
 return {find,resolve,director:name=>byShelf.get(name)};
}

// Mutations address one shortcut, so saves from different windows do not replace the list.
export function updateFavorites(previous,change,catalog){
 const {type,id,starred}=change||{};
 if(!['director','collection','title'].includes(type)||typeof id!=='string'||!id||id.length>512||typeof starred!=='boolean')throw new TypeError('Choose a title, director or collection to favorite.');
 if(!starred)return previous.filter(entry=>!same(entry,{type,id}));
 const target=catalog.find(type,id);if(!target)throw new RangeError('This favorite is no longer available.');
 return previous.some(entry=>same(entry,target)||same(catalog.resolve(entry),target))?previous:[...previous,target];
}

// Shelf members supply artwork and search terms. Only explicit title saves
// belong in the movie and TV rows.
export function favoriteContents(entries,groups,collections,scope='all',query=''){
 const q=searchKey(query.trim());
 const match=text=>!q||searchKey(text).includes(q);
 const matches=g=>match([g.title,g.year,...(g.directors||[])].join(' '));
 const byId=new Map(groups.map(g=>[g.id,g])),byCollection=new Map(collections.map(c=>[c.id,c]));
 const selected=new Set(),shelves=[];
 for(const entry of entries){
  const title=entry.type==='title'&&byId.get(entry.id);
  if(scope!=='all'&&scope!==entry.type&&scope!==title?.kind)continue;
  if(entry.unavailable){
   if(match(entry.name))shelves.push({entry,titles:[]});
  }else if(entry.type==='title'){
   if(title&&matches(title))selected.add(title);
  }else{
   const collection=entry.type==='collection'&&byCollection.get(entry.id);
   const titles=entry.type==='director'?groups.filter(g=>g.kind==='movie'&&g.collections.includes(entry.name)):
    (collection?.members||[]).map(id=>byId.get(id)).filter(Boolean);
   const picks=collectionPicks(collection);
   if(match(entry.name)||titles.some(matches)||picks.some(matches))shelves.push({entry,titles,picks});
  }
 }
 return {shelves,titles:[...selected]};
}

export function favoriteSections(titles,shelves){
 return [
  {kind:'movie',name:'Movies',items:titles.filter(t=>t.kind==='movie')},
  {kind:'series',name:'TV Shows',items:titles.filter(t=>t.kind==='series')},
  {kind:'director',name:'Directors',items:shelves.filter(s=>s.entry.type==='director')},
  {kind:'collection',name:'Collections',items:shelves.filter(s=>s.entry.type==='collection')},
  {kind:'title',name:'Unavailable titles',items:shelves.filter(s=>s.entry.type==='title')}
 ].filter(section=>section.items.length);
}

export function connectFavorites({save,open,toast}){
 const star=document.querySelector('#favoriteShelf'),section=document.querySelector('#favoriteSection'),list=document.querySelector('#favoriteList');
 let rows=[],current=null,profile=null,pending=false,lastList='';
 function draw(){
  const active=rows.find(row=>same(row.target,current));
  star.hidden=!current;
  star.setAttribute('aria-pressed',String(!!active));star.setAttribute('aria-disabled',String(pending));
  if(current){star.title=active?'Remove '+current.name+' from favorites':'Add '+current.name+' to favorites';star.setAttribute('aria-label',star.title);}
  const sig=JSON.stringify([profile,rows.map(r=>[r.entry.type,r.entry.id,r.name,!!r.target])]);
  if(sig!==lastList){
   const old=[...list.children],focused=document.activeElement,wasInside=list.contains(focused),oldIndex=old.indexOf(focused?.closest('.favorite-row')),action=focused?.dataset.favoriteAction;
   const oldRow=wasInside?old[oldIndex]:null;
   lastList=sig;section.hidden=!rows.length;
   list.replaceChildren(...rows.map(({entry,target,name})=>{
    const row=document.createElement('div');row.className='favorite-row';row.dataset.type=entry.type;row.dataset.id=entry.id;
    const button=document.createElement('button');button.type='button';button.dataset.favoriteAction='open';button.className='favorite-link';
    const label='Open '+entry.type+' '+name;button.title=target?label:name+' is currently unavailable';button.setAttribute('aria-label',button.title);button.setAttribute('aria-disabled',String(!target));
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');
    svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','/icons.svg#'+(entry.type==='director'?'director':entry.type==='title'?'film':'library'));svg.append(use);
    const text=document.createElement('span');text.textContent=name;button.append(svg,text);
    const remove=document.createElement('button');remove.type='button';remove.className='favorite-remove';remove.dataset.favoriteAction='remove';remove.textContent='×';
    remove.title='Remove '+name+' from favorites';remove.setAttribute('aria-label',remove.title);
    row.append(button,remove);return row;
   }));
   if(wasInside){
    const kept=[...list.children].find(r=>r.dataset.type===oldRow?.dataset.type&&r.dataset.id===oldRow.dataset.id);
    const next=kept?.querySelector('[data-favorite-action="'+action+'"]')||list.children[Math.min(oldIndex,rows.length-1)]?.firstElementChild||list.closest('dialog')?.querySelector('.close')||document.querySelector('nav [data-view].active');
    next?.focus({preventScroll:true});
   }
  }
  for(let i=0;i<rows.length;i++){
   const link=list.children[i].firstElementChild;
   if(rows[i]===active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  const parent=document.querySelector('nav [data-view].active');
  if(active&&!document.querySelector('html[data-look=cinema]'))parent?.removeAttribute('aria-current');else parent?.setAttribute('aria-current','page');
 }
 async function change(entry,starred){
  if(pending||!entry)return;const owner=profile;pending=true;draw();
  try{await save({type:entry.type,id:entry.id,starred},owner);if(owner===profile)toast(starred?'Added to favorites.':'Removed from favorites.');}
  catch(e){if(owner===profile)toast(e.message);}
  finally{pending=false;draw();}
 }
 star.onclick=()=>{const saved=rows.find(r=>same(r.target,current));change(saved?.entry||current,!saved);};
 list.onclick=e=>{
  const button=e.target.closest('[data-favorite-action]'),el=button?.closest('.favorite-row');if(!el)return;
  const row=rows.find(r=>r.entry.type===el.dataset.type&&r.entry.id===el.dataset.id);if(!row)return;
  if(button.dataset.favoriteAction==='remove')change(row.entry,false);
  else if(row.target)open(row.target);
  else toast('This '+row.entry.type+' is currently unavailable.');
 };
 return {toggle(type,id){
  const saved=rows.find(r=>same(r.target,{type,id})||same(r.entry,{type,id}));
  return change(saved?.entry||{type,id},!saved);
 },get targets(){
  return rows.map(r=>r.target||{...r.entry,unavailable:true});
 },show(entries,catalog,target,owner){
  rows=entries.map(entry=>{const target=catalog.resolve(entry);return {entry,target,name:target?.name||entry.name};});
  current=target;profile=owner;draw();
 }};
}
