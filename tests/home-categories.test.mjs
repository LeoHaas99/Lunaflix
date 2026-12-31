import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {dailyThemes,homeCategories,fitsTheme} from '../app/home-categories.mjs';
import {titleLogo} from '../app/title-logos.mjs';
import {addMovieLogo,categoryTitles,connectCardLogos} from '../app/public/home-categories.js';

const day='2026-12-20';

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

test('ten stable daily themes rotate through 345 distinct filters with at least 30 days between repeats',()=>{
 const lastSeen=new Map(),filters=new Set();
 for(let i=0;i<365;i++){
  const date=new Date(Date.parse(day)+i*86400000).toISOString().slice(0,10);
  const today=dailyThemes(date);
  assert.equal(today.length,10);
  assert.deepEqual(dailyThemes(date),today);
  for(const {id,rule} of today){
   if(lastSeen.has(id)){
    const gap=i-lastSeen.get(id);
    assert.ok(gap>=30&&gap<=39,`${id} repeated after ${gap} days`);
   }
   lastSeen.set(id,i);
   const {genres,keyword,decade,language,minRuntime,maxRuntime}=rule;
   filters.add(JSON.stringify([genres?.toSorted(),keyword,decade,language,minRuntime,maxRuntime]));
  }
 }
 assert.equal(lastSeen.size,345);
 assert.equal(filters.size,lastSeen.size);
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
 const {read,create,files,calls,art}=setup();
 assert.equal(read().loading,true);
 assert.equal(read().loading,true);
 await setImmediate();
 const {rows,loading,refreshIn,logos}=read();
 assert.deepEqual(logos,{one:'https://image.tmdb.org/t/p/w500/logo.png',two:'https://image.tmdb.org/t/p/w500/logo.png'});
 assert.equal(loading,false);
 assert.equal(refreshIn,4000);
 assert.equal(rows.length,10);
 assert.equal(calls.filter(c=>c.route==='discover/movie').length,10);
 assert.equal(calls.filter(c=>c.route.startsWith('movie/')).length,5);
 assert.ok(calls.some(c=>c.params.with_keywords===10291));
 const row=rows.find(r=>r.id==='organized-crime');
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
