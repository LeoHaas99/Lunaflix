import test from 'node:test';
import assert from 'node:assert/strict';
import {insights,watchTitles} from '../app/library-insights.mjs';
import {filmInfo} from '../app/film-info.mjs';
import {DirectorFilmography} from '../app/director-filmography.mjs';
import {highlights} from '../app/public/discovery.js';

const match={id:70,title:'Another',media_type:'movie',release_date:'2013-01-03',poster_path:'/cover.jpg'};
const group={id:'group',kind:'movie',title:'A Film, Part 2',files:[{id:'one'}],year:'2012'};
const metadata={group:{media:'movie',tmdbId:50}};
const prefs=()=>({id:'one',watchlist:[{key:'movie:45',title:'Previously saved',tmdbId:45}]});

test('saved titles recover landscape art locally and supply the same logo IDs as collections',()=>{
 const list=[
  {key:'movie:50',groupId:'film',tmdbId:50,title:'In the library'},
  {key:'movie:70',tmdbId:70,title:'From cache',poster:'/poster.jpg'},
  {key:'movie:80',tmdbId:80,title:'With backdrop',backdrop:'/original.jpg'},
  {key:'tv:70',tmdbId:70,title:'Show',media:'tv'}
 ];
 const before=structuredClone(list),requested=[];
 const get=key=>{requested.push(key);return {title:{tmdbId:70,backdrop:'/wide.jpg'}};};
 let shelf;
 const shown=watchTitles({watchlist:list},get,{rememberShelf(data){shelf=data;}});
 assert.deepEqual(requested,['home.70']);
 assert.deepEqual(shown.map(t=>t.backdrop),[undefined,'/wide.jpg','/original.jpg',undefined]);
 assert.deepEqual(shown.map(t=>t.key),list.map(t=>t.key));
 assert.deepEqual(shelf.movies.map(t=>t.tmdbId),[70,80]);
 assert.deepEqual(shelf.shows.map(t=>t.tmdbId),[70]);
 assert.deepEqual(list,before);
});

test('historical imports and manual TMDB search are no longer exposed by the library tools',async()=>{
 const p=prefs(),api=insights({items:()=>[]});
 for(const route of ['watch-import','watch-match','diary','search'])await assert.rejects(api(route,{},p));
 assert.deepEqual(p,prefs());
});

test('actor collections use library matches, keep roles by media and rank released highlights from one credits call',async()=>{
 const roles=[{...match,character:'Pilot',order:0,vote_count:500},
  {...match,character:'Narrator',order:2,vote_count:500},
  {...match,id:50,title:group.title,character:'Guest',order:22,vote_count:1000},
  {id:50,media_type:'tv',name:'A Show',first_air_date:'2012-01-01',character:'Self'},
  {...match,id:80,title:'Coming soon',release_date:'2044-09-09'},
  {...match,id:91,title:'Excluded',adult:true}];
 let calls=0;
 const art={metadata,api:async()=>{calls++;return {cast:roles};}};
 const info=filmInfo({art,provider:{cached:(id,key,ttl,load)=>load()}});
 const api=insights({info,art,items:()=>[{...group,groupId:group.id}]});
 const {titles}=await api('actor',{id:1},prefs());
 assert.equal(calls,1);assert.equal(titles.length,4);
 assert.equal(titles.find(t=>t.media==='tv').groupId,undefined);
 assert.equal(titles.find(t=>t.media==='tv').appearance,true);
 assert.equal(titles.find(t=>t.tmdbId===70).role,'Pilot / Narrator');
 assert.equal(titles.find(t=>t.tmdbId===50&&!t.media).groupId,group.id);
 assert.deepEqual(highlights(titles,'2026-01-01').map(t=>t.tmdbId),[70,50]);
 assert.equal(highlights(Array(20).fill(titles[0])).length,14);
});

test('actor feature checks reuse Director classifications and only request selected movie credits',async()=>{
 const store=new Map(),get=k=>store.get(k),put=(k,v)=>store.set(k,v);
 const calls=[],art={metadata,api:async route=>{
  calls.push(route);
  const id=Number(route.split('/')[1]);
  if(id===4)throw Error('offline');
  return {id,runtime:id===2?40:85,genres:id===3?[{id:10770}]:[]};
 }};
 const films=[1,2,3,4,5].map(tmdbId=>({tmdbId,title:'Film '+tmdbId}));
 films.push({tmdbId:6,title:'A Short Film Collection'},{tmdbId:7,title:'Series',media:'tv'});
 const filmographies=new DirectorFilmography(get,put,art);
 const api=insights({info:{actor:async()=>films},art,filmographies,items:()=>[]});
 await filmographies.movieType(5);
 const initial=await api('actor',{id:1});
 assert.deepEqual(initial.titles.map(t=>t.feature),[undefined,undefined,undefined,undefined,true,false,false]);
 await assert.rejects(api('actor-features',{id:1,ids:[7,8]}),/filmography/);
 await assert.rejects(api('actor-features',{id:1,ids:[1,2,3,4,5]}),/four/);
 assert.deepEqual(calls,['movie/5']);
 const result=await api('actor-features',{id:1,ids:[1,2,3,4]});
 assert.deepEqual(result.features,[true,false,false,null]);
 assert.equal((await filmographies.movieType(1)).feature,true);
 assert.deepEqual((await api('actor',{id:1})).titles.map(t=>t.feature),[true,false,false,undefined,true,false,false]);
 assert.equal(calls.length,5);
 assert.equal(films.some(f=>'feature' in f),false);
});
