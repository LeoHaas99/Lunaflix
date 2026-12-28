import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorReview,importDirectorRecord} from '../app/director-review.mjs';
import {includeLinkedDirectors} from '../app/public/director-links.js';
import {suggest} from '../app/importer.mjs';
import {filmFolderChoices,importNames} from '../app/public/film-destination.js';

const film={id:42,title:'Daylight',original_title:'Lumière',release_date:'2020-03-17'};
const source='Daylight.2020.1080p.mkv';
test('a review reserves new movie versions across containers, ignoring case and keeping remakes separate',()=>{
 const reserve=importNames('movie',[]);
 assert.equal(reserve('(2020) Daylight.mkv','add'),'(2020) Daylight.mkv');
 assert.equal(reserve('(2020) DAYLIGHT.mp4','add'),'(2020) DAYLIGHT [Version 2].mp4');
 assert.equal(reserve('(1995) Daylight.mkv','add'),'(1995) Daylight.mkv');
 assert.equal(reserve('(2020) Daylight.mkv','add'),'(2020) Daylight [Version 3].mkv');
 const series=importNames('series',[]);
 const episode='(2020) Daylight S01E01.mkv';
 assert.equal(series(episode,'add'),episode);
 assert.equal(series(episode,'add'),episode);
});

test('existing and pending version numbers are reserved without redirecting an explicit replacement',()=>{
 const name='(2020) Daylight.mkv';
 const reserve=importNames('movie',[
  {kind:'movie',path:'Films/'+name},
  {kind:'movie',path:'D:\\Films\\(2020) Daylight [Version 2].mp4'}
 ]);
 assert.equal(reserve(name,'replace'),name);
 assert.equal(reserve(name,'second'),'(2020) Daylight [Version 3].mkv');
 assert.equal(reserve(name,'second'),'(2020) Daylight [Version 4].mkv');
 assert.equal(reserve(name,'replace'),name);
});

test('a linked edition reserves its number under the selected movie even with different punctuation on disk',()=>{
 const reserve=importNames('movie',[
  {kind:'movie',path:'A/(2020) Day Light Extended.mkv',title:'Day Light',year:'2020'},
  {kind:'movie',path:'B/(2020) Day, Light [Version 2].mp4',title:'Day Light',year:'2020'}
 ]);
 assert.equal(reserve('(2020) Day Light.mkv','second'),'(2020) Day Light [Version 3].mkv');
 assert.equal(reserve('(2020) Day Light.mp4','second'),'(2020) Day Light [Version 4].mp4');
 assert.equal(reserve('(1990) Day Light.mkv','second'),'(1990) Day Light [Version 2].mkv');
});

const person=(id,name,job='Director')=>({id,name,job});
function lookup({results=[film],crew=[],configured=true,fail=''}={}){
 const data=new Map(),calls=[];
 const art={status:()=>({configured}),api:async route=>{
  calls.push(route);if(route===fail)throw Error('Offline');
  if(route==='search/movie')return {results};
  assert.equal(route,'movie/42/credits');return {crew};
 }};
 const review=new DirectorReview((k,d)=>data.get(k)??d,(k,v)=>data.set(k,v),art);
 return {calls,read:(name=source)=>suggest(name,'movie',art,async id=>(await review.creditOptions(id)).directors)};
}

test('film import uses the matched movie’s cached directing credits and supports its original title',async()=>{
 const {read,calls}=lookup({crew:[person(10,'Ana López'),person(11,'Some Writer','Writer'),person(10,'Ana López')]});
 const first=await read(),again=await read('Lumiere.2020.mkv');
 assert.equal(first.name,'(2020) Daylight.mkv');
 assert.deepEqual(first.directors,[{key:'person:10',name:'Ana López',folder:'Ana López'}]);
 assert.deepEqual(again.directors,first.directors);
 assert.equal(calls.filter(url=>url.endsWith('/credits')).length,1);
 assert.equal(filmFolderChoices(first.directors,['Archive/Ana López','Ana Lopez']).suggested,'Ana Lopez');
 assert.equal(filmFolderChoices(first.directors,[]).suggested,'Ana López');
});

test('co-directors prefer existing folders in credit order, then the first director',async()=>{
 const {directors}=await lookup({crew:[person(1,'Ana López'),person(2,'Robin Miles')]}).read();
 const choices=filmFolderChoices(directors,['Robin Miles','Other']);
 assert.deepEqual(choices.credited.map(d=>[d.folder,d.existing]),[['Ana López',false],['Robin Miles',true]]);
 assert.equal(choices.suggested,'Robin Miles');
 assert.equal(filmFolderChoices(directors,['Robin Miles','Ana Lopez']).suggested,'Ana Lopez');
 assert.equal(filmFolderChoices(directors,['Archive/Robin Miles']).suggested,'Ana López');
 assert.equal(filmFolderChoices([],['Other']).suggested,'');
 assert.equal(filmFolderChoices([directors[0]],['Aña Lopez','Ana Lópež']).suggested,'');
 assert.equal(filmFolderChoices([directors[0]],['Aña Lopez','Ana López']).suggested,'Ana López');
 const bad=await lookup({crew:[person(80,'CON')]}).read();
 assert.equal(bad.directors[0].folder,null);assert.equal(filmFolderChoices(bad.directors,[]).suggested,'');
});

test('unmatched titles, uncertain years, ambiguous remakes, offline TMDB and incomplete credits keep imports usable',async()=>{
 const remake={...film,id:43,release_date:'1995-01-01'};
 for(const [label,options,name] of [
  ['no match',{results:[]},source],['wrong year',{results:[film]},'Daylight.2021.mkv'],
  ['two possible releases',{results:[film,remake]},'Daylight.mkv'],
  ['no connection',{configured:false},source],['failed search',{fail:'search/movie'},source],
  ['failed credits',{fail:'movie/42/credits'},source],['no director',{crew:[person(1,'Writer','Writer')]},source]
 ]){
  const {calls,read}=lookup(options);const result=await read(name);
  assert.ok(result.name.endsWith('.mkv'),label);assert.deepEqual(result.directors,[],label);assert.ok(result.directorNote,label);
  if(!['failed credits','no director'].includes(label))assert.ok(!calls.some(url=>url.endsWith('/credits')),label);
  if(label==='failed credits')assert.equal(result.name,'(2020) Daylight.mkv');
 }
});

test('approved import links work before cover sync, survive reopening, merge with other versions, and respect a later rematch',async()=>{
 const data=new Map(),art={metadata:{},api(){throw Error('Unexpected network request');}};
 const open=()=>new DirectorReview((k,d)=>data.get(k)??d,(k,v)=>data.set(k,structuredClone(v)),art);
 data.set('directorPeople',{42:[{id:1,name:'Ana López'},{id:2,name:'Robin Miles'},{id:3,name:'Taylor Green'}]});
 let review=open();
 const match={tmdbId:42,...await review.creditOptions(42)};
 const choice={tmdbId:42,selected:['person:1']};
 const files=[{kind:'movie',groupId:'film',relative:'Robin Miles/Example.mkv'}];
 assert.throws(()=>importDirectorRecord(choice,null),/review/i);
 assert.throws(()=>importDirectorRecord({...choice,tmdbId:43},match),/again/i);
 assert.throws(()=>importDirectorRecord({...choice,selected:['invented-shelf']},match),/credited/);
 const record=importDirectorRecord(choice,match);
 assert.deepEqual(review.links(),{},'reviewing a destination does not save a listing');
 review.saveImport('film',record);
 review=open();assert.deepEqual(review.links(),{film:['Ana López']});
 assert.deepEqual((await review.choices('film',files)).selected,['person:1']);
 const titles=[{id:'film',kind:'movie',collections:['Robin Miles'],files},{id:'other',kind:'movie',collections:['Ana Lopez']}];
 assert.deepEqual(includeLinkedDirectors(titles,review.links())[0].collections,['Robin Miles','Ana Lopez']);
 assert.equal(titles[0].files.length,1);
 review.saveImport('film',importDirectorRecord({...choice,selected:['person:3']},match));
 assert.deepEqual(review.links().film,['Ana López','Taylor Green']);
 review.save('film',await review.prepare('film',{tmdbId:42,selected:[]},files));assert.deepEqual(open().links(),{});
 assert.equal((await open().choices('film',files)).reviewed,true);
 review.saveImport('film',record);art.metadata.film={media:'movie',tmdbId:99};
 assert.deepEqual(review.links(),{});assert.throws(()=>review.saveImport('film',record),/different TMDB film/);
});
