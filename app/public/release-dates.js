// TMDB dates are calendar dates. Keep them in UTC, including when formatting for display.
export function validReleaseDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return null;
 const time=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value?value:null;
}
const dateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
export function yearLabel(group,art){
 return validReleaseDate(art?.releaseDate)?.slice(0,4)||String(group?.year||'');
}
export function dateLabel(group,art){
 const date=validReleaseDate(art?.releaseDate);
 return date?dateFormat.format(new Date(date+'T00:00:00Z')):String(group?.year||'');
}
const byTitle=(a,b)=>a.title.localeCompare(b.title)||(a.seriesId&&a.seriesId===b.seriesId?(Number.isInteger(a.season)?a.season:Infinity)-(Number.isInteger(b.season)?b.season:Infinity):0)||a.id.localeCompare(b.id);
export const runtimeSort=sort=>sort==='shortest'||sort==='longest';
export function movieSeconds(group,sort){
 const times=(group.files||[]).map(f=>f.duration).filter(n=>Number.isFinite(n)&&n>0);
 return times.length?(sort==='shortest'?Math.min(...times):Math.max(...times)):null;
}
export function sortCatalogue(groups,artwork,sort){
 if(sort==='lastAdded'||sort==='firstAdded'){
  const direction=sort==='firstAdded'?1:-1;
  return groups.map(group=>{
   const dates=(group.files||[]).map(file=>file.addedAt).filter(date=>Number.isFinite(date)&&date>0);
   return {group,date:dates.length?Math.min(...dates):null};
  }).sort((a,b)=>Number(!a.date)-Number(!b.date)||direction*(a.date-b.date)||byTitle(a.group,b.group))
   .map(entry=>entry.group);
 }
 if(runtimeSort(sort)){
  const direction=sort==='shortest'?1:-1;
  return groups.map(group=>({group,seconds:movieSeconds(group,sort)})).sort((a,b)=>
   Number(!a.seconds)-Number(!b.seconds)||direction*(a.seconds-b.seconds)||byTitle(a.group,b.group)
  ).map(entry=>entry.group);
 }
 if(sort!=='oldest'&&sort!=='newest')return groups.slice().sort(byTitle);
 const direction=sort==='oldest'?1:-1;
 return groups.map(group=>{
  const date=validReleaseDate(artwork?.[group.id]?.releaseDate);
  const year=date?Number(date.slice(0,4)):/^\d{4}$/.test(group.year)?Number(group.year):0;
  return {group,date,year};
 }).sort((a,b)=>{
  // In either direction, put year-only entries after dated releases in that year.
  if(!a.year||!b.year)return Number(!a.year)-Number(!b.year)||byTitle(a.group,b.group);
  return direction*(a.year-b.year)||Number(!a.date)-Number(!b.date)||
   (a.date&&b.date?direction*a.date.localeCompare(b.date):0)||byTitle(a.group,b.group);
 }).map(entry=>entry.group);
}
