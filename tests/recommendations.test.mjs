import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendations} from '../app/recommendations.mjs';

const film={groupId:'one',kind:'movie',title:'The Raid Redemption',year:'2011'};
const sequel={groupId:'two',kind:'movie',title:'Second film',year:'2014'};
const show={groupId:'show',kind:'series',title:'Show'};
function setup(response){
 const db=new Map(),calls=[],files=[film,sequel,show];
 const art={
  metadata:{one:{tmdbId:1,media:'movie'},two:{tmdbId:2,media:'movie'},show:{tmdbId:1,media:'tv'}},
  status:()=>({configured:true}),items:()=>files,
  async api(route,params){calls.push([route,params]);return response(route);}
 };
 let time=Date.now();
 const read=recommendations(art,(key,fallback)=>db.get(key)??fallback,(k,v)=>db.set(k,v),()=>time);
 return {art,db,calls,files,read,advance:ms=>time+=ms};
}

test('movie recommendations put owned titles first and recheck ownership on cache hits',async()=>{
 const {read,calls,files,art}=setup(()=>({results:[
  {id:1,title:'Same movie'},{id:2,title:'The Raid 2',vote_average:7.62,release_date:'2014-03-28'},
  {id:3,title:'Ninja',original_title:'Ninja II',overview:' Synopsis ',release_date:'2013-12-31',poster_path:'/poster.jpg',backdrop_path:'/still.jpg'},
  {id:3,title:'Duplicate'},null,{id:0,title:'Bad ID'},{id:4,media_type:'tv',title:'Wrong type'}
 ]}));
 const [first,second]=await Promise.all([read(film),read(film)]);
 assert.deepEqual(calls,[['movie/1/recommendations',{language:'en-US'}]]);
 assert.deepEqual(first,second);
 assert.deepEqual(first.map(r=>[r.title,r.groupId,r.score]),[['The Raid 2','two',76],['Ninja',undefined,undefined]]);
 assert.equal(first[1].overview,'Synopsis');
 assert.equal(first[1].poster,'https://image.tmdb.org/t/p/w342/poster.jpg');
 assert.equal(first[1].backdrop,'https://image.tmdb.org/t/p/w780/still.jpg');
 files.push({groupId:'import',kind:'movie',title:'Ninja II',year:'2013'});
 art.metadata.two.tmdbId=99;
 assert.deepEqual((await read(film)).map(r=>[r.tmdbId,r.groupId]),[[3,'import'],[2,undefined]]);
 art.metadata.import={media:'movie',tmdbId:888};
 assert.equal((await read(film))[1].groupId,undefined);
 assert.equal(calls.length,1);
});

test('owned and missing recommendations each keep their TMDB order',async()=>{
 const {read,art,files}=setup(()=>({results:[5,4,3,2].map(id=>({id,title:'Movie '+id}))}));
 files.push({kind:'movie',groupId:'four',title:'Fourth'});
 art.metadata.four={media:'movie',tmdbId:4};
 assert.deepEqual((await read(film)).map(r=>r.tmdbId),[4,2,5,3]);
});

test('TV recommendations keep movie IDs separate and use series dates and local episodes',async()=>{
 const {read,calls,files,art}=setup(route=>({results:route.startsWith('movie/')?[]:[
  {id:2,name:'Missing show',first_air_date:'2012-01-03',poster_path:'https://other.example/x.jpg'},
  {id:3,name:'Local show'}
 ]}));
 files.push({kind:'series',groupId:'episodes',title:'Local copy'});
 art.metadata.episodes={media:'tv',tmdbId:3};
 assert.deepEqual(await read(film),[]);
 const [owned,missing]=await read(show);
 assert.equal(missing.groupId,undefined);
 assert.equal(missing.title,'Missing show');
 assert.equal(missing.releaseDate,'2012-01-03');
 assert.equal(missing.poster,null);
 assert.equal(owned.groupId,'episodes');
 assert.deepEqual(calls.map(c=>c[0]),['movie/1/recommendations','tv/1/recommendations']);
});

test('missing matches skip TMDB and exact IDs win over filename aliases',async()=>{
 const {read,files,art,db,calls}=setup(()=>({results:[{id:2,title:'Sequel',release_date:'2014-01-01'}]}));
 delete art.metadata.one;
 assert.deepEqual(await read(film),[]);
 assert.equal(calls.length,0);
 db.set('movieDirectorLinks',{one:{importMatch:true,tmdbId:1}});
 files.unshift({kind:'movie',groupId:'alias',title:'Sequel',year:'2014'});
 assert.equal((await read(film))[0].groupId,'two');
});

test('offline requests reuse stale results, throttle failures and recover',async()=>{
 let response={results:[{id:2,title:'The Raid 2'}]};
 const {read,calls,advance}=setup(()=>response);
 const saved=await read(film);
 advance(8*86400000);
 response=null;
 assert.deepEqual(await read(film),saved);
 assert.deepEqual(await read(film),saved);
 assert.equal(calls.length,2);
 advance(61000);
 response={results:[]};
 assert.deepEqual(await read(film),[]);
 assert.deepEqual(await read(film),[]);
 assert.equal(calls.length,3);
});
