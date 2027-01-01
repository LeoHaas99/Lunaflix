import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {dailyThemes,discover,homeCategories,fitsTheme} from '../app/home-categories.mjs';
import {themePools} from '../app/home-themes.mjs';
import {titleLogo} from '../app/title-logos.mjs';
import {addMovieLogo,categoryTitles,connectCardLogos,connectCategories} from '../app/public/home-categories.js';

const day='2026-12-20';

test('the Home button rotates once, ignores stale polls and waits for rows without waiting for logos',async t=>{
 const node=()=>({setAttribute(k,v){this[k]=v;},append(){},focus(){document.activeElement=this;}});
 let wake;
 globalThis.document={createElement:node,createElementNS:node,addEventListener(_,listener){wake=listener;}};
 const card=node(),messages=[],requests=[],painted=[];
 let scrolled=0;
 const daily={querySelector:()=>({querySelector:()=>card,scrollIntoView(){scrolled++;}})};
 const load=rotate=>new Promise((resolve,reject)=>requests.push({rotate,resolve,reject}));
 const {button,update}=connectCategories(load,rows=>painted.push(rows),{daily,notify:m=>messages.push(m)});
 t.after(()=>{update(false);delete globalThis.document;});
 update(true,'movies');
 assert.equal(button.hidden,true);
 requests[0].resolve({rows:['old']});
 await setImmediate();
 assert.equal(button.hidden,false);
 wake();
 button.onclick();
 button.onclick();
 assert.deepEqual(requests.map(r=>r.rotate),[false,false,true]);
 requests[2].resolve({loading:true,loadingRows:true,rows:['partial']});
 requests[1].resolve({rows:['stale']});
 await setImmediate();
 assert.equal(button['aria-busy'],'true');
 assert.deepEqual(painted.at(-1),['old']);
 wake();
 assert.equal(requests[3].rotate,false);
 requests[3].resolve({loading:true,loadingRows:false,rows:['new']});
 await setImmediate();
 assert.deepEqual(painted.at(-1),['new']);
 assert.equal(document.activeElement,card);
 assert.equal(scrolled,1);
 assert.equal(button['aria-busy'],'false');
 button.onclick();
 requests[4].reject(Error('offline'));
 await setImmediate();
 assert.equal(messages.length,1);
 assert.equal(button['aria-disabled'],'false');
 assert.deepEqual(painted.at(-1),['new']);
 button.onclick();
 update(false);
 requests[5].resolve({rows:['late']});
 await setImmediate();
 assert.equal(scrolled,1);
 assert.deepEqual(painted.at(-1),['new']);
});

test('visible seasons share a lookup and get a late logo without replacing the cards',async t=>{
 let notify;
 const observed=new Set(),requests=[];
 globalThis.IntersectionObserver=class {
  constructor(callback){notify=callback;}
  observe(frame){observed.add(frame);}
  unobserve(frame){observed.delete(frame);}
  disconnect(){observed.clear();}
 };
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){},append(){},remove(){}})};
 t.after(()=>{delete globalThis.document;delete globalThis.IntersectionObserver;});
 const loader=connectCardLogos(async ids=>{requests.push(ids);return {};});
 const frames=[1,2,3].map(()=>({isConnected:true,querySelector(){return this.brand;},append(node){this.brand=node;}}));
 frames.forEach((frame,i)=>loader.show(frame,{id:'season'+i,seriesId:i<2?'series':'other',title:'TV'}));
 notify(frames.slice(0,2).map(target=>({target,isIntersecting:true})));
 await setImmediate();
 assert.deepEqual(requests,[['series']]);
 assert.equal(observed.size,1);
 const logos=()=>frames.map(frame=>frame.brand.dataset.logo);
 assert.deepEqual(logos(),['','','']);
 loader.seed({series:'show.png'});
 assert.deepEqual(logos(),['show.png','show.png','']);
 loader.reset();
 loader.seed({other:'detached.png'});
 assert.equal(observed.size,0);
 assert.deepEqual(logos(),['show.png','show.png','']);
});

test('a blocked contrast request retries the ordinary logo before falling back to text',t=>{
 const images=[],labels=[];
 globalThis.document={createElement(tag){
  const node={dataset:{},setAttribute(){},append(){},remove(){this.removed=true;},classList:new Set()};
  if(tag==='img')images.push(node);
  if(tag==='strong')labels.push(node);
  return node;
 }};
 t.after(()=>delete globalThis.document);
 const logo='https://image.tmdb.org/t/p/w500/title.png';
 const draw=()=>addMovieLogo({querySelector(){},append(){}},{title:{title:'Movie'},art:{logo}});
 draw();
 assert.equal(images[0].crossOrigin,'anonymous');
 assert.notEqual(images[0].src,logo);
 images[0].onerror();
 assert.equal(images[1].src,logo);
 assert.equal(images[1].crossOrigin,undefined);
 assert.ok(!labels[0].removed);
 images[1].onload();
 assert.ok(images[1].classList.has('loaded')&&labels[0].removed);
 draw();
 assert.equal(images[2].src,images[0].src);
 images[2].onerror();
 images[3].onerror();
 assert.equal(images.length,4);
 assert.ok(!labels[1].removed);
});

test('ten daily themes rotate through 600 distinct filters and vary their pairings',()=>{
 const lastSeen=new Map(),filters=new Set(),sets=new Set();
 assert.equal(themePools.length,10);
 assert.ok(themePools.every(pool=>pool.length===60));
 for(let i=0;i<365;i++){
  const date=new Date(Date.parse(day)+i*86400000).toISOString().slice(0,10);
  const today=dailyThemes(date);
  assert.equal(today.length,10);
  assert.deepEqual(dailyThemes(date),today);
  sets.add(today.map(t=>t.id).sort().join(','));
  for(const {id,rule} of today){
   if(lastSeen.has(id)){
    const gap=i-lastSeen.get(id);
    assert.ok(gap>=30&&gap<90,`${id} repeated after ${gap} days`);
   }
   lastSeen.set(id,i);
   const {genres,anyGenres,keyword,anyKeywords,decade,language,minRuntime,maxRuntime}=rule;
   assert.ok(!(genres&&anyGenres)&&!(keyword&&anyKeywords));
   filters.add(JSON.stringify([genres?.toSorted(),anyGenres?.toSorted(),keyword,anyKeywords?.toSorted(),
    decade,language,minRuntime,maxRuntime]));
  }
 }
 assert.equal(sets.size,365);
 assert.equal(lastSeen.size,600);
 assert.equal(filters.size,lastSeen.size);
});

test('story themes use the same alternatives and required matches on TMDB and in the library',()=>{
 const rules=new Map(themePools.flat());
 const movie={title:{releaseDate:'2005-01-01'},genres:[53],keywords:[2676],runtime:96};
 const vacation=rules.get('When the Vacation Goes Wrong');
 const query=discover(vacation,day);
 assert.equal(query.with_genres,'27|53');
 assert.ok(query.with_keywords.split('|').includes('2676'));
 assert.ok(fitsTheme(movie,vacation));
 assert.ok(fitsTheme({...movie,genres:[27],keywords:[6876]},vacation));
 assert.ok(!fitsTheme({...movie,genres:[35]},vacation));
 assert.ok(!fitsTheme({...movie,keywords:[310]},vacation));
 assert.ok(fitsTheme({...movie,keywords:[310]},rules.get('Technology Was a Mistake')));
 assert.ok(fitsTheme({...movie,genres:[18],keywords:[7376]},rules.get('Life Behind the Crown')));
 const mystery=rules.get('Twists from the 2000s');
 assert.equal(discover(mystery,day).with_genres,'9648,53');
 assert.ok(!fitsTheme(movie,mystery));
 assert.ok(fitsTheme({...movie,genres:[53,9648]},mystery));
});

test('local movies must match every part of a theme, including duration and decade boundaries',()=>{
 const movie={title:{releaseDate:'1999-12-31'},genres:[28,53],keywords:[779],language:'ko',runtime:89};
 assert.ok(fitsTheme(movie,{genres:[28,53],language:'ko',keyword:779,decade:1990,maxRuntime:89}));
 for(const rule of [{genres:[28,35]},{language:'ja'},{keyword:1},{decade:2000},{maxRuntime:88},{minRuntime:90}]){
  assert.equal(fitsTheme(movie,rule),false);
 }
 assert.equal(fitsTheme({...movie,runtime:null},{maxRuntime:89}),false);
});

test('logos prefer English artwork and allow only TMDB file paths, with a neutral fallback',()=>{
 const neutral={file_path:'/nice.svg',iso_639_1:null,vote_average:8};
 const bad=[{file_path:'https://example.org/not-local.png',iso_639_1:'en'},{file_path:'/other.png',iso_639_1:'de'}];
 assert.equal(titleLogo(bad),null);
 assert.equal(titleLogo([...bad,neutral]),'https://image.tmdb.org/t/p/original/nice.svg');
 assert.equal(titleLogo([neutral,{file_path:'/title.png',iso_639_1:'en',vote_average:6}]),'https://image.tmdb.org/t/p/w500/title.png');
});

function setup(){
 let time=new Date(2026,11,20,23,59,56).getTime();
 const calls=[],db=new Map();
 const files=[{kind:'movie',groupId:'one'},{kind:'movie',groupId:'one'},{kind:'movie',groupId:'two'},{kind:'series',groupId:'tv'}];
 const movie=id=>({id,title:'Film '+id,release_date:'2018-01-02',overview:'Synopsis',backdrop_path:'/backdrop.jpg'});
 const art={
  metadata:{one:{media:'movie',tmdbId:1},two:{tmdbId:2},tv:{media:'tv',tmdbId:3}},
  status:()=>({configured:true}),items:()=>files,
  async api(route,params){
   calls.push({route,params});
   if(route==='discover/movie')return {results:[...[3,2,4,5,2].map(movie),{...movie(7),adult:true}]};
   const id=Number(route.split('/')[1]);
   return {...movie(id),genres:[{id:18}],keywords:{keywords:[{id:10291}]},runtime:110,
    images:{logos:[{iso_639_1:'en',file_path:'/logo.png'}]}};
  }
 };
 const create=()=>homeCategories(art,(key,def)=>db.get(key)??def,(k,v)=>db.set(k,v),()=>time);
 return {read:create(),create,files,art,calls,db,advance:ms=>time+=ms};
}

test('one background pass combines Discover, full-library matches and logos without adding suggestions to the library',async()=>{
 const {read,create,files,calls,art,db}=setup();
 // A saved selection must survive an expanded schedule without changing today's rows.
 const ids=['crime-runs-in-the-family',...dailyThemes(day).map(t=>t.id).filter(id=>id!=='crime-runs-in-the-family')].slice(0,10);
 db.set('homeCategoryRotation',{day,rotation:0,recent:[{day:Date.parse(day)/86400000,ids}]});
 assert.equal(read().loading,true);
 assert.equal(read().loading,true);
 await setImmediate();
 const {rows,loading,refreshIn,logos}=read();
 assert.deepEqual(logos,{one:'https://image.tmdb.org/t/p/w500/logo.png',two:'https://image.tmdb.org/t/p/w500/logo.png'});
 assert.equal(loading,false);
 assert.equal(refreshIn,4000);
 assert.equal(rows.length,10);
 assert.deepEqual(rows.map(r=>r.id),ids);
 assert.equal(calls.filter(c=>c.route==='discover/movie').length,10);
 assert.equal(calls.filter(c=>c.route.startsWith('movie/')).length,5);
 assert.ok(calls.some(c=>String(c.params.with_keywords).split('|').includes('10291')));
 const row=rows.find(r=>r.id==='crime-runs-in-the-family');
 assert.deepEqual(row.titles.map(t=>[t.tmdbId,t.groupId]),[[2,'two'],[1,'one'],[3,undefined],[4,undefined],[5,undefined]]);
 assert.equal(row.titles[2].overview,'Synopsis');
 assert.equal(row.titles[2].logo,'https://image.tmdb.org/t/p/w500/logo.png');
 assert.equal(row.titles[2].backdrop,'https://image.tmdb.org/t/p/w780/backdrop.jpg');
 assert.equal(files.length,4);
 files.push({kind:'movie',groupId:'new'});
 art.metadata.new={tmdbId:4,media:'movie'};
 const restarted=create();
 assert.deepEqual(restarted().rows.find(r=>r.id===row.id).titles.map(t=>t.groupId),['two','new','one',undefined,undefined]);
 assert.equal(calls.length,15);
});

test('a manual rotation changes all ten rows until local midnight, even after restart',async()=>{
 const {read,create,advance}=setup();
 const ids=rows=>rows.map(r=>r.id);
 read();await setImmediate();
 const original=ids(read().rows);
 assert.deepEqual(original,ids(dailyThemes(day)));
 assert.deepEqual(ids(read({rotate:'false'}).rows),original);
 read({rotate:true});await setImmediate();
 const refreshed=read(),rotated=ids(refreshed.rows);
 assert.equal(refreshed.day,day);
 assert.equal(refreshed.refreshIn,4000);
 assert.equal(rotated.length,10);
 assert.ok(rotated.every(id=>!original.includes(id)));
 const restarted=create();
 assert.deepEqual(ids(restarted().rows),rotated);
 advance(4000);
 restarted();await setImmediate();
 const tomorrow=ids(restarted().rows);
 assert.deepEqual(tomorrow,ids(dailyThemes('2026-12-21')));
 assert.ok(tomorrow.every(id=>!rotated.includes(id)));
});

test('rotating during logo indexing prioritizes the new themes and retires the old pass',async()=>{
 const {read,art,calls}=setup();
 const api=art.api,old=Promise.withResolvers(),fresh=Promise.withResolvers();
 art.api=(route,params)=>{
  if(route.startsWith('movie/'))return old.promise;
  return api(route,params);
 };
 read();
 await setImmediate();
 const before=read();
 assert.equal(before.loading,true);
 assert.equal(before.loadingRows,false);
 art.api=async(route,params)=>{await fresh.promise;return api(route,params);};
 assert.equal(read({rotate:true}).loadingRows,true);
 old.reject(Error('old logo failed'));
 await setImmediate();
 assert.equal(read().loadingRows,true);
 fresh.resolve();
 await setImmediate();
 const after=read();
 assert.equal(after.loading,false);
 assert.equal(after.rows.length,10);
 assert.ok(after.rows.every(row=>before.rows.every(prev=>prev.id!==row.id)));
 assert.equal(calls.filter(c=>c.route==='discover/movie').length,20);
});

test('repeat rotations change every row and keep adjacent days out of the mix',()=>{
 const reserved=new Set(['2026-12-19',day,'2026-12-21'].flatMap(date=>dailyThemes(date).map(t=>t.id)));
 let previous=dailyThemes(day);
 for(let rotation=1;rotation<=40;rotation++){
  const rows=dailyThemes(day,rotation);
  assert.equal(new Set(rows.map(t=>t.id)).size,10);
  assert.ok(rows.every(t=>!reserved.has(t.id)&&!previous.some(p=>p.id===t.id)));
  previous=rows;
 }
});

test('manual picks avoid the prior 29 days and are also protected on following days after restart',async()=>{
 const {create,db,advance}=setup();
 // An existing installation can have a rotation saved without any history.
 db.set('homeCategoryRotation',{day,rotation:1});
 const lastSeen=new Map();
 for(let i=0;i<70;i++){
  const read=create();
  for(const rotate of i===29||i===32?[false,true]:[false]){
   read({rotate});await setImmediate();
   const ids=read().rows.map(row=>row.id);
   assert.equal(ids.length,10);
   if(i===0)assert.deepEqual(ids,dailyThemes(day,1).map(t=>t.id));
   assert.deepEqual(create()().rows.map(row=>row.id),ids);
   for(const id of ids){
    if(lastSeen.has(id))assert.ok(i-lastSeen.get(id)>=30,`${id} repeated on day ${i}`);
    lastSeen.set(id,i);
   }
  }
  advance(86400000);
 }
});

test('daily picks plus one rotation every day use all 600 themes in each rolling month across restarts',async()=>{
 const {create,advance}=setup();
 const poolOf=new Map(themePools.flatMap((pool,i)=>pool.map(([name])=>[name,i])));
 const lastSeen=new Map();
 advance(-12*3600000);
 for(let i=0;i<120;i++){
  for(const rotate of [false,true]){
   const read=create();
   read({rotate});await setImmediate();
   const {rows}=read();
   assert.equal(rows.length,10);
   assert.equal(new Set(rows.map(r=>poolOf.get(r.name))).size,10);
   for(const {id} of rows){
    if(lastSeen.has(id))assert.ok(i-lastSeen.get(id)>=30,`${id} repeated on day ${i}`);
    lastSeen.set(id,i);
   }
  }
  if(i===29)assert.equal(lastSeen.size,600);
  advance(86400000);
 }
});

test('uneven older selections can use the last remaining themes without repeating a row',async()=>{
 const {db,read}=setup();
 const ids=dailyThemes(day).map(t=>t.id);
 // An older rotation could borrow a second row from the same pool.
 ids[0]=dailyThemes(day,1)[1].id;
 db.set('homeCategoryRotation',{day,rotation:0,recent:[{day:Date.parse(day)/86400000,ids}]});
 const seen=new Set(ids);
 for(let i=1;i<60;i++){
  read({rotate:true});await setImmediate();
  const {rows}=read();
  assert.equal(rows.length,10);
  for(const {id} of rows){
   assert.ok(!seen.has(id));
   seen.add(id);
  }
 }
 assert.equal(seen.size,600);
});

test('exhausting all complete sets recycles extra rotations before daily picks',async()=>{
 const {read,advance}=setup();
 const daily=new Set(),firstMonth=new Set();
 for(let i=0;i<30;i++){
  read();await setImmediate();
  for(const {id} of read().rows){
   assert.ok(!daily.has(id));
   daily.add(id);
  }
  if(i<29)advance(86400000);
 }
 for(let i=0;i<34;i++){
  read({rotate:true});await setImmediate();
  const ids=read().rows.map(row=>row.id);
  assert.equal(new Set(ids).size,10);
  for(const id of ids){
   assert.ok(!daily.has(id));
   if(i<30)assert.ok(!firstMonth.has(id));
   else assert.ok(firstMonth.has(id));
   firstMonth.add(id);
  }
 }
 assert.equal(firstMonth.size,300);
});

test('midnight switches themes, cached movie tags are reused, and a TMDB outage backs off',async()=>{
 const {read,calls,advance,art}=setup();
 read();await setImmediate();
 const original=read();
 advance(4000);
 assert.equal(read().loading,true);
 await setImmediate();
 const next=read();
 assert.equal(next.day,'2026-12-21');
 assert.ok(next.rows.every(r=>original.rows.every(t=>r.id!==t.id)));
 assert.equal(calls.length,25);
 advance(8*86400000);
 let failures=0;
 art.api=async()=>{failures++;throw Error('offline');};
 read();await setImmediate();
 assert.equal(read().loading,false);
 assert.equal(failures,10);
});

test('a failed refresh keeps saved rows visible and retries once the connection returns',async()=>{
 const {read,create,art,advance,calls,db}=setup();
 advance(-3600000);
 read();await setImmediate();
 const original=read().rows;
 const api=art.api;
 art.api=async()=>{throw Error('offline');};
 for(const [key,value] of db)db.set(key,{...value,saved:0});
 const restarted=create();
 assert.deepEqual(restarted().rows,original);
 await setImmediate();
 assert.equal(restarted().loading,false);
 assert.deepEqual(restarted().rows,original);
 art.api=api;
 advance(300000);
 assert.equal(restarted().loading,true);
 await setImmediate();
 assert.ok(calls.length>15);
});

test('no TMDB connection or sparse results leave Home usable',async()=>{
 const {art,calls,read}=setup();
 art.status=()=>({configured:false});
 assert.deepEqual(read().rows,[]);
 assert.equal(calls.length,0);
 art.status=()=>({configured:true});
 art.api=async()=>({results:[{id:2,title:'One'}]});
 read();await setImmediate();
 assert.deepEqual(read().rows,[]);
});

test('each viewer sees unwatched owned titles, then watched, then normal missing cards',()=>{
 const local=new Map([['a',{id:'a'}],['b',{id:'b'}]]);
 const titles=[{groupId:'a'},{tmdbId:5,title:'Missing',overview:'Plot',releaseDate:'2020-12-12'},{groupId:'b'},{groupId:'removed'}];
 const cards=categoryTitles(titles,local,g=>g.id==='a');
 assert.deepEqual(cards.map(c=>c.title.id),['b','a','tmdb-missing:5']);
 assert.equal(cards[2].title.art.overview,'Plot');
 assert.equal(cards[2].title.year,'2020');
 assert.equal(cards[2].title.missing,true);
 assert.equal(categoryTitles(titles,local,()=>false)[0].title.id,'a');
});
