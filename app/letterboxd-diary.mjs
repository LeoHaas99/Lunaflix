// Existing historical viewing records supplement measured playback.
export const diaryKey=id=>'letterboxdDiary.'+id;
const filmKey=({title,year})=>String(year)+'|'+title.normalize('NFKC').toLowerCase().trim();
const matchKey=(name,year)=>year+'|'+name.normalize('NFKD').toLowerCase().replaceAll('&','and').replace(/[^\p{L}\p{N}]/gu,'');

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
   if(!art[id]?.backdrop&&m.backdrop)record.backdrop=m.backdrop;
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
  // Only pass viewing details to statistics. Scores stay in the source diary.
  const {date,title,year,rewatch,liked,reviewed,uri,runtime,overlapped}=entry;
  return {date,title,year,rewatch,liked,reviewed,uri,runtime,overlapped,
   id:id||'diary:'+filmKey(entry),groupId:movie?.groupId,
   tmdbId:movie?.tmdbId||entry.tmdbId,backdrop:movie?.backdrop,duration:runtime||movie?.duration||0};
 });
}
