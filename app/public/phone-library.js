import {continueOnPhone as continueFor,continueList} from './continue.js';
import {movieVersions} from './movie-versions.js';
import {searchKey as fold} from './search.js';
import {hasAddedDate,sortCatalogue,sortCollections,sortDirectors,yearLabel} from './release-dates.js';

export const titleSorts={title:'Title A–Z',newest:'Newest first',oldest:'Oldest first',lastAdded:'Last added',firstAdded:'First added',shortest:'Shortest first',longest:'Longest first',random:'Random'};
export const resumeSorts={recent:'Last watched',remaining:'Fewest minutes left',oldest:'Least recently watched',title:'Title A–Z'};
export const shelfSorts={name:'Name A–Z',nameDesc:'Name Z–A',mostTitles:'Most titles',fewestTitles:'Fewest titles',random:'Random'};
const seriesSorts={title:titleSorts.title,newest:titleSorts.newest,oldest:titleSorts.oldest,random:titleSorts.random};
const recentSeriesSorts={...seriesSorts,lastAdded:titleSorts.lastAdded,firstAdded:titleSorts.firstAdded};
const shelfTitleSorts={highlights:'Highlights',...titleSorts};
const shelfSeriesSorts={highlights:'Highlights',...seriesSorts};
const favoriteSorts={title:'Name A–Z',nameDesc:'Name Z–A',random:'Random'};
const directorSorts={...shelfSorts,name:'Family name A–Z',nameDesc:'Family name Z–A'};
const byName=(a,b)=>a.name.localeCompare(b.name);
const directoryKind=kind=>kind==='director'||kind==='collection';
const byEpisode=(a,b)=>(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0)||
 (a.edition||a.episodeTitle||'').localeCompare(b.edition||b.episodeTitle||'');

export function phoneLibrary(items,{dates={},votes={},names={},shelves=[],directorFamilies={}}={}){
 const byId=new Map(),art={};
 for(const file of items){
  const {groupId:id,title,kind,poster,backdrop}=file;
  if(!byId.has(id)){
   art[id]={releaseDate:dates[id],voteCount:votes[id]};
   const year=yearLabel(file,art[id])||file.seriesYear;
   byId.set(id,{id,type:'title',kind,title,year,poster,backdrop,files:[],directors:names[id]||[],shelves:[]});
  }
  byId.get(id).files.push(file);
 }
 const groups=[...byId.values()];
 const rows=shelves.map(shelf=>{
  const titles=shelf.members.map(id=>byId.get(id)).filter(Boolean);
  for(const group of titles)group.shelves.push(shelf);
  return {...shelf,titles,count:shelf.count??titles.length};
 }).sort(byName);
 for(const group of groups){
  group.files.sort(byEpisode);
  group.terms=fold([group.title,group.year,...group.directors,...group.shelves.map(s=>s.name)].join(' '));
 }
 return {groups,byId,art,shelves:rows,directorFamilies};
}

export function isWatched(group,history){
 return history.states?.[group.id]?.watched??group.files.every(file=>history.states?.[file.id]?.watched);
}

// An offline director shelf may have since been matched to a person on the PC.
// Remove the original saved identity, even when its current ID has changed.
export function savedEntry(target,history){
 return history.favorites?.find(entry=>entry.type===target.type&&(entry.id===target.id||
  target.type==='director'&&(entry.id.startsWith('shelf:')||target.id.startsWith('shelf:'))&&fold(entry.name)===fold(target.name)));
}

export function playbackTarget(group,history,conversion){
 const available=f=>f.playable||conversion;
 const files=group.files.filter(available);
 if(group.kind==='movie'){
  if(!files.length)return null;
  return continueFor({kind:'movie',files},history.positions)||{file:movieVersions(files)[0]};
 }
 const entry=continueFor(group,history.positions);
 if(entry&&available(entry.file))return entry;
 const regular=files.filter(f=>f.season>0);
 const choices=regular.length?regular:files;
 const file=choices.find(f=>!(history.states?.[f.id]?.watched??history.states?.[group.id]?.watched)&&!history.positions?.[f.id]?.completed)||choices[0];
 return file?{file}:null;
}

export function initialFilters(view){
 return {status:'',source:'',kind:'',director:'',collection:'',year:'',length:'',missing:false,starred:false,singles:false,
  sort:view==='continue'?'recent':view==='recent'?'lastAdded':['director','collection'].includes(view)?'name':'title'};
}

// The toolbar, filter sheet and saved preferences must agree. A hidden
// filter should never be able to remove a title from a different view.
export function browseControls(view,kind='',shelf){
 const saved=view==='favorites',resume=view==='continue',directory=directoryKind(view);
 const fixed=['movie','series','director'].includes(view)||shelf?.type==='director';
 const tv=view==='series'||!fixed&&kind==='series';
 const shortcuts=saved&&directoryKind(kind);
 const fields={
  status:!saved&&!resume,source:view==='collection',kind:!fixed,singles:view==='director',starred:!saved,
  director:!shortcuts&&!tv&&!directory&&shelf?.type!=='director',
  collection:!shortcuts&&!directory&&shelf?.type!=='collection',
  length:!shortcuts&&!tv,year:!shortcuts,missing:!shortcuts
 };
 const inShelf=view==='shelf';
 const sorts=saved?favoriteSorts:resume?resumeSorts:view==='director'?directorSorts:view==='collection'?shelfSorts:
  tv&&view==='recent'?recentSeriesSorts:
  tv?(inShelf&&shelf?shelfSeriesSorts:seriesSorts):inShelf?shelfTitleSorts:titleSorts;
 const tab=saved||view==='director'?null:resume?'kind':view==='collection'?'source':'status';
 return {fields,sorts,tab};
}

export function effectiveFilters(view,filters,shelf){
 const {fields,sorts}=browseControls(view,filters.kind,shelf);
 const result={...filters},defaults=initialFilters(view);
 for(const [key,visible] of Object.entries(fields))if(!visible)result[key]=defaults[key];
 if(!Object.hasOwn(sorts,result.sort))result.sort=defaults.sort;
 return result;
}

export function rememberedFilters(view,stored){
 const filters=initialFilters(view);
 if(view==='continue'&&['movie','series'].includes(stored?.kind))filters.kind=stored.kind;
 if(view==='director'&&stored?.singles===true)filters.singles=true;
 if(['','watched','unwatched','progress'].includes(stored?.status))filters.status=stored.status;
 filters.sort=stored?.sort;
 return effectiveFilters(view,filters);
}

export function filterLibrary(library,history,{view,shelf,query='',filters,conversion},ranks){
 const {groups,art,shelves}=library;
 filters=effectiveFilters(view,filters,shelf);
 const {kind,status,director,collection,year,length,missing,starred,sort,singles}=filters;
 const term=fold(query.trim());
 const directory=directoryKind(view),saved=view==='favorites';
 const type=['movie','series'].includes(view)?view:directoryKind(kind)?'':kind;
 const progress=g=>continueFor(g,history.positions);
 function matches(group){
  if(type&&type!==group.kind||missing&&group.poster)return false;
  if(status==='progress'?!progress(group)?.inProgress:status&&(status==='watched')!==isWatched(group,history))return false;
  if(year&&String(group.year)!==year)return false;
  if(length&&!group.files.some(({duration})=>duration>0&&(length==='short'?duration<5400:length==='medium'?duration>=5400&&duration<7200:duration>=7200)))return false;
  if(director&&!group.shelves.some(s=>s.type==='director'&&s.id===director))return false;
  if(collection&&!group.shelves.some(s=>s.type==='collection'&&s.id===collection))return false;
  return true;
 }
 if(directory){
  const rows=shelves.filter(row=>row.type===view&&(!starred||savedEntry(row,history))&&
   (view!=='collection'||!filters.source||row.linkTypes?.includes(filters.source))&&
   (view!=='director'||singles||row.count>1)&&(!term||fold(row.name).includes(term)||row.titles.some(g=>g.terms.includes(term)))&&
   (row.titles.some(matches)||!row.count&&!status&&!missing&&!kind&&!year&&!length));
  if(view==='director'){
   const order=sort==='mostTitles'?'mostMovies':sort==='fewestTitles'?'fewestMovies':sort;
   const counts=new Map(rows.map(row=>[row.name,row.count]));
   return {shelves:sortDirectors(rows.map(row=>[row.name,row]),counts,order,ranks,library.directorFamilies).map(([,row])=>row),titles:[]};
  }
  return {shelves:sortCollections(rows.map(c=>({c,titles:c.titles})),sort,ranks).map(({c})=>c),titles:[]};
 }
 let titles=(saved&&directoryKind(kind)?[]:shelf?.titles||groups).filter(group=>(!term||group.terms.includes(term))&&matches(group)&&
  (!(saved||starred)||savedEntry(group,history))&&(view!=='recent'||hasAddedDate(group)));
 if(view==='continue'){
  titles=continueList(titles,g=>{
   const entry=progress(g);
   if(entry&&(conversion||entry.file.playable))return entry;
  },'all',sort);
 }else titles=sortCatalogue(titles,art,sort,ranks);
 const showShelves=saved||view==='search'&&term;
 let rows=showShelves?shelves.filter(row=>
  (!saved||!kind||row.type===kind)&&
  (!(saved||starred)||savedEntry(row,history))&&(!term||fold(row.name).includes(term))&&
  (row.titles.some(matches)||!row.count&&!type&&!status&&!missing&&!year&&!length&&!director&&!collection)):[];
 if(saved&&sort==='nameDesc'){titles.reverse();rows.reverse();}
 if(saved&&sort==='random'){
  rows=sortCollections(rows.map(c=>({c,titles:c.titles})),sort,ranks).map(({c})=>c);
 }
 return {titles,shelves:rows};
}
