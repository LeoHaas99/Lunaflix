import test from 'node:test';
import assert from 'node:assert/strict';
import {readWatchlist,watchlistImport,matchWatchTitle} from '../app/watchlist-import.mjs';
import {insights} from '../app/library-insights.mjs';
import {filmInfo} from '../app/film-info.mjs';
import {highlights} from '../app/public/discovery.js';

const csv='Date,Name,Year,Letterboxd URI\n2026-01-01,"A Film, Part 2",2012,https://boxd.it/a2\n2026-01-01,Another,2013,https://letterboxd.com/film/another/\n2026-01-01,Untitled,,https://boxd.it/a4';
const match={id:70,title:'Another',media_type:'movie',release_date:'2013-01-03',poster_path:'/cover.jpg'};
const group={id:'group',kind:'movie',title:'A Film, Part 2',files:[{id:'one'}],year:'2012'};
const metadata={group:{media:'movie',tmdbId:50}};
const prefs=()=>({id:'one',watchlist:[{key:'movie:45',title:'Previously saved',tmdbId:45}]});

test('watchlist CSV supports quotes and unknown dates, rejects diary files and unsafe links',()=>{
 assert.equal(readWatchlist(csv+'\n2026-01-01,Untitled,,https://boxd.it/a4').length,3);
 assert.throws(()=>readWatchlist(csv.replace('Date','Watched Date')),/watchlist.csv/);
 assert.throws(()=>readWatchlist(csv.replace('https://boxd.it','https://example.net')),/URI/);
 assert.throws(()=>readWatchlist(csv.replace('2013','Monday')),/row 3/);
});
test('only unambiguous original or translated titles in the same year qualify for a search match',()=>{
 const entry=readWatchlist(csv)[1];
 const tv={id:70,media_type:'tv',name:'Another',first_air_date:'2013-01-01'};
 assert.equal(matchWatchTitle(entry,[match]).tmdbId,70);
 assert.equal(matchWatchTitle(entry,[tv]).media,'tv');
 assert.equal(matchWatchTitle(entry,[match,tv]),null);
 assert.equal(matchWatchTitle(entry,[{...match,adult:true}]),null);
 assert.equal(matchWatchTitle(entry,[{...match,title:'Another One'}]),null);
 assert.equal(matchWatchTitle(entry,[{...match,title:'Encore',original_title:'Another'}]).tmdbId,70);
 assert.equal(matchWatchTitle({...entry,year:'2022'},[match]),null);
});
test('preview is local, saves preserve order and prior titles, and only unresolved dated entries use TMDB',async()=>{
 let calls=0,saves=0,paused=false;
 const p=prefs();
 const api=watchlistImport({art:{metadata,status:()=>({configured:true}),api:async path=>{
  assert.equal(path,'search/multi');calls++;return {results:[match]};
 }},groups:()=>[group],profiles:{save(){saves++;}},homeMovies:()=>[],
 provider:{blocked:()=>paused?Date.now()+60000:0,cached:(id,key,ttl,load)=>load()}});
 const arg={csv,profile:p.id};
 await assert.rejects(api('watch-import',{...arg,profile:'two',save:true},p),/viewer/);
 const preview=await api('watch-import',arg,p);
 assert.deepEqual(p,prefs());assert.equal(saves,0);assert.equal(calls,0);
 assert.equal(preview.total,4);assert.equal(preview.lookups.length,1);
 const save=await api('watch-import',{...arg,save:true},p);
 assert.equal(save.added,3);assert.equal(saves,1);assert.equal(calls,0);
 assert.equal(p.watchlist[0].groupId,'group');
 const lookup={profile:p.id,key:save.lookups[0]};
 paused=true;
 assert.equal((await api('watch-match',lookup,p)).paused,true);assert.equal(calls,0);
 paused=false;
 assert.equal((await api('watch-match',lookup,p)).matched,true);
 assert.equal(calls,1);
 assert.deepEqual(p.watchlist.map(w=>w.key),['movie:50','movie:70','letterboxd:https://boxd.it/a4','movie:45']);
 assert.equal((await api('watch-import',{...arg,save:true},p)).added,0);
 await api('watch-match',lookup,p);assert.equal(calls,1);
});
test('failed profile write rolls back an offline watchlist import',async()=>{
 const p=prefs();
 const api=watchlistImport({groups:()=>[],homeMovies:()=>[],art:{metadata:{},status:()=>({configured:false})},
  profiles:{save(){throw Error('disk');}}});
 await assert.rejects(api('watch-import',{csv,profile:p.id,save:true},p),/disk/);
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

test('a manual match keeps the imported name, source and position and rejects a stale viewer',async()=>{
 const p=prefs();
 const imported={key:'letterboxd:https://boxd.it/id',uri:'https://boxd.it/id',title:'Alternate Name'};
 p.watchlist.push(imported);
 const api=insights({profiles:{save(){}},groups:()=>[],art:{metadata:{},api:async()=>match},
  provider:{cached:(id,key,ttl,load)=>load()}});
 const pick={replaceKey:imported.key,tmdbId:match.id,profile:'two'};
 await assert.rejects(api('watchlist',pick,p),/changed/);
 const list=await api('watchlist',{...pick,profile:p.id},p);
 assert.equal(list.length,2);
 assert.equal(list[1].tmdbId,match.id);
 assert.equal(list[1].title,imported.title);
 assert.equal(list[1].uri,imported.uri);
 await assert.rejects(api('watchlist',{...pick,profile:p.id},p),/changed/);
});
