import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {CollectionSources} from '../app/collection-sources.mjs';
import {DirectorFilmography,creditMovies} from '../app/director-filmography.mjs';
import {filmInfo} from '../app/film-info.mjs';
import {providers} from '../app/providers.mjs';
import {readBrowseDefaults,updateBrowseDefaults} from '../app/public/browse-defaults.js';
import {createFilmography,createShelfVotes,missingTitle} from '../app/public/director-filmography.js';
import {sortCatalogue} from '../app/public/release-dates.js';

const movie=(id,votes)=>({id,title:'Film '+id,release_date:'1990-01-01',vote_count:votes});
const files=[{groupId:'local',kind:'movie'},{groupId:'show',kind:'series'}];
function fixture(api){
 const store=new Map(),get=(k,d)=>store.get(k)??d,put=(k,v)=>store.set(k,v);
 const art={api,items:()=>files,status:()=>({configured:true}),metadata:{
  local:{tmdbId:1,media:'movie'},show:{tmdbId:1,media:'tv'}
 }};
 const directors=new DirectorFilmography(get,put,art,{personForShelf:async()=>({id:77,name:'Director'})});
 return {get,put,art,directors,collections:new CollectionSources(get,put,art,directors)};
}

test('Highlights orders the full shelf by votes, including zero, with A–Z ties and unknowns last',()=>{
 const list=['Zulu','Beta','Alpha','Unknown','Zero'].map(title=>({id:title,title}));
 const art={Zulu:{voteCount:109},Beta:{voteCount:42},Alpha:{voteCount:42},Zero:{voteCount:0}};
 const ordered=sortCatalogue(list,art,'highlights');
 assert.deepEqual(ordered.map(g=>g.title),['Zulu','Alpha','Beta','Zero','Unknown']);
 assert.equal(list[1].title,'Beta');
 const films=creditMovies(Array.from({length:18},(_,i)=>movie(i+1,i)));
 const titles=films.map(f=>missingTitle(f,'movie'));
 const results=sortCatalogue(titles,Object.fromEntries(titles.map(t=>[t.id,t.art])),'highlights');
 assert.deepEqual(results,titles.toReversed());
});

test('only director and collection contents can save Highlights as their default',()=>{
 const p={sort:'highlights',status:'watched'};
 const saved=updateBrowseDefaults(null,{views:{directors:p,collections:p}});
 const next=readBrowseDefaults(updateBrowseDefaults(saved,{views:{directors:{...p,sort:'title'}}}));
 assert.equal(next.views.directors.sort,'title');
 assert.deepEqual(next.views.collections,p);
 assert.equal(next.directorSort,'name');assert.equal(next.collectionSort,'name');
 for(const view of ['titles','series'])assert.throws(()=>updateBrowseDefaults(null,{views:{[view]:p}}));
 for(const key of ['directorSort','collectionSort'])assert.throws(()=>updateBrowseDefaults(null,{views:{},[key]:p.sort}));
 for(const media of ['','movie','tv'])assert.throws(()=>updateBrowseDefaults(null,{
  views:{},filmography:{...next.filmography,media,highlightsSort:p.sort}
 }));
});

test('director Highlights upgrades an old credit list once and reuses the votes for owned and missing films',async()=>{
 let calls=0;
 const {put,directors}=fixture(async route=>{
  calls++;assert.equal(route,'person/77/movie_credits');
  return {crew:[movie(1,5),movie(2,undefined),movie(2,50)].map(row=>({...row,job:'Director'}))};
 });
 put('directorFilmography.77',{saved:Date.now(),films:creditMovies([movie(1),movie(2)])});
 const library={profile:{id:'viewer'},items:files};
 const view=createFilmography((name,options)=>directors.shelf(name,()=>files,options),()=>{});
 const open=highlights=>view.open('Director',library,'all',false,true,'',false,highlights);
 open(false);await tick();assert.equal(calls,0);
 const state=open(true);await tick();
 assert.equal(calls,1);assert.deepEqual(state.ownedVotes,{local:5});
 assert.equal(state.titles.length,1);
 assert.equal(state.artwork['tmdb-missing:2'].voteCount,50);
 assert.equal(open(false),state);assert.equal(open(true),state);
 view.open(null,library);open(true);await tick();assert.equal(calls,1);
});

test('mixed collection Highlights merge actor and studio votes without counting a credit twice',async()=>{
 const {collections,put}=fixture(async route=>{
  if(route==='person/77/movie_credits')return {cast:[{...movie(1,5),order:0},{...movie(2),order:1}]};
  if(route==='person/77/tv_credits')return {cast:[1,2].map(id=>({id,name:'Show '+id,first_air_date:'1991-01-01',vote_count:id*10}))};
  if(route==='discover/movie')return {page:1,total_pages:1,results:[movie(2,40),movie(3,0)]};
  if(route==='discover/tv')return {page:1,total_pages:0,results:[]};
  throw Error('Unexpected lookup '+route);
 });
 put('collectionFilmography.actor.77',{saved:Date.now(),films:creditMovies([movie(1)])});
 put('collectionOwnedTV.1',{actors:[77],studios:[],saved:Date.now()});
 const record={members:[],sources:[{type:'actor',tmdbId:77},{type:'studio',tmdbId:88}]};
 const result=await collections.shelf(record,()=>files,{highlights:true,tvFilter:{enabled:true,scope:'all'}});
 assert.deepEqual(result.ownedVotes,{local:5,show:10});
 assert.deepEqual(result.movies.map(m=>m.voteCount),[40,0]);
 assert.deepEqual(result.shows.map(m=>m.voteCount),[20]);
 const owned=files.map(f=>({id:f.groupId,title:f.groupId}));
 const titles=[...owned,...result.movies.map(f=>missingTitle(f,'movie')),...result.shows.map(f=>missingTitle(f,'series'))];
 const art=Object.fromEntries(titles.map(t=>[t.id,t.art]));
 const read=createShelfVotes(()=>assert.fail('all votes already present'),()=>{});
 assert.equal(read(titles,art,result.ownedVotes),false);
 assert.deepEqual(sortCatalogue(titles,art,'highlights').map(t=>t.id),
  ['tmdb-missing:2','tmdb-missing:tv:2','show','local','tmdb-missing:3']);
});

test('legacy lookups validate local and picked identities, cache by media and work offline',async()=>{
 const calls=[];
 const {art,get,put}=fixture(async route=>{
  calls.push(route);
  return route==='movie/2'?movie(2,0):route==='tv/2'?movie(2,60):movie(1,route==='tv/1'?80:50);
 });
 put('customCollections',[{tmdbMovies:[{tmdbId:2}],tmdbShows:[{tmdbId:2,media:'tv'}]}]);
 const info=filmInfo({art,get,put,provider:providers(get,put)});
 const ids=['local','show','local','unknown','tmdb-missing:2','tmdb-missing:tv:2','tmdb-missing:99','tmdb-missing:tv:99'];
 assert.deepEqual(await info.shelfVotes(ids),{local:50,show:80});
 const expected={local:50,show:80,'tmdb-missing:2':0,'tmdb-missing:tv:2':60};
 assert.deepEqual(await info.shelfVotes(ids,true),expected);
 art.status=()=>({configured:false});
 assert.deepEqual(await info.shelfVotes(ids,true),expected);
 assert.deepEqual(calls.sort(),['movie/1','movie/2','tv/1','tv/2']);
});

test('only the current shelf requests another batch and missing credits never trigger a detail crawl',async()=>{
 const calls=[],titles=Array.from({length:12},(_,i)=>({id:'file'+i}));
 const pick=missingTitle({tmdbId:3,saved:10},'movie');
 const first=[missingTitle({tmdbId:4},'movie'),pick,...titles];
 let page=first;
 const read=createShelfVotes(async ids=>{calls.push(ids);return {'tmdb-missing:3':0,file1:45};},()=>read(page,{}));
 read(first,{});read(first,{});
 assert.deepEqual(calls,[['tmdb-missing:3',...titles.slice(0,7).map(t=>t.id)]]);
 page=[];await tick();assert.equal(calls.length,1);
 assert.equal(pick.voteCount,0);assert.equal(titles[1].voteCount,45);
 page=first;read(page,{});await tick();
 assert.equal(calls.length,2);assert.equal(calls[1].length,5);
});
