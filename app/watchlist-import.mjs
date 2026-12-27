import {csvRows,resolveDiary} from './letterboxd-diary.mjs';
import {creditMovies,creditSeries} from './director-filmography.mjs';

const keyFor=s=>s.normalize('NFKD').toLowerCase().replaceAll('&','and').replace(/[^\p{L}\p{N}]/gu,'');
export function readWatchlist(csv){
 if(typeof csv!=='string'||!csv.trim()||Buffer.byteLength(csv)>1048576)throw Error('Choose a watchlist CSV up to 1 MB.');
 const rows=csvRows(csv),headers=rows.next().value?.map(h=>h.toLowerCase());
 if(!headers?.includes('name')||!headers.includes('letterboxd uri')||headers.includes('watched date'))throw Error('Choose watchlist.csv from your Letterboxd export.');
 const entries=new Map();
 for(const row of rows){
  const value=name=>row[headers.indexOf(name)]||'';
  const uri=value('letterboxd uri'),title=value('name').replace(/\s+/g,' '),year=value('year');
  if(row.length!==headers.length||!title||title.length>500||year&&!/^\d{4}$/.test(year)||uri.length>512||
     !/^https:\/\/(?:boxd\.it\/[a-z0-9]+|letterboxd\.com\/film\/[\w-]+)\/?$/i.test(uri))throw Error('Check the title and Letterboxd URI in row '+(entries.size+2)+'.');
  entries.set(uri,{title,year,uri});
  if(entries.size>5000)throw Error('Choose up to 5,000 titles at once.');
 }
 if(!entries.size)throw Error('The watchlist is empty.');
 return [...entries.values()];
}

// Resolve only exact title/year pairs. Save a reference even when a title
// has no known year or TMDB ID, so importing never silently drops a film.
export function matchWatchTitle(entry,rows){
 if(!entry.year)return null;
 const results=rows.filter(r=>!r.adult&&(r.media_type==='movie'||r.media_type==='tv'));
 const titles=[...creditMovies(results.filter(r=>r.media_type==='movie')),...creditSeries(results.filter(r=>r.media_type==='tv'))];
 const matches=titles.filter(t=>t.releaseDate?.slice(0,4)===entry.year&&[t.title,t.originalTitle].some(s=>s&&keyFor(s)===keyFor(entry.title)));
 return matches.length===1?matches[0]:null;
}

export function watchlistImport({profiles,groups,homeMovies,art,provider}){
 const commit=(p,list)=>{
  const before=p.watchlist;
  p.watchlist=list;
  try{profiles.save();}catch(error){p.watchlist=before;throw error;}
 };
 return async (route,arg,p)=>{
  if(p.id!==arg.profile)throw Error('The current viewer has changed.');
  if(route==='watch-import'){
   const entries=readWatchlist(arg.csv);
   const catalog=new Map();
   function* cachedTitles(){
    for(const row of homeMovies()){
     if(row.title?.tmdbId)catalog.set(row.title.tmdbId,row.title);
     yield row;
    }
   }
   const matched=resolveDiary(entries,groups(),art.metadata,cachedTitles,p);
   const before=p.watchlist||[],links=new Set(before.map(w=>w.uri)),keys=new Set(before.map(w=>w.key));
   const list=[],lookups=[];
   for(const row of matched){
    const {title,year,uri,groupId,tmdbId}=row;
    const key=tmdbId?'movie:'+tmdbId:groupId?'local:'+groupId:'letterboxd:'+uri;
    if(links.has(uri)||keys.has(key))continue;
    const meta=art.metadata[groupId]||catalog.get(tmdbId);
    list.push({key,title,year,uri,media:'movie',tmdbId,groupId,saved:Date.now(),missingWhenSaved:!groupId,
     releaseDate:meta?.releaseDate||year,poster:meta?.poster,overview:meta?.overview});
    links.add(uri);keys.add(key);
    if(!tmdbId&&!groupId&&year)lookups.push(key);
   }
   if(arg.save===true&&list.length)commit(p,[...list,...before]);
   return {added:list.length,total:before.length+list.length,lookups:art.status().configured?lookups:[]};
  }
  const entry=p.watchlist?.find(w=>w.key===arg.key&&w.key.startsWith('letterboxd:'));
  if(!entry||!entry.year||!art.status().configured)return {};
  if(provider.blocked('tmdb')>Date.now())return {paused:true};
  const pick=await provider.cached('tmdb','watchMatch.'+entry.uri,30*86400000,async()=>{
   const result=await art.api('search/multi',{query:entry.title,include_adult:'false',language:'en-US'});
   return matchWatchTitle(entry,result.results||[]);
  },7*86400000);
  if(!pick||!p.watchlist.includes(entry))return {};
  const media=pick.media||'movie',key=media+':'+pick.tmdbId;
  const duplicate=p.watchlist.some(w=>w.key===key);
  const list=p.watchlist.flatMap(w=>w!==entry?[w]:duplicate?[]:[{...w,...pick,title:w.title,key,media}]);
  commit(p,list);
  return {matched:true};
 };
}
