// Keep diary history apart from resume points, watch flags and playback samples.
// Imports are explicit, local and scoped to the selected viewer.
import {validReleaseDate} from './public/release-dates.js';

export const diaryKey=id=>'letterboxdDiary.'+id;
const filmKey=({title,year})=>String(year)+'|'+title.normalize('NFKC').toLowerCase().trim();
const matchKey=(name,year)=>year+'|'+name.normalize('NFKD').toLowerCase().replaceAll('&','and').replace(/[^\p{L}\p{N}]/gu,'');
const limit=20000;

export function* csvRows(value){
 const text=value.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
 let cells=[],cell='',quoted=false,closed=false;
 for(let i=0;i<=text.length;i++){
  const c=text[i]??'\n';
  if(quoted){
   if(c!=='"')cell+=c;
   else if(text[i+1]==='"'){cell+='"';i++;}
   else{quoted=false;closed=true;}
  }else if(c===','||c==='\n'){
   if(cells.length>60)throw Error('Too many columns in this CSV.');
   cells.push(cell.trim());cell='';closed=false;
   if(c==='\n'){
    if(cells.some(Boolean))yield cells;
    cells=[];
   }
  }else if(c==='"'&&!cell&&!closed)quoted=true;
  else if(!closed&&c!=='"')cell+=c;
  else if(c.trim())throw Error('Invalid CSV quoting. Choose the original export.');
 }
 if(quoted)throw Error('Incomplete CSV. Check the last line and try again.');
}

export function parseDiary(csv){
 if(typeof csv!=='string'||!csv.trim()||Buffer.byteLength(csv)>4*1024*1024)throw Error('Choose a non-empty diary.csv up to 4 MB.');
 const rows=csvRows(csv),headers=rows.next().value?.map(h=>h.toLowerCase());
 if(!['name','year','watched date'].every(key=>headers?.includes(key)))throw Error('Choose diary.csv with Name, Year and Watched Date columns.');
 const entries=[];
 let line=1;
 for(const row of rows){
  line++;
  const value=name=>row[headers.indexOf(name)]||'';
  const date=value('watched date'),title=value('name').replace(/\s+/g,' '),year=value('year');
  const score=value('rating'),rating=Number(score),uri=value('letterboxd uri');
  if(row.length!==headers.length||!title||title.length>500||!date||validReleaseDate(date)!==date||
     year&&!/^\d{4}$/.test(year)||score&&(!Number.isInteger(rating*2)||rating<.5||rating>5)){
   throw Error('Check the title, date, year and rating in diary row '+line+'. No changes were made.');
  }
  const entry={date,title,year,rating:score?rating:null,rewatch:/^(yes|true|1)$/i.test(value('rewatch'))};
  if(uri.length<512&&/^https:\/\/(?:boxd\.it\/[a-z0-9]+|letterboxd\.com\/(?:[\w-]+\/)?film\/[\w-]+(?:\/\d+)?)\/?$/i.test(uri))entry.uri=uri;
  // Optional explicit matches for alternative cuts and TV specials.
  const match=Number(value('tmdb id')),seconds=Number(value('runtime seconds'));
  if(Number.isSafeInteger(match)&&match>0)entry.tmdbId=match;
  if(Number.isSafeInteger(seconds)&&seconds>0&&seconds<=86400)entry.runtime=seconds;
  for(const flag of ['liked','reviewed'])if(headers.includes(flag))entry[flag]=/^(yes|true|1)$/i.test(value(flag));
  entries.push(entry);
  if(entries.length>limit)throw Error('The diary can contain up to '+limit+' entries.');
 }
 if(!entries.length)throw Error('No dated entries were found. Choose diary.csv.');
 return entries;
}

// An exported short URL can differ from the public diary link. Use the film,
// actual viewing date and occurrence that day to merge either representation.
export function mergeDiary(previous,incoming){
 const indexed=new Map();
 function add(entries){
  const counts=new Map(),links=new Set();
  for(const entry of entries){
   const key=entry.date+'|'+filmKey(entry);
   if(entry.uri){
    const link=key+'|'+entry.uri;
    if(links.has(link))continue;
    links.add(link);
   }
   const n=counts.get(key)||0;
   counts.set(key,n+1);
   const slot=n+'|'+key,old=indexed.get(slot);
   indexed.set(slot,{...old,...entry});
  }
 }
 add(previous);
 const size=indexed.size;
 add(incoming);
 if(indexed.size>limit)throw Error('The combined diary exceeds '+limit+' entries.');
 return {added:indexed.size-size,entries:[...indexed.values()].sort((a,b)=>b.date.localeCompare(a.date))};
}

export function resolveDiary(entries,groups,art,homeMovies,profile){
 if(!entries.length)return [];
 const titles=new Map(),years=new Map(),byTmdb=new Map(),catalogue=new Map();
 function register(title,year,id){
  if(!title||!year)return;
  const key=matchKey(title,year);
  if(key.endsWith('|'))return;
  if(!titles.has(key))titles.set(key,new Set());
  titles.get(key).add(id);
 }
 for(const g of groups){
  if(g.kind!=='movie')continue;
  const meta=art[g.id],year=meta?.releaseDate?.slice(0,4)||g.year;
  years.set(g.id,year);
  const preferred=g.files.find(f=>f.id===profile.editions?.[g.id]);
  const file=preferred?.duration?preferred:g.files.find(f=>f.duration>0);
  const duration=file?.duration||g.files.map(f=>profile.positions?.[f.id]?.duration).find(d=>d>0);
  catalogue.set(g.id,{groupId:g.id,tmdbId:meta?.tmdbId,duration:Math.round(duration)||0});
  for(const name of [g.title,meta?.title,...g.files.map(f=>f.title)]){
   register(name,year,g.id);
   // Festival and theatrical release years can differ.
   if(g.year&&Math.abs(Number(g.year)-Number(year))<=2)register(name,g.year,g.id);
  }
  if(meta?.tmdbId){
   const ids=byTmdb.get(meta.tmdbId)||[];
   ids.push(g.id);byTmdb.set(meta.tmdbId,ids);
  }
 }
 // Home already caches runtimes and original titles for movies outside the
 // library too. No network work is scheduled by an import or report.
 for(const {title:m,runtime} of homeMovies()){
  if(!m?.tmdbId)continue;
  const year=m.releaseDate?.slice(0,4);
  const ids=byTmdb.get(m.tmdbId)||['tmdb:'+m.tmdbId];
  for(const id of ids){
   const record=catalogue.get(id)||{tmdbId:m.tmdbId};
   if(!record.duration&&runtime>0)record.duration=Math.round(runtime*60);
   catalogue.set(id,record);
   register(m.title,year||years.get(id),id);
   register(m.originalTitle,year||years.get(id),id);
  }
 }
 return entries.map(entry=>{
  const ids=titles.get(matchKey(entry.title,entry.year));
  const matched=byTmdb.get(entry.tmdbId);
  const explicit=matched?.length===1?matched[0]:'tmdb:'+entry.tmdbId;
  const id=entry.tmdbId?explicit:ids?.size===1?[...ids][0]:null;
  const movie=catalogue.get(id);
  return {...entry,id:id||'diary:'+filmKey(entry),groupId:movie?.groupId,
   tmdbId:movie?.tmdbId||entry.tmdbId,duration:entry.runtime||movie?.duration||0};
 });
}

export function diaryImport({get,put,groups,metadata,homeMovies},p,arg){
 if(arg?.profile!==p.id)throw Error('The active viewer changed. Reopen Viewing statistics.');
 const key=diaryKey(p.id),prior=get(key,{revision:0,entries:[]});
 const incoming=parseDiary(arg.csv);
 const {entries,added}=mergeDiary(prior.entries,incoming);
 const resolved=resolveDiary(entries,groups(),metadata,homeMovies,p);
 const summary={revision:prior.revision,added,total:entries.length,first:entries.at(-1).date,last:entries[0].date,
  matched:resolved.filter(e=>e.groupId).length,timed:resolved.filter(e=>e.duration).length};
 if(arg.save===true){
  if(arg.revision!==prior.revision)throw Error('The diary changed on another screen. Preview the import again.');
  // Freeze historical estimates at import. Later playback that day is a new
  // viewing, even if an edition changes or leaves the library.
  const snapshot=resolved.map(({id,groupId,duration,...row})=>({
   ...row,runtime:duration||undefined,
   overlapped:row.overlapped??!!p.viewingDays?.[row.date]?.[id]
  }));
  put(key,{entries:snapshot,revision:prior.revision+1});
 }
 return summary;
}
