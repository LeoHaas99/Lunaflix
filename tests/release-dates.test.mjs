import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Artwork} from '../app/tmdb.mjs';
import {assignMovieDates,backfillMovieDates} from '../app/library.mjs';
import {validReleaseDate,dateLabel,yearLabel,movieSeconds,sortCatalogue,sortDirectors,sortCollections} from '../app/public/release-dates.js';
import {directorNameParts} from '../app/public/director-names.js';

test('A–Z and Z–A follow the family name on the card, with full credits breaking ties',()=>{
 const expected=['Wes Anderson','Bong Joon Ho','Guillermo del Toro','Ang Lee','Christopher Nolan','Jonathan Nolan','Park Chan-wook','Wong Kar-wai'];
 const entries=expected.toReversed().map(name=>[name,[]]);
 const families={'Bong Joon Ho':'Bong','Park Chan-wook':'Park','Wong Kar-wai':'Wong'};
 const sort=order=>sortDirectors(entries,new Map(),order,undefined,families).map(([name])=>name);
 assert.deepEqual(sort('name'),expected);
 assert.deepEqual(sort('nameDesc'),expected.toReversed());
 assert.deepEqual(sort('mostMovies'),expected);
 for(const [name,family,known] of [
  ['Bong Joon-ho','Bong','Bong'],['Park Chan Wook','Park','Park'],['Lee Isaac Chung','Chung'],['Lee Chang-dong','Lee','Lee'],
  ['Hayao Miyazaki','Miyazaki'],['Miyazaki Hayao','Miyazaki','Miyazaki'],['Cher','Cher'],['Gus Van Sant','Van Sant'],
  ['Brian De Palma','De Palma'],['Ford Beebe Jr.','Beebe'],['Paul Thomas Anderson','Anderson'],
  ['Kleber Mendonça Filho','Mendonça'],['Kaouther Ben Hania','Ben Hania'],['Alex Lee (TMDB 20)','Lee'],
  ['Hana Moon (TMDB 21)','Hana','Hana'],['Paul Anderson','Anderson','Ander']
 ]){
  const parts=directorNameParts(name,known?{[name]:known}:undefined);
  assert.equal(parts.family,family);
  assert.equal([parts.prefix,parts.family,parts.suffix].filter(Boolean).join(' '),name);
 }
});

test('a shuffle survives filtering, object replacement and newly discovered titles',()=>{
 const titles=['a','b','c','d'].map(id=>({id,title:id}));
 const ranks=new Map([['a',.7],['b',.9],['c',.2]]);
 const sort=list=>sortCatalogue(list,{},'random',ranks).map(g=>g.id);
 assert.deepEqual(sort(titles.slice(0,3)),['c','a','b']);
 assert.deepEqual(sort([{id:'b'},{id:'c'}]),['c','b']);
 const all=sort(titles);
 assert.deepEqual(all.filter(id=>id!=='d'),['c','a','b']);
 assert.deepEqual(sort(titles.slice().reverse()),all);
 assert.deepEqual(titles.map(g=>g.id),['a','b','c','d']);
});

test('director counts use the whole library, break ties by name and leave movie order alone',()=>{
 const entries=[['B',[1]],['C',[2,3]],['A',[4]]];
 const totals=new Map([['A',5],['B',5],['C',2]]);
 const ranks=new Map([['A',.5],['B',.7],['C',.1]]);
 const names=order=>sortDirectors(entries,totals,order,ranks).map(([name])=>name);
 assert.deepEqual(names('name'),['A','B','C']);
 assert.deepEqual(names('nameDesc'),['C','B','A']);
 assert.deepEqual(names('mostMovies'),['A','B','C']);
 assert.deepEqual(names('fewestMovies'),['C','A','B']);
 assert.deepEqual(names('random'),['C','A','B']);
 assert.deepEqual(entries,[['B',[1]],['C',[2,3]],['A',[4]]]);
});

test('collection order counts library titles, breaks ties by name and shuffles by stable ID',()=>{
 const film={kind:'movie'},show={kind:'series',files:[1,2,3]};
 const entries=[
  {c:{id:'1',name:'Beta'},titles:[show]},
  {c:{id:'2',name:'Delta',tmdbMovies:[film]},titles:[]},
  {c:{id:'3',name:'Alpha'},titles:[film]},
  {c:{id:'4',name:'Gamma'},titles:[film,show]}
 ];
 const ranks=new Map([['1',.1],['2',.7],['3',.9],['4',.5]]);
 const ids=(sort,list=entries)=>sortCollections(list,sort,ranks).map(e=>e.c.id);
 assert.deepEqual(ids('name'),['3','1','2','4']);
 assert.deepEqual(ids('nameDesc'),['4','2','1','3']);
 assert.deepEqual(ids('mostTitles'),['4','3','1','2']);
 assert.deepEqual(ids('fewestTitles'),['2','3','1','4']);
 assert.deepEqual(ids('random'),['1','4','2','3']);
 assert.deepEqual(ids('random',[entries[2],{c:{id:'1',name:'Zeta'},titles:[]}]),['1','3']);
 assert.deepEqual(entries.map(e=>e.c.id),['1','2','3','4']);
});

test('movie additions survive rescans and new editions, with ties by title and missing dates last',async()=>{
 const movie=(groupId,addedAt)=>({kind:'movie',groupId,addedAt});
 const cached=[movie('A',30),movie('A',10),movie('B',20)];
 assignMovieDates(cached);
 assert.deepEqual(cached.map(f=>f.addedAt),[10,10,20]);
 const scanned=[movie('A',80),movie('B',90),movie('D',1),movie('C',2)];
 assignMovieDates(scanned,cached,100);
 assert.deepEqual(scanned.map(f=>f.addedAt),[10,20,100,100]);
 const groups=scanned.map(f=>({title:f.groupId,files:[f]}));
 groups.push({title:'Absent'});
 const titles=sort=>sortCatalogue(groups,{},sort).map(g=>g.title);
 assert.deepEqual(titles('lastAdded'),['C','D','B','A','Absent']);
 assert.deepEqual(titles('firstAdded'),['A','B','C','D','Absent']);
 const legacy=[{...movie('A'),path:import.meta.filename}];
 assert.equal(await backfillMovieDates(legacy),true);
 assert.ok(legacy[0].addedAt>0);
 assert.equal(await backfillMovieDates(legacy),false);
});

test('movie runtime sorts choose the matching edition, break ties by title and keep unknowns last',()=>{
 const film=(title,...times)=>({id:title,title,files:times.map(duration=>({duration}))});
 const cuts=film('Cuts',7000,4000),groups=[film('Unknown',null,0),film('B',5000),cuts,film('A',5000),{id:'x',title:'Missing'}];
 assert.equal(movieSeconds(cuts,'shortest'),4000);
 assert.equal(movieSeconds(cuts,'longest'),7000);
 const ids=sort=>sortCatalogue(groups,{},sort).map(g=>g.title);
 for(const order of ['shortest','longest'])assert.deepEqual(ids(order),['Cuts','A','B','Missing','Unknown']);
 groups.push(film('Short',1200));
 assert.deepEqual(ids('shortest'),['Short','Cuts','A','B','Missing','Unknown']);
 assert.deepEqual(ids('longest'),['Cuts','A','B','Short','Missing','Unknown']);
});

test('release dates reject partial and impossible days and display without a time zone shift',()=>{
 for(const value of [undefined,null,1999,'2024','2024-02','0000-01-01','2023-02-29','2024-04-31','2024-9-1','2024-01-01T21:00:00Z']){
  assert.equal(validReleaseDate(value),null);
 }
 assert.equal(validReleaseDate('2024-02-29'),'2024-02-29');
 assert.equal(dateLabel({year:'1998'},{releaseDate:'2024-02-29'}),'29 Feb 2024');
 assert.equal(dateLabel({year:'1998'},{releaseDate:'1998-02-31'}),'1998');
 assert.equal(dateLabel({}), '');
});

test('browse labels show the matched year and use the library year when a full date is unavailable',()=>{
 const group={year:'1998'},art={releaseDate:'2024-02-29'};
 assert.equal(yearLabel(group,art),'2024');
 assert.equal(dateLabel(group,art),'29 Feb 2024');
 assert.equal(yearLabel({},art),'2024');
 assert.equal(yearLabel(group,{releaseDate:'2024-02-30'}),'1998');
 assert.equal(yearLabel({year:2022}), '2022');
 assert.equal(yearLabel({}), '');
});

test('both chronological orders use the release day, with deterministic ties and honest year-only fallbacks',()=>{
 const group=(id,title,year)=>({id,title,year});
 const groups=[group('a','Alpha','2022'),group('z','Zulu','2021'),group('b','Bravo',''),group('t','Tango','2022'),group('u','A year only','2022'),group('x','Another year only','2010'),group('n','An undated title','')];
 const art={a:{releaseDate:'2022-10-07'},z:{releaseDate:'2022-03-15'},b:{releaseDate:'2022-10-07'},t:{releaseDate:'2022-10-01'},u:{releaseDate:'2022-13-01'}};
 const ids=sort=>sortCatalogue(groups,art,sort).map(g=>g.id);
 assert.deepEqual(ids('oldest'),['x','z','t','a','b','u','n']);
 assert.deepEqual(ids('newest'),['a','b','t','z','u','x','n']);
 assert.deepEqual(ids('title'),groups.slice().sort((a,b)=>a.title.localeCompare(b.title)).map(g=>g.id));
 assert.deepEqual(sortCatalogue([group('z','Same',''),group('a','Same','')],{},'newest').map(g=>g.id),['a','z']);
});

const item=(groupId,kind='movie')=>({groupId,kind,title:groupId,year:'2021'});
const matched=(id,other={})=>({status:'matched',tmdbId:id,media:'movie',poster:'/kept.jpg',overview:'Kept',...other});
async function fixture(t,items,metadata,reply){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-release-'));
 t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
 const store={artwork:structuredClone(metadata)},calls=[];
 const art=new Artwork(tmp,(k,d)=>store[k]??d,(k,v)=>store[k]=v,()=>items,async url=>{
  const route=new URL(url).pathname;calls.push(route);return reply(route);
 });
 art.secret='synthetic';
 const sync=async(retry=false)=>{art.start(retry);await art.ready;};
 return {art,store,calls,sync};
}
test('existing movies and shows get dates from their saved IDs without searching or replacing artwork',async t=>{
 const prev={film:matched(12,{manual:true,backdrop:'/custom.jpg'}),show:matched(15,{media:'tv'}),missing:matched(16)};
 const {art,calls,sync}=await fixture(t,[item('film'),item('show','series'),item('missing'),item('film')],prev,route=>{
  const id=Number(route.split('/').at(-1));
  return Response.json({id,release_date:id===12?'2021-12-03':'',first_air_date:'2020-01-27',poster_path:'/remote.jpg',
   original_language:id===12?'ko':id===15?'en':null});
 });
 await sync();assert.deepEqual(calls,['/3/movie/12','/3/tv/15','/3/movie/16']);
 assert.deepEqual(art.metadata.film,{...prev.film,releaseDate:'2021-12-03',originalLanguage:'ko'});
 assert.deepEqual(art.metadata.show,{...prev.show,releaseDate:'2020-01-27',originalLanguage:'en'});
 assert.deepEqual(art.metadata.missing,{...prev.missing,releaseDate:null,originalLanguage:null});
 await sync();assert.equal(calls.length,3);await sync(true);assert.deepEqual(calls.slice(3),['/3/movie/16']);
});
test('a failed date lookup retains the original match and retries on the next sync',async t=>{
 let online=false;
 const prior=matched(4,{manual:true});
 const {art,calls,sync}=await fixture(t,[item('f')],{f:prior},()=>online?Response.json({id:4,release_date:'1999-05-21'}):new Response('',{status:503}));
 await sync();assert.ok(art.job.error);assert.deepEqual(art.metadata.f,prior);
 online=true;await sync();assert.equal(art.job.error,'');assert.deepEqual(art.metadata.f,{...prior,releaseDate:'1999-05-21',originalLanguage:null});assert.equal(calls.length,2);
});
test('a newer manual match wins against an in-flight lookup for the former match',async t=>{
 let release,started;const inFlight=new Promise(r=>started=r),resume=new Promise(r=>release=r);
 const {art,sync}=await fixture(t,[item('f')],{f:matched(11)},async route=>{
  if(route==='/3/movie/11'){started();await resume;return Response.json({id:11,release_date:'2001-01-01'});}
  return Response.json({id:24,title:'Correct film',release_date:'2021-05-09'});
 });
 const task=sync();await inFlight;await art.select('f',24);release();await task;
 assert.equal(art.metadata.f.manual,true);assert.equal(art.metadata.f.tmdbId,24);assert.equal(art.metadata.f.releaseDate,'2021-05-09');
});
