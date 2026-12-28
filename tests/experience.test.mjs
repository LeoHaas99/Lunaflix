import test from 'node:test';
import assert from 'node:assert/strict';
import {Profiles} from '../app/profiles.mjs';
import {experience,preferences,statistics,viewingLog} from '../app/viewing.mjs';
import {movieVersions} from '../app/public/movie-versions.js';
import {available,bucket} from '../app/public/discovery.js';
import {completedFilmographies,episodeCatalogue,health,insights} from '../app/library-insights.mjs';
import {filmInfo} from '../app/film-info.mjs';
import {providers} from '../app/providers.mjs';

function storage(){
 const map=new Map();
 const get=(k,v)=>map.has(k)?structuredClone(map.get(k)):v,put=(k,v)=>map.set(k,structuredClone(v));
 return {get,put,profiles:new Profiles(get,put)};
}
const movie={kind:'movie',title:'A story',id:'a',groupId:'movie1',size:900000000,mtimeMs:1,relative:'One.mp4'};
const group={kind:'movie',title:movie.title,id:movie.groupId,files:[movie],directors:['Smith'],year:2001};
const tv={kind:'series',title:'Season',groupId:'s',season:1,size:200,mtimeMs:2};

test('resume rewind, shelf visibility and editions belong to one viewer and preserve position',()=>{
 const {profiles}=storage(),p=profiles.get('main'),etc=profiles.get(profiles.add('Second').id);
 assert.equal(experience(p).autoplay,false);
 p.positions.a={rank:-1,position:240,duration:3600,updated:Date.now()-4*86400000};
 assert.equal(profiles.startTime(p,'a',{}),228);
 const set=(option,enabled)=>preferences(profiles,p,{id:'a',option,enabled},[movie]);
 assert.equal(set('dismiss',true).hidden.movie1,-1);
 set('smartResume',false);
 assert.equal(profiles.startTime(p,'a',{}),240);
 assert.equal(set('edition',true).editions.movie1,'a');
 assert.deepEqual(experience(etc).editions,{});
 assert.equal(movieVersions([{id:'4k',formatLabel:'4K'}, {...movie,preferred:true}])[0].id,'a');
 assert.equal(set('dismiss',false).hidden.movie1,undefined);
 assert.throws(()=>set('__proto__',true));
});

test('the calendar counts measured playback while incomplete movies stay out of the log and rankings',()=>{
 const {profiles}=storage(),p=profiles.get('main');
 let now=new Date(2024,4,2,13).getTime();
 const log=viewingLog(()=>{},()=>now);
 const episode={...tv,id:'e'};
 for(const n of [0,5,10,10,2000,2005]){
  for(const file of [episode,movie])log(p,file,n,3600,'desk');
  now+=5000;
 }
 p.states.a=p.states.b={watched:true};
 const summary=month=>statistics(p,[group,{...group,id:'movie2',files:[{...movie,id:'b'}]},{...tv,id:tv.groupId,year:2001,files:[episode]}],{},
  ()=>({cast:[{name:'Actor'}],genres:['Drama']}),2024,month);
 const s=summary(5);
 assert.deepEqual(s.calendar,{'2024-05-02':30});
 assert.deepEqual(s.types,{movie:15,series:15});
 assert.deepEqual(s.diary.playback.map(e=>e.id),[tv.groupId]);
 assert.equal(s.daily['2024-05-02'].length,2);
 assert.equal(s.coverage.actors,1);
 assert.deepEqual(s.rankings.actors,[]); // No repeat actors in a single title.
 assert.deepEqual(s.rankings.genres,[['Drama',15]]);
 assert.deepEqual(s.rankings.decades,[['2000s',15]]);
 assert.deepEqual(s.complete,[['Smith',2]]);
 assert.equal(summary(6).types.movie,0);
 assert.equal(summary(0).count,1);
});

test('completed TMDB credits exclude upcoming titles and need every released film watched',()=>{
 const {get,put}=storage(),films=[{tmdbId:9},{tmdbId:11},{tmdbId:13,releaseDate:'2028-01-01'}];
 put('directorPeople',{9:[{id:14,name:'Smith'}]});put('directorFilmography.14',{films});
 const viewer={states:{movie1:{watched:true}}};
 const report=()=>completedFilmographies(viewer,[group,{...group,id:'other'}],{movie1:{tmdbId:9},other:{tmdbId:11}},get,'2027-01-01');
 assert.deepEqual(report(),[]);
 viewer.states.other={watched:true};
 assert.deepEqual(report(),[['Smith',2]]);
});

test('missing watchlist titles become available on their exact match, without another search',async()=>{
 const {get,put,profiles}=storage(),p=profiles.get('main');
 let calls=0;const groups=[],art={metadata:{},api:async()=>{calls++;return {id:39,title:'Release',release_date:'2028-05-01'};}};
 const use=insights({art,get,profiles,provider:providers(get,put),groups:()=>groups});
 const [entry]=await use('watchlist',{media:'movie',tmdbId:39},p);
 assert.equal(bucket(entry,null,'2025-10-01'),'Upcoming');
 assert.equal(bucket(entry,null,'2029-10-01'),'Missing');
 assert.equal(entry.missingWhenSaved,true);
 art.metadata.movie1={tmdbId:39,media:'movie'};
 groups.push(group);
 assert.equal(bucket(entry,available(entry,groups,art.metadata)),'Available');
 assert.equal(available({...entry,media:'tv'},groups,art.metadata),undefined);
 assert.equal((await use('watchlist',{id:group.id},p)).length,1);
 assert.deepEqual(await use('watchlist',{key:entry.key,remove:true},p),[]);
 assert.equal(calls,1);
});
test('health uses cached evidence, rejects stale track data and never edits the catalogue',()=>{
 const {get,put}=storage();
 const files=[1,3,null].map((episode,i)=>({...tv,episode,id:'f'+i,relative:'show'+i+'.mkv'}));
 const before=structuredClone(files);
 const art={s:{tmdbId:7,poster:'/p',backdrop:'/b'}};
 put('episodes.7.1',{entries:{4:{airDate:'2024-01-01'}}});
 put('technical.f0',{size:200,mtime:2,format:'4K · HDR10',audio:['en'],subtitles:[]});
 put('technical.f1',{size:200,mtime:1,format:'4K',audio:['en'],subtitles:[]});
 const result=health([{id:'s',kind:'series',files,title:'Test'}],art,get,{states:{}},{audio:'de'},'2024-03-04');
 assert.equal(result.checked,1);
 assert.equal(result.bytes,600);
 assert.ok(result.storage.some(([label])=>label==='4K · HDR10 · MKV'));
 assert.ok(result.issues.some(issue=>issue.type==='Languages'));
 assert.ok(result.issues.some(issue=>issue.type==='Numbering'));
 assert.ok(result.issues.some(issue=>issue.type==='Duplicates'));
 assert.ok(result.issues.some(issue=>issue.detail.includes('E2, E4')));
 assert.equal(episodeCatalogue(files,art,get)[1].moreEpisodes,true);
 assert.deepEqual(files,before);
});
test('one cached title lookup provides the cast without extra services and file details load separately',async()=>{
 const {get,put}=storage();let lookups=0,probes=0;
 const art={status:()=>({configured:true}),api:async()=>{
  lookups++;return {id:9,credits:{cast:[{id:2,name:'Someone',character:'Role'}]},videos:{results:[
   {type:'Trailer',site:'YouTube',key:'x?foo='},{type:'Trailer',site:'YouTube',key:'1234_ab-cde'}]},vote_count:10,vote_average:7};
 }};
 const info=filmInfo({get,put,data:'.',provider:providers(get,put),art,probe:async()=>{
  probes++;return {duration:900,streams:[{codec_type:'video',width:1920,height:1080},{codec_type:'audio',tags:{language:'eng'},channels:2},{codec_type:'subtitle',tags:{language:'deu'}}]};
 }});
 await Promise.all([info.facts('movie',9),info.facts('movie',9)]);
 const f=info.cached({tmdbId:9,media:'movie'});
 assert.equal('rating' in f,false);assert.equal(f.cast[0].role,'Role');assert.equal('trailer' in f,false);assert.equal(probes,0);
 assert.equal(lookups,1);
 await Promise.all([info.technical(movie),info.technical(movie)]);
 const video=await info.technical(movie);
 assert.equal(probes,1);assert.equal(video.bitrate,8);
 assert.deepEqual(video.audio,['en']);assert.deepEqual(video.subtitles,['de']);
});
