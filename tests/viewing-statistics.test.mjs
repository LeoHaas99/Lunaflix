import test from 'node:test';
import assert from 'node:assert/strict';
import {statistics} from '../app/viewing.mjs';
import {insights} from '../app/library-insights.mjs';
import {montage,viewingPeriod} from '../app/public/statistics.js';
import {filterLog,logEntries} from '../app/public/diary.js';
import {filmInfo} from '../app/film-info.mjs';
import {providers} from '../app/providers.mjs';

const first={id:'a',kind:'movie',year:1960,files:[{id:'v1'}],directors:['Director A']};
const remake={...first,id:'b',year:2005,files:[{id:'v2'}],directors:['Director B']};
const record=seconds=>({kind:'movie',title:'The same name',seconds});
const viewer={id:'main',states:{},viewingDays:{
 '2024-02-29':{a:record(100),b:record(250)},
 '2024-02-28':{a:record(200)},
 '2024-03-01':{b:record(300),show:{title:'A show',seconds:40,kind:'series'}}
}};

test('rankings keep remakes, their art and each day of viewing tied to the correct ID',()=>{
 const info=()=>({cast:[{name:'One person',image:'photo'},{name:'One person'}],genres:['Drama']});
 const diary=[{id:'a',groupId:'a',date:'2024-02-28',title:'First',duration:3400},
  {id:'a',groupId:'a',date:'2024-02-29',title:'First',duration:900,overlapped:false}];
 const report=statistics(viewer,[first,remake],{},info,2024,2,diary);
 assert.deepEqual(report.titles.map(t=>[t.id,t.seconds]),[['a',1200],['b',250]]);
 assert.deepEqual(report.titles[0].days,{'2024-02-29':1000,'2024-02-28':200});
 assert.deepEqual(report.credits.directors['Director B'].ids,['b']);
 assert.deepEqual(report.rankings.actors,[['One person',1450]]);
 assert.deepEqual(report.credits.actors['One person'],{image:'photo',ids:['a','b']});
 assert.deepEqual(report.credits.decades['1960s'].ids,['a']);
 assert.deepEqual(report.types,{movie:1450,series:0});
 assert.equal(report.diary.overlaps,1);
 assert.equal(report.diary.entries[0].seconds,200);
 assert.equal(report.diary.entries[1].seconds,undefined);
 assert.deepEqual(report.diary.playback.map(row=>[row.id,row.seconds]),[['a',100],['b',250]]);
 assert.equal(report.diary.estimated,900);
 assert.deepEqual(montage(report.titles,{b:{backdrop:'B'},a:{backdrop:'A'}}),['A','B']);
});

test('streaks span leap days, month boundaries and clock changes, and respect the period',()=>{
 const report=statistics(viewer,[first,remake],{},()=>null,2024,0);
 const {months,longest}=viewingPeriod(report.calendar);
 assert.equal(longest,3);
 assert.deepEqual(months[1],{number:2,seconds:550,days:2});
 assert.deepEqual(months[2],{number:3,seconds:340,days:1});
 assert.equal(report.titles.find(t=>t.id==='show').kind,'series');
 assert.ok(report.diary.playback.some(e=>e.date==='2024-03-01'&&e.id==='show'&&e.seconds===40));
 const april=statistics(viewer,[],{},()=>null,2024,4);
 assert.deepEqual(april.titles,[]);
 assert.equal(viewingPeriod(april.calendar).longest,0);
 assert.equal(viewingPeriod({'2024-03-31':0,'2024-04-01':4200,'2024-04-03':2}).longest,2);
});

test('genre charts reuse matching Home metadata without a provider lookup or a second genre credit',async()=>{
 const metadata={a:{tmdbId:1},b:{tmdbId:2}};
 const cache={'home.1':{title:{tmdbId:1},genres:[18,18,28,9999]},'home.2':{title:{tmdbId:2},genres:[18]}};
 const read=insights({art:{metadata},get:k=>cache[k],groups:()=>[first,remake],
  info:{cached:meta=>meta?.tmdbId===2?{genres:['Comedy']}:null}});
 const report=await read('statistics',{year:2024,month:2},viewer);
 assert.deepEqual(report.rankings.genres,[['Drama',300],['Action',300],['Comedy',250]]);
 assert.deepEqual(report.credits.genres.Drama.ids,['a']);
 cache['home.1'].title.tmdbId=3;
 assert.deepEqual((await read('statistics',{year:2024,month:2},viewer)).rankings.genres,[['Comedy',250]]);
});

test('the montage prefers three different stills beyond the ranked row and tolerates missing images',()=>{
 const titles=Array.from({length:9},(_,id)=>({id}));
 const art={0:{backdrop:'A'},1:{backdrop:'B'},5:{backdrop:'C'},7:{backdrop:'C'},8:{backdrop:'D'}};
 assert.deepEqual(montage(titles,art),['C','D','A']);
 assert.deepEqual(montage(titles,{}),[]);
});

test('people rank by distinct titles before runtime, with full lists and separate identities',()=>{
 const films=Array.from({length:10},(_,i)=>({...first,id:'m'+i,directors:['Director '+i,'All films']}));
 const diary=films.map((g,i)=>({id:g.id,title:g.id,date:'2025-04-01',duration:i===9?20000:100}));
 diary.push({...diary[9],date:'2026-02-01'});
 const facts=g=>{
  const n=Number(g.id.slice(1));
  const cast=[{name:'Only once',id:100+n},{name:'Only once',id:100+n}];
  if(n<5)cast.push({id:1,name:n===1?'Alternate spelling':'First'});
  if(n>=8)cast.push({id:2,name:'Second'});
  if(n<2)cast.push(...Array.from({length:6},(_,i)=>({id:3+i,name:'Namesake'})));
  return {cast};
 };
 const s=statistics({states:{}},films,{},facts,0,0,diary);
 assert.deepEqual(s.periods,['2026-02','2025-04']);
 assert.equal(s.diary.entries.length,11);
 assert.deepEqual(s.rankings.directors[0],['All films',40900]);
 assert.equal(s.credits.directors['All films'].ids.length,10);
 assert.equal(s.rankings.directors.length,11);
 assert.deepEqual(s.rankings.actors.slice(0,2),[['First',500],['Second',40100]]);
 assert.equal(s.rankings.actors.length,8);
 assert.deepEqual(s.credits.actors.First.ids,['m0','m1','m2','m3','m4']);
 assert.ok(s.rankings.actors.slice(2).every(([name])=>s.credits.actors[name].ids.length===2));
 assert.deepEqual(statistics({states:{}},films,{},facts,2026,2,diary).rankings.actors,[]);
});

test('two editions and repeated roles do not turn one movie into multiple acting credits',()=>{
 const metadata={a:{tmdbId:1},b:{tmdbId:1}};
 const report=statistics(viewer,[first,remake],metadata,()=>({cast:[{name:'One'},{name:'One'}]}),2024,2);
 assert.equal(report.count,1);
 assert.deepEqual(report.rankings.actors,[]);
 assert.equal(report.types.movie,550);
 assert.deepEqual(report.diary.playback.map(e=>e.seconds),[350,200]);
});

test('a credit refresh uses the current profile, covers diary-only titles and reuses the title cache',async()=>{
 const store=new Map(),get=(key,fallback)=>store.get(key)??fallback,put=(key,value)=>store.set(key,value);
 const provider=providers(get,put),calls=[];
 const art={metadata:{a:{media:'movie',tmdbId:1}},status:()=>({configured:true}),api:async route=>{
  calls.push(route);
  return {id:+route.split('/')[1],credits:{cast:[{id:10,name:'Recurring',character:'Lead'},{id:10,name:'Recurring',character:'Twin'}],
   crew:[{id:11,job:'Director',name:'A director'}]}};
 }};
 const info=filmInfo({art,provider,get,put});
 put('letterboxdDiary.main',{entries:[{title:'Gone',date:'2023-03-01',year:'1992',tmdbId:2}]});
 const p={id:'main',states:{},viewingDays:{'2024-05-01':{a:record(90)}}};
 const read=insights({art,get,provider,info,groups:()=>[first]});
 const before=await read('statistics',{year:0},p);
 assert.deepEqual(before.missing,['a','tmdb:2']);
 assert.equal(calls.length,0);
 const batch=ids=>read('statistics-credits',{ids},p);
 await assert.rejects(read('statistics-credits',{ids:['tmdb:2']},{id:'other',states:{}}));
 await assert.rejects(batch(['a','tmdb:999']));
 await assert.rejects(batch(Array(5).fill('a')));
 assert.deepEqual(await batch(before.missing),{loaded:2,paused:false});
 await batch(before.missing);
 assert.deepEqual(calls,['movie/1','movie/2']);
 const after=await read('statistics',{year:0},p);
 assert.deepEqual(after.missing,[]);
 assert.deepEqual(after.coverage,{directors:2,actors:2});
 assert.equal(after.diary.unknown,1);
 assert.deepEqual(after.rankings.actors,[['Recurring',90]]);
 assert.equal(after.credits.actors.Recurring.roles.a,'Lead / Twin');
 assert.deepEqual(after.credits.directors['A director'].ids,['a','tmdb:2']);
 assert.deepEqual((await read('statistics',{year:2024},p)).rankings.actors,[]);
});

test('the log searches across all entries, preserves repeat viewings and sorts measured and estimated runtimes',()=>{
 const entries=Array.from({length:160},(_,i)=>({title:'Café',date:'2025-01-01',duration:600+i,liked:i%5===0}));
 const play={date:'2026-01-01',title:'Second',seconds:650,year:1990};
 const all=logEntries({entries:[...entries,{...entries[0],rewatch:true,duration:0}],playback:[play]});
 assert.equal(all.length,162);
 assert.equal(all[0],play);
 assert.equal(filterLog(all,' cafe ','all','newest').length,161);
 assert.equal(filterLog(all,'','missing','time').length,1);
 assert.equal(filterLog(all,'1990','all','oldest')[0],play);
 assert.equal(filterLog(all,'','rewatch','time').length,1);
 assert.equal(filterLog(all,'','liked','time')[0].duration,755);
 assert.equal(filterLog(all,'','all','time')[0].duration,759);
 assert.equal(filterLog(all,'','all','oldest').at(-1),play);
 assert.equal(all[0],play);
});
