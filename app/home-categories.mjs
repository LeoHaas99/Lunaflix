import {creditMovies,localDateKey,matchFilmLibrary} from './director-filmography.mjs';
import {matchedId} from './director-review.mjs';
import {ownedFirst} from './recommendations.mjs';
import {titleLogo} from './title-logos.mjs';

const day=86400000;
// Pick one row per pool. Different pool lengths vary the mix from day to day.
// Each pool needs at least five themes for the three reserved days and two manual rotations.
const themes=[
 [
  ['Martial Arts Mayhem',{keyword:779}],
  ['One Last Heist',{keyword:10051}],
  ['Survival Against All Odds',{keyword:10349}],
  ['Undercover Operations',{keyword:1568}],
  ['Revenge Is Sweet',{keyword:9748}],
  ['In the Line of Fire',{genres:[28,53]}],
  ['The World of Assassins',{keyword:782}],
  ['Organized Crime',{keyword:10291}],
 ],
 [
  ['From Page to Screen',{keyword:818}],
  ['Based on True Stories',{keyword:9672}],
  ['Comic Book Adaptations',{keyword:9717}],
  ['Tales of Friendship',{keyword:6054}],
  ['History on Screen',{genres:[36]}],
  ['Romantic Comedies',{genres:[10749,35]}],
  ['Movies About War',{genres:[10752]}],
 ],
 [
  ['Behind Bars',{keyword:378}],
  ['New York Stories',{keyword:242}],
  ['Road Trips',{keyword:7312}],
  ['London on Screen',{keyword:212}],
  ['Island Stories',{keyword:2041}],
  ['Paris on Screen',{keyword:90}],
  ['Los Angeles on Screen',{keyword:12670}],
 ],
 [
  ['Robots on Screen',{keyword:14544}],
  ['Vampire Movies',{keyword:3133}],
  ['Here Be Dragons',{keyword:12554}],
  ['Zombie Movies',{keyword:12377}],
  ['Haunted Houses',{keyword:3358}],
  ['A Touch of Magic',{keyword:2343}],
  ['Artificial Intelligence',{keyword:310}],
  ['Tales of Pirates',{keyword:12988}],
 ],
 [
  ['High School Days',{keyword:6270}],
  ['Dark Comedies',{keyword:10123}],
  ['Sports Movies',{keyword:6075}],
  ['In the Courtroom',{keyword:33519}],
  ['Coming of Age',{keyword:10683}],
  ['Family Ties',{keyword:10235}],
  ['Psychological Thrillers',{keyword:12565}],
 ],
 [
  ['Animated Adventures',{genres:[16,12]}],
  ['Horror Comedies',{genres:[27,35]}],
  ['Romantic Dramas',{genres:[10749,18]}],
  ['Crime Comedies',{genres:[80,35]}],
  ['Sci-Fi Horror',{genres:[878,27]}],
  ['Historical Adventures',{genres:[36,12]}],
  ['Sci-Fi Action',{genres:[878,28]}],
  ['Music Movies',{genres:[10402]}],
  ['Family Comedies',{genres:[10751,35]}],
 ],
 [
  ['Vigilantes',{keyword:7002}],
  ['Treasure Hunts',{keyword:6956}],
  ['A Race Against Time',{keyword:4776}],
  ['Sword Fights',{keyword:9725}],
  ['Kidnapping',{keyword:1930}],
  ['Rescue Missions',{keyword:11107}],
 ],
 [
  ['90s Action Classics',{genres:[28],decade:1990}],
  ['Thrillers of the 2000s',{genres:[53],decade:2000}],
  ['80s Sci-Fi',{genres:[878],decade:1980}],
  ['Crime in the 2010s',{genres:[80],decade:2010}],
  ['70s Cinema',{decade:1970}],
  ['90s Comedies',{genres:[35],decade:1990}],
  ['2000s Adventures',{genres:[12],decade:2000}],
  ['80s Action Heroes',{genres:[28],decade:1980}],
  ['Drama in the 2010s',{genres:[18],decade:2010}],
 ],
 [
  ['Dystopian Futures',{keyword:4565}],
  ['Adventures in Time',{keyword:4379}],
  ['Alien Encounters',{keyword:9951}],
  ['After the Apocalypse',{keyword:4458}],
  ['Beyond Earth',{keyword:3801}],
  ['Monster Movies',{keyword:1299}],
  ['Superhero Movies',{keyword:9715}],
  ['When Disaster Strikes',{keyword:10617}],
  ['Fantasy Adventures',{genres:[14,12]}],
  ['Sci-Fi Thrillers',{genres:[878,53]}],
 ],
 [
  ['Korean Thrillers',{genres:[53],language:'ko'}],
  ['On the Case',{keyword:703}],
  ['Under 90 Minutes',{maxRuntime:89}],
  ['Spy Movies',{keyword:470}],
  ['Japanese Animation',{genres:[16],language:'ja'}],
  ['Mysteries & Thrills',{genres:[9648,53]}],
  ['The Wild West',{genres:[37]}],
  ['Action Comedies',{genres:[28,35]}],
  ['On the Trail of a Serial Killer',{keyword:10714}],
  ['Horror After Dark',{genres:[27]}],
  ['Epic Movies',{minRuntime:150}],
 ],
];

export function dailyThemes(date,rotation=0){
 const n=Date.parse(date)/day;
 return themes.map((_,i)=>{
  const pool=themes[(n+i)%themes.length];
  // Manual rotations step back through each pool, skipping yesterday, today and tomorrow.
  const back=rotation?2+(rotation-1)%(pool.length-3):0;
  const [name,rule]=pool[(n+pool.length-back)%pool.length];
  return {id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,rule};
 });
}

function discover(rule,today){
 const {genres,keyword,decade,language,minRuntime,maxRuntime}=rule;
 return {language:'en-US',sort_by:'popularity.desc',include_adult:'false',include_video:'false',
  'vote_count.gte':100,'primary_release_date.lte':decade?(decade+9)+'-12-31':today,
  'primary_release_date.gte':decade&&decade+'-01-01',with_genres:genres?.join(','),
  with_keywords:keyword,with_original_language:language,'with_runtime.gte':minRuntime||41,'with_runtime.lte':maxRuntime};
}

export function fitsTheme(movie,{genres,keyword,decade,language,minRuntime,maxRuntime}){
 const year=Number(movie.title.releaseDate?.slice(0,4));
 return (!genres||genres.every(id=>movie.genres.includes(id)))&&(!keyword||movie.keywords.includes(keyword))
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
 let loading=false,retryAfter=0;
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
 async function refresh(themes,today,owned){
  let failures=0;
  try{
   for(const {id,rule} of themes){
    if(!stale(id,7))continue;
    try{
     const page=await art.api('discover/movie',discover(rule,today));
     if(!Array.isArray(page?.results))throw Error('Incomplete category.');
     save(id,{titles:creditMovies(page.results.filter(t=>t&&!t.adult&&!t.video))});
    }catch{failures++;}
   }
   // Load logos for the first visible tiles first, then index the whole library.
   const lists=themes.map(t=>read(t.id)?.titles||[]);
   const queue=new Set([...owned.slice(0,8),...lists.flatMap(list=>list.slice(0,7).map(t=>t.tmdbId)),...owned,...lists.flat().map(t=>t.tmdbId)]);
   let consecutive=0;
   for(const id of queue){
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
   retryAfter=failures?now()+5*60000:0;
   loading=false;
  }
 }
 return ({rotate=false}={})=>{
  const today=localDateKey(now()),saved=get('homeCategoryRotation');
  let rotation=saved?.day===today?saved.rotation:0;
  if(rotate===true){
   rotation++;
   put('homeCategoryRotation',{day:today,rotation});
  }
  const themes=dailyThemes(today,rotation),files=art.items(),links=get('movieDirectorLinks',{});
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
  if(needsRefresh&&!loading&&now()>=retryAfter&&art.status().configured){
   loading=true;
   // Prioritize recent additions when the library is being indexed for the first time.
   void refresh(themes,today,ids.slice().sort((a,b)=>movies.get(b)-movies.get(a)));
  }
  const midnight=new Date(now()).setHours(24,0,0,0);
  const refreshIn=Math.max(1000,Math.min(midnight-now(),retryAfter>now()?retryAfter-now():30*60000));
  return {day:today,rows,logos,loading,refreshIn};
 };
}
