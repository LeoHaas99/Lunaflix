import {directorFolderLookup} from './film-destination.js';
const $=s=>document.querySelector(s);
const fold=s=>s.trim().normalize('NFC').toLowerCase();

// Merge memberships at the title level. Playback, editions, subtitles and watched history
// still use the original file and title IDs.
export function includeLinkedDirectors(groups,links={}){
 const physical=new Set();
 for(const g of groups)if(g.kind==='movie')for(const folder of g.collections)physical.add(folder);
 const resolve=directorFolderLookup(physical);
 for(const g of groups){
  if(g.kind!=='movie')continue;
  for(const name of links[g.id]||[]){
   const shelf=resolve(name)||name;if(!g.collections.some(n=>fold(n)===fold(shelf)))g.collections.push(shelf);
  }
 }
 return groups;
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
  $('#directorChoicePath').textContent=moving?'Filme / '+(folder||'Unsorted'):primary.length?primary.map(f=>'Filme / '+f).join(' · '):'Filme (Unsorted)';
  $('#directorChoiceSave').textContent=moving?'Move movie':'Save changes';
  $('#directorChoiceSave').disabled=!options.tmdbId||(!moving&&!others.length);
  $('#directorChoiceInfo').textContent=others.length?'Checked directors will also show this movie in Lunaflix. They all open the same file.':!options.tmdbId?'Match this movie on TMDB to see its directors.':'There are no additional credited directors to select.';
  $('#directorChoiceLegend').hidden=!others.length;rows.replaceChildren();
  for(const d of others){
   const line=document.createElement('label'),check=document.createElement('input'),name=document.createElement('span');
   line.className='director-link-row';check.type='checkbox';check.value=d.key;
   check.checked=options.selected.includes(d.key)||(moving&&(!options.reviewed||from.has(shelf(d))));
   name.textContent=d.name;line.append(check,name);rows.append(line);
  }
  form.dataset.tmdb=String(options.tmdbId??'');
  const answer=new Promise(resolve=>{finish=resolve;});dialog.showModal();
  (rows.querySelector('input')||$('#directorChoiceCancel')).focus({preventScroll:true});return answer;
 };
}
