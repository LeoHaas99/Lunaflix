import {creditMovies,localDateKey,matchFilmLibrary} from './director-filmography.mjs';
import {matchedId} from './director-review.mjs';
import {ownedFirst} from './recommendations.mjs';
import {titleLogo} from './title-logos.mjs';
import {themePools} from './home-themes.mjs';

const day=86400000,windowDays=30;
const pools=themePools.map(pool=>pool.map(([name,rule])=>{
 const id=name.toLowerCase().replaceAll('’','').replace(/[^a-z0-9]+/g,'-').replace(/-$/,'');
 return {id,name,rule};
}));
const byId=new Map(pools.flat().map(theme=>[theme.id,theme]));

// Alternate two halves of 30 themes. Shift each pool by a different amount
// each cycle so the same ten themes don't keep appearing together.
function scheduled(index,n){
 const pool=pools[index],cycle=Math.floor(n/pool.length);
 const start=n%pool.length<windowDays?0:windowDays;
 return pool[start+(n+cycle*index)%windowDays];
}

function alternatives(index,n){
 const pool=pools[index],today=scheduled(index,n);
 const yesterday=scheduled(index,n-1),tomorrow=scheduled(index,n+1);
 // Start on the opposite half, leaving the next daily picks available.
 const start=(pool.indexOf(today)+windowDays)%pool.length;
 return [...pool.slice(start),...pool.slice(0,start)].filter(t=>t!==today&&t!==yesterday&&t!==tomorrow);
}

export function dailyThemes(date,rotation=0){
 const n=Date.parse(date)/day;
 return pools.map((_,i)=>{
  const index=(n+i)%pools.length;
  if(!rotation)return scheduled(index,n);
  const options=alternatives(index,n);
  return options[(rotation-1)%options.length];
 });
}

// Extra rotations can borrow a theme from the past or bring its next appearance
// too close. Remember the actual selections across restarts, shared by all screens.
function selectThemes(today,rotate,get,put){
 const saved=get('homeCategoryRotation'),sameDay=saved?.day===today;
 const rotation=(sameDay?saved.rotation:0)+(rotate?1:0);
 const n=Date.parse(today)/day;
 const recent=(saved?.recent??[]).filter(entry=>entry.day>n-windowDays&&entry.day<=n);
 const current=recent.at(-1);
 if(sameDay&&!rotate&&current?.day===n&&current.ids.every(id=>byId.has(id))){
  return current.ids.map(id=>byId.get(id));
 }

 // If all complete sets have been used, recycle the oldest extra rotation
 // first. This keeps the daily schedule protected even after many refreshes.
 while((recent.length+1)*pools.length>byId.size){
  const index=recent.findIndex(entry=>entry.manual&&entry!==current);
  recent.splice(index<0?0:index,1);
 }
 const used=new Set(recent.flatMap(entry=>entry.ids));
 let picks=dailyThemes(today,rotation);
 if(picks.some(theme=>used.has(theme.id))){
  // Keep one pick per pool, even if a manual rotation used today's theme.
  const available=t=>!used.has(t.id);
  picks=picks.map((theme,i)=>{
   if(available(theme))return theme;
   const index=(n+i)%pools.length;
   return alternatives(index,n).find(available)||pools[index].find(available);
  });
  // Older installations can have uneven numbers of picks across pools.
  if(picks.includes(undefined)){
   const spare=pools.flat().filter(t=>available(t)&&!picks.includes(t));
   picks=picks.map(t=>t??spare.shift());
  }
 }
 recent.push({day:n,ids:picks.map(t=>t.id),manual:rotation>0});
 put('homeCategoryRotation',{day:today,rotation,recent});
 return picks;
}

export function discover(rule,today){
 const {genres,anyGenres,keyword,anyKeywords,decade,language,minRuntime,maxRuntime}=rule;
 return {language:'en-US',sort_by:'popularity.desc',include_adult:'false',include_video:'false',
  'vote_count.gte':100,'primary_release_date.lte':decade?(decade+9)+'-12-31':today,
  'primary_release_date.gte':decade&&decade+'-01-01',with_genres:anyGenres?.join('|')??genres?.join(','),
  with_keywords:anyKeywords?.join('|')??keyword,with_original_language:language,
  'with_runtime.gte':minRuntime||41,'with_runtime.lte':maxRuntime};
}

export function fitsTheme(movie,{genres,anyGenres,keyword,anyKeywords,decade,language,minRuntime,maxRuntime}){
 const year=Number(movie.title.releaseDate?.slice(0,4));
 return (!genres||genres.every(id=>movie.genres.includes(id)))
  &&(!anyGenres||anyGenres.some(id=>movie.genres.includes(id)))
  &&(!keyword||movie.keywords.includes(keyword))
  &&(!anyKeywords||anyKeywords.some(id=>movie.keywords.includes(id)))
  &&(!decade||year>=decade&&year<decade+10)
  &&(!language||movie.language===language)&&(!minRuntime||movie.runtime>=minRuntime)
  &&(!maxRuntime||movie.runtime>40&&movie.runtime<=maxRuntime);
}

async function movieInfo(art,id){
 const m=await art.api('movie/'+id,{language:'en-US',append_to_response:'keywords,images',include_image_language:'en,null'});
 const [title]=creditMovies([m]);
 if(title?.tmdbId!==id||!Array.isArray(m.genres)||!Array.isArray(m.keywords?.keywords))throw Error('Incomplete movie information.');
 return {title,logo:titleLogo(m.images?.logos),genres:m.genres.map(g=>g.id),keywords:m.keywords.keywords.map(k=>k.id),
  language:m.original_language,runtime:m.runtime,adult:!!m.adult};
}

// One background pass shared by every screen. Use the artwork service's rate
// limiter and leave room for interactive requests. Home never waits on TMDB.
export function homeCategories(art,get,put,now=Date.now){
 let active=null,retryAfter=0;
 const cache=new Map();
 function read(key){
  if(!cache.has(key))cache.set(key,get('home.'+key));
  return cache.get(key);
 }
 function save(key,value){
  value.saved=now();
  put('home.'+key,value);
  cache.set(key,value);
 }
 const stale=(key,days)=>!(read(key)?.saved>now()-days*day);
 async function refresh(pass,themes,today,owned){
  let failures=0;
  try{
   for(const {id,rule} of themes){
    if(pass!==active)return;
    if(!stale(id,7))continue;
    try{
     const page=await art.api('discover/movie',discover(rule,today));
     if(!Array.isArray(page?.results))throw Error('Incomplete category.');
     save(id,{titles:creditMovies(page.results.filter(t=>t&&!t.adult&&!t.video))});
    }catch{failures++;}
   }
   pass.discovering=false;
   // Load logos for the first visible tiles first, then index the whole library.
   const lists=themes.map(t=>read(t.id)?.titles||[]);
   const queue=new Set([...owned.slice(0,8),...lists.flatMap(list=>list.slice(0,7).map(t=>t.tmdbId)),...owned,...lists.flat().map(t=>t.tmdbId)]);
   let consecutive=0;
   for(const id of queue){
    if(pass!==active)return;
    if(!stale(id,60))continue;
    if(localDateKey(now())!==today)break;
    try{
     save(id,await movieInfo(art,id));
     consecutive=0;
    }catch{
     failures++;
     if(++consecutive===3)break;
    }
   }
  }finally{
   if(pass===active){
    retryAfter=failures?now()+5*60000:0;
    active=null;
   }
  }
 }
 return ({rotate=false}={})=>{
  const today=localDateKey(now()),themes=selectThemes(today,rotate===true,get,put);
  // Let an in-flight lookup finish, then stop fetching the previous set's logos.
  if(rotate===true||active&&active.day!==today)active=null;
  const files=art.items(),links=get('movieDirectorLinks',{});
  const movies=new Map(),logos={};
  for(const f of files){
   if(f.kind!=='movie')continue;
   const id=matchedId(art.metadata[f.groupId],links[f.groupId]);
   if(!Number.isSafeInteger(id)||id<=0)continue;
   const added=f.addedAt>0?f.addedAt:0;
   if(!movies.has(id)||added&&(!movies.get(id)||added<movies.get(id)))movies.set(id,added);
   const logo=read(id)?.logo;
   if(logo)logos[f.groupId]=logo;
  }
  const ids=[...movies.keys()];
  const index=ids.map(read).filter(m=>m&&!m.adult);
  let needsRefresh=ids.some(id=>stale(id,60));
  const rows=[];
  for(const {id,name,rule} of themes){
   const titles=new Map((read(id)?.titles||[]).map(t=>[t.tmdbId,t]));
   if(stale(id,7)||[...titles.keys()].some(id=>stale(id,60)))needsRefresh=true;
   for(const movie of index){
    if(fitsTheme(movie,rule))titles.set(movie.title.tmdbId,movie.title);
   }
   const list=[...titles.values()].map(t=>({...t,logo:read(t.tmdbId)?.logo||null}));
   if(list.length<4)continue;
   const {byTmdbId}=matchFilmLibrary(list,files,art.metadata,links);
   rows.push({id,name,titles:ownedFirst(list,byTmdbId)});
  }
  if(needsRefresh&&!active&&now()>=retryAfter&&art.status().configured){
   active={day:today,discovering:true};
   // Prioritize recent additions when the library is being indexed for the first time.
   void refresh(active,themes,today,ids.slice().sort((a,b)=>movies.get(b)-movies.get(a)));
  }
  const midnight=new Date(now()).setHours(24,0,0,0);
  const refreshIn=Math.max(1000,Math.min(midnight-now(),retryAfter>now()?retryAfter-now():30*60000));
  return {day:today,rows,logos,loading:!!active,loadingRows:!!active?.discovering,refreshIn};
 };
}
