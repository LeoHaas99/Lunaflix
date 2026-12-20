import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendations} from '../app/recommendations.mjs';
import {titleLogos} from '../app/title-logos.mjs';

const film={groupId:'one',kind:'movie',title:'The Raid Redemption',year:'2011'};
const sequel={groupId:'two',kind:'movie',title:'Second film',year:'2014'};
const show={groupId:'show',kind:'series',title:'Show'};

test('initial recommendations include cached logos, distinguish missing artwork and leave new titles to load on demand',async()=>{
 const {db,read,calls}=setup(()=>({results:[2,3,4].map(id=>({id,title:'Title '+id}))}));
 db.set('home.2',{saved:Date.now(),logo:'https://image.tmdb.org/t/p/w500/local.png'});
 db.set('logo.movie.3',{saved:Date.now(),logo:null});
 const [local,missing,unfetched]=await read(film);
 assert.equal(local.logo,'https://image.tmdb.org/t/p/w500/local.png');
 assert.equal(missing.logo,null);
 assert.equal(Object.hasOwn(unfetched,'logo'),false);
 assert.equal(calls.length,1);
});

test('recommendation logos share the Home cache and only look up the requested recommendations',async()=>{
 const {art,db,calls}=setup(route=>({id:Number(route.split('/')[1]),logos:[{file_path:'/title.png',iso_639_1:'en'}]}));
 const read=titleLogos(art,k=>db.get(k),(k,v)=>db.set(k,v)).recommendations;
 const results=[{tmdbId:1},{tmdbId:2},{tmdbId:3}];
 db.set('home.1',{saved:Date.now(),logo:'https://image.tmdb.org/t/p/w500/home.png'});
 const [first,second]=await Promise.all([read(film,results,[1,2,2,99]),read(film,results,[2])]);
 assert.deepEqual(first,{1:'https://image.tmdb.org/t/p/w500/home.png',2:'https://image.tmdb.org/t/p/w500/title.png'});
 assert.equal(second[2],first[2]);
 assert.deepEqual(await read(film,results,[1,2]),first);
 assert.deepEqual(calls,[['movie/2/images',{include_image_language:'en,null'}]]);
 assert.equal((await read(show,results,[1]))[1],first[2]);
 assert.equal(calls[1][0],'tv/1/images');
});

test('visible cards share cached movie and TV logos and only verified shelves allow missing IDs',async()=>{
 const {art,db,calls}=setup(route=>({id:Number(route.split('/')[1]),logos:[{file_path:'/'+route.split('/')[0]+'.png',iso_639_1:'en'}]}));
 const logos=titleLogos(art,k=>db.get(k),(k,v)=>db.set(k,v));
 const movie='https://image.tmdb.org/t/p/w500/movie.png',tv='https://image.tmdb.org/t/p/w500/tv.png';
 db.set('home.1',{saved:Date.now(),logo:'library.png'});
 logos.rememberShelf({movies:[{tmdbId:12}],shows:[{tmdbId:12}]});
 const shelf=['tmdb-missing:12','tmdb-missing:tv:12','tmdb-missing:13'];
 assert.deepEqual(await logos.cards(['one','show','show','unknown',...shelf]),{one:'library.png',show:tv});
 assert.deepEqual(await logos.cards(shelf,true),{'tmdb-missing:12':movie,'tmdb-missing:tv:12':tv});
 assert.deepEqual(await logos.recommendations(show,[{tmdbId:12}],[12]),{12:tv});
 assert.deepEqual(calls.map(([route])=>route),['tv/1/images','movie/12/images','tv/12/images']);
});

test('unavailable logos do not block the remaining titles or cause repeated requests',async()=>{
 const {art,db,calls}=setup(route=>{
  if(route==='movie/2/images')throw Error('offline');
  return {id:1,logos:[]};
 });
 const read=titleLogos(art,k=>db.get(k),(k,v)=>db.set(k,v)).recommendations;
 const results=[{tmdbId:1},{tmdbId:2}];
 assert.deepEqual(await read(film,results,[1,2]),{1:null,2:null});
 assert.deepEqual(await read(film,results,[1,2]),{1:null,2:null});
 assert.equal(calls.length,2);
});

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
