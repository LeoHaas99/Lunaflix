import {creditMovies,localDateKey,matchFilmLibrary} from './director-filmography.mjs';
import {matchedId} from './director-review.mjs';
import {ownedFirst} from './recommendations.mjs';
import {titleLogo} from './title-logos.mjs';

const day=86400000;
// Pick one theme from each pool per day. The different lengths change the
// combinations over time and keep each theme out of the next 29 daily lineups.
const themes=[
 // Crime and intrigue
 [
  ['Martial Arts Mayhem',{keyword:779}],
  ['One Last Heist',{keyword:10051}],
  ['Survival Against All Odds',{keyword:10349}],
  ['Undercover Operations',{keyword:1568}],
  ['Revenge Is Sweet',{keyword:9748}],
  ['In the Line of Fire',{genres:[28,53]}],
  ['The World of Assassins',{keyword:782}],
  ['Organized Crime',{keyword:10291}],
  ['Whodunits',{keyword:12570}],
  ['Buddy Cops',{keyword:167316}],
  ['Neo-Noir',{keyword:207268}],
  ['The Art of the Con',{keyword:10453}],
  ['FBI Files',{keyword:1812}],
  ['High-Stakes Gambling',{keyword:395}],
  ['Missing Persons',{keyword:156091}],
  ['Political Thrillers',{keyword:209817}],
  ['Prison Breaks',{keyword:9777}],
  ['Cat and Mouse',{keyword:15076}],
  ['Falsely Accused',{keyword:769}],
  ['Conspiracies',{keyword:10410}],
  ['Bank Robberies',{keyword:15363}],
  ['Paranoia',{keyword:2340}],
  ['Street Gangs',{keyword:542}],
  ['Double Agents',{keyword:3637}],
  ['Blackmail',{keyword:1936}],
  ['Crooked Cops',{keyword:11734}],
  ['Stalkers',{keyword:10333}],
  ['Secret Societies',{keyword:2908}],
  ['Drug Trafficking',{keyword:2149}],
  ['Webs of Deception',{keyword:9758}],
  ['Shootouts',{keyword:10950}],
  ['Under Surveillance',{keyword:18420}],
 ],
 // History, art and adaptations
 [
  ['From Page to Screen',{keyword:818}],
  ['Based on True Stories',{keyword:9672}],
  ['Comic Book Adaptations',{keyword:9717}],
  ['Tales of Friendship',{keyword:6054}],
  ['History on Screen',{genres:[36]}],
  ['Romantic Comedies',{genres:[10749,35]}],
  ['Movies About War',{genres:[10752]}],
  ['Biopics',{keyword:5565}],
  ['Based on Video Games',{keyword:41645}],
  ['World War II Stories',{keyword:1956}],
  ['Movies About Making Movies',{keyword:33490}],
  ['Period Dramas',{keyword:15060}],
  ['Manga Adaptations',{keyword:13141}],
  ['Journalists on the Job',{keyword:736}],
  ['From Stage to Screen',{keyword:10181}],
  ['The Cold War',{keyword:2106}],
  ['Lives of Musicians',{keyword:4048}],
  ['Remakes',{keyword:9714}],
  ['Revolutions',{keyword:2020}],
  ['Writers on Screen',{keyword:13028}],
  ['World War I',{keyword:2504}],
  ['From TV to the Big Screen',{keyword:269769}],
  ['Musicals',{keyword:4344}],
  ['Medieval Times',{keyword:161257}],
  ['Based on Short Stories',{keyword:156866}],
  ['The World of Politics',{keyword:6078}],
  ['Directed by Women',{keyword:187056}],
  ['The Vietnam War',{keyword:2957}],
  ['Young Adult Adaptations',{keyword:246466}],
  ['Documentary Picks',{genres:[99]}],
  ['Royalty on Screen',{keyword:9920}],
  ['Myths and Legends',{keyword:185343}],
  ['Anthology Films',{keyword:9706}],
 ],
 // Places and journeys
 [
  ['Behind Bars',{keyword:378}],
  ['New York Stories',{keyword:242}],
  ['Road Trips',{keyword:7312}],
  ['London on Screen',{keyword:212}],
  ['Island Stories',{keyword:2041}],
  ['Paris on Screen',{keyword:90}],
  ['Los Angeles on Screen',{keyword:12670}],
  ['Into the Desert',{keyword:18034}],
  ['Las Vegas Nights',{keyword:14570}],
  ['All Aboard',{keyword:13008}],
  ['Small Town Stories',{keyword:1415}],
  ['Into the Jungle',{keyword:10787}],
  ['Hotel Guests',{keyword:612}],
  ['Tokyo Stories',{keyword:12369}],
  ['In the Mountains',{keyword:1262}],
  ['At Sea',{keyword:658}],
  ['Chicago on Screen',{keyword:520}],
  ['Deep in the Woods',{keyword:5774}],
  ['Up in the Air',{keyword:3800}],
  ['Castles on Screen',{keyword:3098}],
  ['Deep in Texas',{keyword:1556}],
  ['Underwater',{keyword:14785}],
  ['At the Beach',{keyword:966}],
  ['Hospital Stories',{keyword:11612}],
  ['San Francisco Stories',{keyword:582}],
  ['Village Life',{keyword:5331}],
  ['Egypt on Screen',{keyword:1160}],
  ['Behind Mansion Doors',{keyword:12545}],
  ['Berlin Stories',{keyword:220}],
  ['Summertime',{keyword:13088}],
  ['Amusement Parks',{keyword:155582}],
  ['Hong Kong Stories',{keyword:12354}],
  ['Winter Stories',{keyword:1442}],
  ['Mexico on Screen',{keyword:534}],
  ['Stranded',{keyword:9743}],
  ['Set in Italy',{keyword:131}],
  ['Out in the Country',{keyword:11004}],
  ['Vacation Movies',{keyword:6876}],
 ],
 // Horror and the supernatural
 [
  ['Robots on Screen',{keyword:14544}],
  ['Vampire Movies',{keyword:3133}],
  ['Here Be Dragons',{keyword:12554}],
  ['Zombie Movies',{keyword:12377}],
  ['Haunted Houses',{keyword:3358}],
  ['A Touch of Magic',{keyword:2343}],
  ['Artificial Intelligence',{keyword:310}],
  ['Tales of Pirates',{keyword:12988}],
  ['Found Footage',{keyword:163053}],
  ['Witchcraft',{keyword:616}],
  ['Shark Movies',{keyword:15097}],
  ['Ghost Stories',{keyword:162846}],
  ['Slashers',{keyword:12339}],
  ['Curses',{keyword:10541}],
  ['Psychological Horror',{keyword:295907}],
  ['Werewolves',{keyword:12564}],
  ['Cults',{keyword:6158}],
  ['Body Horror',{keyword:283085}],
  ['Nightmares',{keyword:3030}],
  ['Home Invasions',{keyword:14903}],
  ['Demons',{keyword:15001}],
  ['Animal Horror',{keyword:223059}],
  ['The Afterlife',{keyword:6155}],
  ['Survival Horror',{keyword:50009}],
  ['The Occult',{keyword:156174}],
  ['Gothic Horror',{keyword:15032}],
  ['Possession',{keyword:9712}],
  ['Kaiju',{keyword:161791}],
  ['Cosmic Horror',{keyword:287274}],
  ['Halloween Night',{keyword:3335}],
  ['Viral Outbreaks',{keyword:188957}],
  ['In Isolation',{keyword:1533}],
  ['Immortality',{keyword:4978}],
  ['Supernatural Horror',{keyword:256183}],
 ],
 // Relationships and character stories
 [
  ['High School Days',{keyword:6270}],
  ['Dark Comedies',{keyword:10123}],
  ['Sports Movies',{keyword:6075}],
  ['In the Courtroom',{keyword:33519}],
  ['Coming of Age',{keyword:10683}],
  ['Family Ties',{keyword:10235}],
  ['Psychological Thrillers',{keyword:12565}],
  ['First Love',{keyword:157303}],
  ['Fierce Rivals',{keyword:9823}],
  ['Fathers and Daughters',{keyword:240303}],
  ['A Shot at Redemption',{keyword:11436}],
  ['Wedding Bells',{keyword:13027}],
  ['Betrayal',{keyword:10085}],
  ['Female Friendships',{keyword:5248}],
  ['Obsession',{keyword:1523}],
  ['Fathers and Sons',{keyword:240119}],
  ['Love Triangles',{keyword:128}],
  ['Self-Discovery',{keyword:2796}],
  ['Dysfunctional Families',{keyword:10041}],
  ['College Life',{keyword:3616}],
  ['Forbidden Love',{keyword:3691}],
  ['Mothers and Daughters',{keyword:240315}],
  ['Loneliness',{keyword:9957}],
  ['Unlikely Friendships',{keyword:167982}],
  ['Rooting for the Underdog',{keyword:240}],
  ['Unrequited Love',{keyword:10048}],
  ['Sibling Stories',{keyword:380}],
  ['Teachers on Screen',{keyword:10508}],
  ['LGBTQ+ Stories',{keyword:158718}],
  ['Opposites Attract',{keyword:165301}],
  ['Found Families',{keyword:248927}],
  ['Living with Loss',{keyword:9872}],
  ['Childhood Friends',{keyword:160246}],
  ['Semi-Autobiographical Films',{keyword:165402}],
  ['Married Life',{keyword:1157}],
  ['Inspiring Stories',{keyword:281585}],
 ],
 // Genre pairings and running times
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
  ['Comedy Dramas',{genres:[18,35]}],
  ['Fantasy Romances',{genres:[14,10749]}],
  ['Crime and Action',{genres:[28,80]}],
  ['Family Animation',{genres:[16,10751]}],
  ['Horror Mysteries',{genres:[9648,27]}],
  ['Historical Dramas',{genres:[18,36]}],
  ['Sci-Fi Comedies',{genres:[35,878]}],
  ['Action Adventures',{genres:[12,28]}],
  ['Romance Under 100 Minutes',{genres:[10749],maxRuntime:99}],
  ['Animated Fantasy',{genres:[16,14]}],
  ['Crime Thrillers',{genres:[53,80]}],
  ['Family Adventures',{genres:[12,10751]}],
  ['Mystery Comedies',{genres:[35,9648]}],
  ['Wartime Action',{genres:[28,10752]}],
  ['Music Dramas',{genres:[18,10402]}],
  ['Horror Under 90 Minutes',{genres:[27],maxRuntime:89}],
  ['Fantasy Comedies',{genres:[14,35]}],
  ['Animated Action',{genres:[16,28]}],
  ['Sci-Fi Mysteries',{genres:[9648,878]}],
  ['Epic Adventures',{genres:[12],minRuntime:150}],
  ['Comedies Under 90 Minutes',{genres:[35],maxRuntime:89}],
  ['Romantic Thrillers',{genres:[10749,53]}],
 ],
 // Action, adventure and competition
 [
  ['Vigilantes',{keyword:7002}],
  ['Treasure Hunts',{keyword:6956}],
  ['A Race Against Time',{keyword:4776}],
  ['Sword Fights',{keyword:9725}],
  ['Kidnapping',{keyword:1930}],
  ['Rescue Missions',{keyword:11107}],
  ['In the Boxing Ring',{keyword:209476}],
  ['Bounty Hunters',{keyword:801}],
  ['Samurai Cinema',{keyword:1462}],
  ['On the Run',{keyword:10562}],
  ['Race Day',{keyword:830}],
  ['Mercenaries',{keyword:3070}],
  ['Pilots on Screen',{keyword:3203}],
  ['Taken Hostage',{keyword:1562}],
  ['Kung Fu',{keyword:780}],
  ['Submarines',{keyword:339}],
  ['Football on Film',{keyword:13042}],
  ['One-Man Armies',{keyword:13116}],
  ['Vikings',{keyword:5895}],
  ['The Chase',{keyword:3713}],
  ['Archaeology Adventures',{keyword:41586}],
  ['Snipers',{keyword:1589}],
  ['Baseball Movies',{keyword:1480}],
  ['Swashbucklers',{keyword:157186}],
  ['Motorcycles',{keyword:14735}],
  ['Battle Lines',{keyword:14643}],
  ['Ninjas',{keyword:10278}],
  ['Expeditions',{keyword:1963}],
  ['Shipwrecks',{keyword:2580}],
  ['Hand-to-Hand Combat',{keyword:188955}],
  ['Modern Westerns',{keyword:168713}],
  ['Tournaments',{keyword:12380}],
  ['Knights',{keyword:10466}],
  ['Rebellions',{keyword:11196}],
  ['Black Ops',{keyword:175056}],
  ['Antiheroes',{keyword:2095}],
  ['Into the Wilderness',{keyword:3593}],
 ],
 // Decades and filmmaking styles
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
  ['Film Noir',{keyword:9807}],
  ['80s Horror',{genres:[27],decade:1980}],
  ['90s Romance',{genres:[10749],decade:1990}],
  ['Black and White',{keyword:12999}],
  ['Sci-Fi of the 2010s',{genres:[878],decade:2010}],
  ['60s Westerns',{genres:[37],decade:1960}],
  ['2000s Comedies',{genres:[35],decade:2000}],
  ['Stop-Motion Animation',{keyword:10121}],
  ['70s Thrillers',{genres:[53],decade:1970}],
  ['90s Animation',{genres:[16],decade:1990}],
  ['Nonlinear Timelines',{keyword:157171}],
  ['Action in the 2010s',{genres:[28],decade:2010}],
  ['50s Cinema',{decade:1950}],
  ['Fantasy of the 2000s',{genres:[14],decade:2000}],
  ['Breaking the Fourth Wall',{keyword:11687}],
  ['80s Comedies',{genres:[35],decade:1980}],
  ['90s Crime',{genres:[80],decade:1990}],
  ['Animation Meets Live Action',{keyword:209220}],
  ['Horror of the 2010s',{genres:[27],decade:2010}],
  ['60s Dramas',{genres:[18],decade:1960}],
  ['Silent Cinema',{keyword:154802}],
 ],
 // Science fiction and fantasy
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
  ['Cyberpunk',{keyword:12190}],
  ['Fairy Tales',{keyword:3205}],
  ['Astronauts',{keyword:14626}],
  ['Dinosaurs',{keyword:12616}],
  ['Time Loops',{keyword:10854}],
  ['Superpowers',{keyword:33637}],
  ['Virtual Reality',{keyword:4563}],
  ['Greek Mythology',{keyword:2036}],
  ['Space Opera',{keyword:161176}],
  ['Scientists on Screen',{keyword:14760}],
  ['Sword and Sorcery',{keyword:234213}],
  ['Alien Invasions',{keyword:14909}],
  ['Dream Worlds',{keyword:1566}],
  ['Cyborgs',{keyword:679}],
  ['Epic Quests',{keyword:207372}],
  ['Steampunk',{keyword:10028}],
  ['Alternate Universes',{keyword:245157}],
  ['Wizards',{keyword:177912}],
  ['The End of the World',{keyword:10150}],
  ['Princesses',{keyword:7376}],
  ['Experiments',{keyword:1706}],
  ['Dark Fantasy',{keyword:177895}],
  ['Alien Planets',{keyword:10158}],
  ['Secret Identities',{keyword:1308}],
  ['Alternate History',{keyword:12026}],
  ['Mutants',{keyword:1852}],
  ['Prophecies',{keyword:530}],
  ['Space Stations',{keyword:156039}],
  ['Surreal Cinema',{keyword:9887}],
 ],
 // World cinema, comedy and other picks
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
  ['French Comedies',{language:'fr',genres:[35]}],
  ['Parodies',{keyword:9755}],
  ['Japanese Horror',{language:'ja',genres:[27]}],
  ['Talking Animals',{keyword:267848}],
  ['German-Language Cinema',{language:'de'}],
  ['Satire',{keyword:8201}],
  ['Spanish-Language Thrillers',{language:'es',genres:[53]}],
  ['Dog Movies',{keyword:15162}],
  ['Korean Dramas',{language:'ko',genres:[18]}],
  ['Mockumentaries',{keyword:11800}],
  ['Hindi Cinema',{language:'hi'}],
  ['Buddy Comedies',{keyword:167541}],
  ['Italian Cinema',{language:'it'}],
  ['Body Swaps',{keyword:33721}],
  ['Cantonese Action',{language:'cn',genres:[28]}],
  ['Slapstick',{keyword:9253}],
  ['French Romances',{language:'fr',genres:[10749]}],
  ['Adult Animation',{keyword:161919}],
  ['Portuguese-Language Cinema',{language:'pt'}],
  ['Fish Out of Water',{keyword:11860}],
  ['Mandarin Action',{language:'zh',genres:[28]}],
  ['Teen Comedies',{keyword:155722}],
  ['Danish Cinema',{language:'da'}],
  ['Mistaken Identity',{keyword:10325}],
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
