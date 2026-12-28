import {directorNameOrder} from './director-names.js';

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
// Keep ranks by identity across redraws, filtering, and late-arriving results.
function shuffled(items,key,ranks=new Map()){
 for(const item of items){
  const id=key(item);
  if(!ranks.has(id))ranks.set(id,Math.random());
 }
 return items.slice().sort((a,b)=>ranks.get(key(a))-ranks.get(key(b)));
}
function sortShelves(entries,sort,ranks,{id,compare,count}){
 if(sort==='random')return shuffled(entries,id,ranks);
 const byCount={mostMovies:-1,fewestMovies:1,mostTitles:-1,fewestTitles:1}[sort]||0;
 const byName=sort==='nameDesc'?-1:1;
 return entries.slice().sort((a,b)=>
  byCount*(count(a)-count(b))||byName*compare(a,b));
}
export function sortDirectors(entries,counts,sort,ranks,families){
 const compare=directorNameOrder(families);
 return sortShelves(entries,sort,ranks,{
  id:([name])=>name,compare:([a],[b])=>compare(a,b),count:([name])=>counts.get(name)||0
 });
}
export function sortCollections(entries,sort,ranks){
 return sortShelves(entries,sort,ranks,{
  id:({c})=>c.id,compare:(a,b)=>a.c.name.localeCompare(b.c.name),count:({titles})=>titles.length
 });
}
export const shelfVoteCount=(group,artwork)=>group.voteCount??artwork?.[group.id]?.voteCount??group.art?.voteCount;
const dated=file=>Number.isFinite(file.addedAt)&&file.addedAt>0;
export const hasAddedDate=group=>group.files?.some(dated);
export function sortCatalogue(groups,artwork,sort,ranks){
 if(sort==='random')return shuffled(groups,group=>group.id,ranks);
 if(sort==='highlights'){
  const votes=group=>shelfVoteCount(group,artwork)??-1;
  return groups.slice().sort((a,b)=>votes(b)-votes(a)||byTitle(a,b));
 }
 if(sort==='lastAdded'||sort==='firstAdded'){
  const direction=sort==='firstAdded'?1:-1;
  return groups.map(group=>{
   // A new episode brings a show back. Another edition keeps the movie's original date.
   const dates=(group.files||[]).filter(dated).map(file=>file.addedAt);
   const pick=group.kind==='series'&&sort==='lastAdded'?Math.max:Math.min;
   return {group,date:dates.length?pick(...dates):null};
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
