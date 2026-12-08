import {createSeasonLoader,localAirDate,missingAiredSeasons,seasonShows,seasonName} from './collection-seasons.js';
import {dateLabel} from './release-dates.js';
import {filmSearchURL} from './director-filmography.js';

function missingRow(doc,show,number,date){
 const row=doc.createElement('section');
 row.className='season-block season-missing';row.dataset.season=String(number);row.dataset.airDate=date;
 row.innerHTML='<div class="season-bar"><div class="season-summary"><h3 class="season-name"></h3><span class="season-availability">Not in library</span><small></small></div><a class="secondary season-search" target="_blank" rel="noopener noreferrer">Search The Pirate Bay</a></div>';
 row.querySelector('h3').textContent=seasonName(number);
 row.querySelector('small').textContent='First aired '+dateLabel({}, {releaseDate:date});
 const link=row.querySelector('a'),query=show+' S'+String(number).padStart(2,'0');
 link.id='season-search-'+number;link.href=filmSearchURL(query,'');link.title='Opens in Brave';
 link.setAttribute('aria-label','Search The Pirate Bay for '+query+' in Brave');
 return row;
}

// Insert only missing rows. A lookup finishing must leave episode lists, menus, scroll and focus alone.
export function connectSeriesDetailSeasons(dialog,load,cache){
 let show=null;
 const dates=createSeasonLoader((key,ids,signal)=>load(ids,signal),paint,Date.now,cache);
 function paint(){
  const list=dialog.open&&show&&dialog.querySelector('.season-list'),note=list&&dialog.querySelector('.season-lookup-note');
  if(!note){dates.set(null);return;}
  const {id,local,title}=show,status=dates.set(id,[id]),gaps=missingAiredSeasons(dates.read(id),local,localAirDate());
  const remaining=new Map(gaps.map(s=>[s.number,s.airDate]));
  for(const row of list.querySelectorAll('.season-missing')){
   const n=Number(row.dataset.season);
   if(row.dataset.airDate===remaining.get(n))remaining.delete(n);else row.remove();
  }
  for(const [n,date] of remaining){
   const next=[...list.children].find(row=>row.dataset.season==='other'||Number(row.dataset.season)>n);
   list.insertBefore(missingRow(list.ownerDocument,title,n,date),next||null);
  }
  const message=status.error||(status.loading?'Checking season premiere dates…':status.stale?'Some season dates are unavailable.':'');
  if(note.textContent!==message)note.textContent=message;note.hidden=!message;
 }
 dialog.addEventListener('close',()=>{if(!dialog.open){show=null;dates.set(null);}});
 return (group,artwork,owned)=>{
  const id=group&&seasonShows([group],artwork)[0],local=owned.get(id);
  show=id&&local?.size&&!local.has('other')?{id,local,title:group.title}:null;
  paint();
 };
}
