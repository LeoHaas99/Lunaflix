import {directorFolderLookup} from './film-destination.js';
const $=s=>document.querySelector(s);
const fold=s=>s.trim().normalize('NFC').toLowerCase();

export function groupLibrary(files,links,credits){
 const groups=new Map();
 for(const f of files){
  const collection=f.kind==='movie'&&f.collection==='Loose movies'?'':f.collection;
  if(!groups.has(f.groupId))groups.set(f.groupId,{id:f.groupId,title:f.title,year:f.year,kind:f.kind,files:[],collection,collections:[]});
  const group=groups.get(f.groupId);group.files.push(f);if(!group.collections.includes(collection))group.collections.push(collection);
 }
 return includeLinkedDirectors([...groups.values()],links,credits);
}

// Merge memberships at the title level. Playback, editions, subtitles and watched history
// still use the original file and title IDs.
export function includeLinkedDirectors(groups,links={},credits={}){
 const physical=new Set();
 const named=n=>n&&!['loose movies','unsorted','unsortiert'].includes(fold(n));
 for(const g of groups)if(g.kind==='movie')for(const folder of g.collections.filter(named))physical.add(folder);
 const resolve=directorFolderLookup(physical);
 const canonical=directorFolderLookup(Object.values(credits).flat().map(d=>d.shelf));
 for(const g of groups){
  if(g.kind!=='movie')continue;
  const folders=g.collections.filter(named),extra=links[g.id]||[],cast=credits[g.id]||[];
  if(cast.length){
   const explicit=Object.hasOwn(links,g.id),selected=new Set([...folders,...extra].map(n=>fold(resolve(n)||n)));
   g.directors=[...new Set(cast.map(d=>d.name))];
   g.collections=[...new Set(cast.filter(d=>!explicit||selected.has(fold(resolve(d.shelf)||d.shelf))).map(d=>d.shelf))];
  }else{
   g.collections=[...new Set([...folders,...extra.filter(named)].map(n=>{const name=resolve(n)||n;return canonical(name)||name;}))];
   g.directors=[...g.collections];
  }
 }
 return groups;
}

// Several files or library entries for the same TMDB film count as one movie.
export function directorCounts(groups,artwork={}){
 const films=new Map();
 for(const g of groups){
  if(g.kind!=='movie')continue;
  const art=artwork[g.id],key=art?.tmdbId&&art.media!=='tv'?'tmdb:'+art.tmdbId:'title:'+g.id;
  for(const name of g.collections){if(!films.has(name))films.set(name,new Set());films.get(name).add(key);}
 }
 return new Map([...films].map(([name,ids])=>[name,ids.size]));
}

export function connectDirectorChoices(){
 const dialog=$('#directorChoices'),rows=$('#directorChoiceRows'),form=$('#directorChoiceForm');
 let finish=null;
 function settle(value){const done=finish;finish=null;if(dialog.open)dialog.close();done?.(value);}
 dialog.addEventListener('close',()=>{if(!dialog.open)settle(null);});
 $('#directorChoiceCancel').onclick=()=>settle(null);
 form.onsubmit=e=>{e.preventDefault();settle({tmdbId:Number(form.dataset.tmdb),selected:[...rows.querySelectorAll('input:checked')].map(b=>b.value)});};
 return function choose(title,options,folder){
  if(finish)throw Error('Another director choice is already open.');
  const moving=folder!==undefined;
  const primary=moving?[folder.split('/')[0]].filter(Boolean):options.folders;
  const from=new Set(options.folders.map(fold)),physical=new Set(primary.map(fold));
  const resolve=directorFolderLookup([...options.folders,...primary]),shelf=d=>fold(resolve(d.folder||d.name)||d.name);
  const others=options.directors.filter(d=>!physical.has(shelf(d)));
  $('#directorChoiceTitle').textContent=title;
  $('#directorChoiceKicker').textContent=moving?'File with a director':'Edit directors';
  $('#directorChoicePathLabel').textContent=moving?'Move file to':'File location';
  $('#directorChoicePath').textContent=moving?'Filme'+(folder?' / '+folder:''):primary.length?primary.map(f=>'Filme / '+f).join(' · '):'Movie library root';
  $('#directorChoiceSave').textContent=moving?'Move movie':'Save changes';
  $('#directorChoiceSave').disabled=!options.tmdbId||(!moving&&!others.length);
  $('#directorChoiceInfo').textContent=others.length?'Checked directors will also show this movie in Lunaflix. They all open the same file.':!options.tmdbId?'Match this movie on TMDB to see its directors.':'There are no additional credited directors to select.';
  $('#directorChoiceLegend').hidden=!others.length;rows.replaceChildren();
  for(const d of others){
   const line=document.createElement('label'),check=document.createElement('input'),name=document.createElement('span');
   line.className='director-link-row';check.type='checkbox';check.value=d.key;
   check.checked=!options.reviewed||options.selected.includes(d.key)||(moving&&from.has(shelf(d)));
   name.textContent=d.name;line.append(check,name);rows.append(line);
  }
  form.dataset.tmdb=String(options.tmdbId??'');
  const answer=new Promise(resolve=>{finish=resolve;});dialog.showModal();
  (rows.querySelector('input')||$('#directorChoiceCancel')).focus({preventScroll:true});return answer;
 };
}
