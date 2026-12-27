import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {chooseMatch,queryTitle,Artwork,vault,tmdbPacer,tmdbTitle,libraryTitle} from '../app/tmdb.mjs';

test('older matches reuse Home movie languages offline and refresh TV matches by ID just once',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-language-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const match={status:'matched',tmdbId:42,manual:true,releaseDate:'2021-01-01',poster:'/keep.jpg'};
 const store={'home.42':{language:'ko'},artwork:{film:{...match,media:'movie'},show:{...match,media:'tv'}}};
 const items=[{kind:'movie',groupId:'film'},{kind:'series',groupId:'show'},{kind:'series',groupId:'show'}];
 const calls=[];
 const art=new Artwork(dir,(k,d)=>store[k]??d,(k,v)=>store[k]=v,()=>items,async url=>{
  calls.push(url.pathname);
  return Response.json({id:42,original_language:'en'});
 });
 assert.equal(art.metadata.film.originalLanguage,'ko');
 assert.equal(art.metadata.show.originalLanguage,undefined);
 art.secret='synthetic';
 await art.run(false);await art.run(false);
 assert.deepEqual(calls,['/3/tv/42']);
 assert.deepEqual(store.artwork.show,{...match,media:'tv',originalLanguage:'en'});
 const selected=await art.select('film',42);
 assert.equal(selected.originalLanguage,'en');
 assert.equal((await art.matchedRecord({id:7,original_language:'de'},'tv')).originalLanguage,'de');
});

test('TMDB title cleanup keeps intentional casing and uses a same-spelling original when available',()=>{
 for(const title of ['WALL·E','CODA','F1','E.T.','M*A*S*H','Se7en','eXistenZ','mother!','東京物語'])
  assert.equal(tmdbTitle({title}),title);
 assert.equal(tmdbTitle({title:'MCDONALD',original_title:'McDonald'}),'McDonald');
 assert.equal(tmdbTitle({name:'DARK WATERS',original_name:'Agua oscura'}),'Dark Waters');
 assert.equal(tmdbTitle({title:"O'BRIEN'S STORY II: THE RISE OF THE FBI"}),"O'Brien's Story II: The Rise of the FBI");
 assert.equal(tmdbTitle({title:'AMÉLIE'}),'Amélie');
});

test('existing titles need a saved match and retain user edits and translations',()=>{
 const match={status:'matched',tmdbId:42,title:'The Movie'};
 assert.equal(libraryTitle({title:'THE MOVIE'},match),'The Movie');
 assert.equal(libraryTitle({title:'the movie'},match),'The Movie');
 for(const title of ['The MOVIE','DER FILM','My Movie'])assert.equal(libraryTitle({title},match),title);
 for(const prior of [null,{...match,status:'unmatched'},{...match,tmdbId:null},{...match,title:''}])
  assert.equal(libraryTitle({title:'THE MOVIE'},prior),'THE MOVIE');
});

test('TMDB metadata starts are spaced across concurrent callers and all respect a shared Retry-After',async()=>{
 let t=100000;const stamps=[],gate=tmdbPacer(()=>t,async ms=>{t+=ms;});
 await Promise.all(Array.from({length:6},()=>gate.start().then(()=>stamps.push(t))));
 assert.deepEqual(stamps,[100000,100250,100500,100750,101000,101250]);
 gate.backoff('2');await gate.start();assert.equal(t,103250);
 gate.backoff(new Date(175000).toUTCString());await assert.rejects(gate.start(),e=>/wait/.test(e.message)&&e.retryAt===175000);
 t=175000;await gate.start();assert.equal(t,175000);
});
test('manual match persists and automatic retries preserve it',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reel-manual-'));const store={};let calls=0;try{const art=new Artwork(dir,(k,d)=>store[k]??d,(k,v)=>store[k]=v,()=>[{groupId:'g',kind:'movie',title:'Wrong spelling',year:'2021'}],async()=>{calls++;return Response.json({id:438631,title:'Dune',release_date:'2021-09-15',overview:'Matched manually.',poster_path:null,backdrop_path:null});});art.secret='synthetic';await art.select('g',438631);assert.equal(store.artwork.g.manual,true);assert.equal(store.artwork.g.tmdbId,438631);assert.equal(store.artwork.g.releaseDate,'2021-09-15');art.start(true);await art.ready;assert.equal(calls,1);await assert.rejects(()=>art.search('g','https://www.themoviedb.org/tv/123'),/movie match/);await assert.rejects(()=>art.select('g',-1),/Invalid/);await assert.rejects(()=>art.select('unknown',123),/not found/);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('remakes selected by year; ambiguous matches stay empty',()=>{const item={title:'Dune',year:'2021',kind:'movie'};assert.equal(chooseMatch(item,[{id:1,title:'Dune',release_date:'1984-01-01'},{id:2,title:'Dune',release_date:'2021-01-01'}]).id,2);assert.equal(chooseMatch({title:'Ghosts',kind:'series'},[{id:1,name:'Ghosts'},{id:2,name:'Ghosts'}]),null);assert.equal(chooseMatch(item,[{id:3,title:'Dune',release_date:'1984-01-01'}]),null);});
test('query cleans multilingual title annotations',()=>{assert.equal(queryTitle({title:'Mein Nachbar Totoro (となりのトトロ Tonari no Totoro)'}),'Mein Nachbar Totoro');assert.equal(queryTitle({title:'Always Sunny'}),"It's Always Sunny in Philadelphia");});
test('Windows vault encrypts and round trips without storing plaintext',{skip:process.env.REELROOM_TEST_SANDBOX==='1'?'Windows DPAPI requires the real Windows user profile; unavailable on the development desktop':false},async()=>{const value='synthetic-test-token-not-a-real-credential';const encrypted=await vault('protect',value);assert.ok(!encrypted.includes(value));assert.equal(await vault('unprotect',encrypted),value);});
test('sync caches poster, backdrop and overview; restart uses cached matches',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reel-art-'));const store={};let calls=0;const getter=(k,d)=>store[k]??d,putter=(k,v)=>store[k]=v;const request=async url=>{calls++;if(String(url).includes('/search/'))return Response.json({results:[{id:42,title:'Dune',release_date:'2021-01-01',poster_path:'/poster.jpg',backdrop_path:'/backdrop.jpg',overview:'A desert planet.'}]});return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});};try{const items=()=>[{groupId:'film',kind:'movie',title:'Dune',year:'2021'}];const art=new Artwork(dir,getter,putter,items,request);art.secret='synthetic';art.start();await art.ready;assert.equal(art.job.error,'');assert.equal(art.metadata.film.poster,'/artwork/movie-42-poster.jpg');assert.equal(art.metadata.film.overview,'A desert planet.');assert.equal(art.metadata.film.releaseDate,'2021-01-01');assert.equal(calls,3);assert.equal((await fs.stat(path.join(dir,'artwork/movie-42-poster.jpg'))).size,4);const prior=calls;art.start();await art.ready;assert.equal(calls,prior);const fresh=new Artwork(dir,getter,putter,items,request);assert.equal(fresh.metadata.film.poster,art.metadata.film.poster);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('authentication errors are useful and do not expose tokens',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reel-auth-'));try{const art=new Artwork(dir,(k,d)=>d,()=>{},()=>[],async()=>new Response('',{status:401}));await assert.rejects(()=>art.api('configuration',{},'SYNTHETIC_SECRET'),e=>e.message.includes('rejected')&&!e.message.includes('SYNTHETIC_SECRET'));assert.equal(await art.image('/../../secret','poster','movie-1'),null);}finally{await fs.rm(dir,{recursive:true,force:true});}});
