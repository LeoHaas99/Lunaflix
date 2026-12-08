import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {CollectionSources} from '../app/collection-sources.mjs';
import {CollectionSeasons,validSeasonIds} from '../app/collection-seasons.mjs';
import {collectionSeasonCards,createSeasonLoader,localAirDate,missingAiredSeasons,ownedSeasonIndex,seasonPlayback,seasonShows,seasonTypeAllowed} from '../app/public/collection-seasons.js';
import {sortCatalogue} from '../app/public/release-dates.js';
import {readBrowseDefaults,updateBrowseDefaults} from '../app/public/browse-defaults.js';

test('oldest-first seasons interleave with films by day and keep only playable local episodes',()=>{
 const files=[{id:'e2',season:2},{id:'e1',season:1},{id:'e1b',season:1},{id:'e10',season:10},{id:'e4',season:4},{id:'special',season:0},{id:'unknown',season:null}];
 const show={id:'show',kind:'series',title:'A show',year:'2010',files},film={id:'film',kind:'movie',title:'Film',year:'2011',files:[]};
 const art={show:{tmdbId:5,poster:'art',releaseDate:'2010-01-01'},film:{releaseDate:'2011-04-05'}};
 const seasons=[{number:1,airDate:'2011-04-01'},{number:2,airDate:'2011-04-10'},{number:3,airDate:'2012-05-05'}];
 const split=collectionSeasonCards([show,film],art,()=>seasons);
 const sorted=sortCatalogue(split,{...art,...Object.fromEntries(split.filter(g=>g.seriesId).map(g=>[g.id,g.art]))},'oldest');
 assert.deepEqual(sorted.map(g=>g.id),['season:show:1','film','season:show:2','season:show:0','season:show:4','season:show:10','season:show:other']);
 assert.deepEqual(sorted[0].files.map(f=>f.id),['e1','e1b']);assert.equal(sorted[0].art.poster,'art');assert.equal(sorted.at(-1).year,'');
 assert.equal(show.files,files);assert.equal(art.show.releaseDate,'2010-01-01');
 assert.deepEqual(seasonShows([show,show,film,{...show,id:'unmatched'}],art),[5]);
});

test('show details list only aired gaps once, in season order, including the local premiere day',()=>{
 const dates=[{number:7,airDate:null},{number:0,airDate:'2025-01-01'},{number:3,airDate:'2026-12-08'},{number:1,airDate:'2015-04-10'},{number:4,airDate:'2026-12-09'},{number:2,airDate:'2016-03-18'},{number:2,airDate:'2016-03-18'},{number:6,airDate:'2025-02-30'},{number:8,airDate:'2026-12-01'}];
 const today=localAirDate(new Date(2026,11,8,0,1));assert.equal(today,'2026-12-08');
 const gaps=local=>missingAiredSeasons(dates,new Set(local),today).map(s=>s.number);
 assert.deepEqual(gaps([1,8]),[2,3]);assert.deepEqual(gaps([1,2,8]),[3]);assert.deepEqual(gaps([1,'other']),[]);assert.deepEqual(gaps([]),[]);
 assert.deepEqual(missingAiredSeasons(null,new Set([1]),today),[]);
});
test('the detail dialog reuses a collection lookup and cancels delayed work if a different show opens',async()=>{
 const cache=new Map(),deferred=[],reply=(id,number)=>({rows:{[id]:{seasons:[{number,airDate:'2016-03-18'}],expires:10000}}});
 const shelf=createSeasonLoader(async()=>reply(1,2),()=>{},()=>20,cache),dialog=createSeasonLoader((id,ids,signal)=>new Promise(resolve=>deferred.push({id,signal,resolve})),()=>{},()=>20,cache);
 shelf.set('collection',[1]);await tick();shelf.set(null);dialog.set(1,[1]);assert.equal(deferred.length,0);assert.equal(dialog.read(1)[0].number,2);
 dialog.set(2,[2]);dialog.set(3,[3]);assert.ok(deferred[0].signal.aborted);deferred[0].resolve(reply(2,7));await tick();assert.equal(dialog.read(2),null);
 deferred[1].resolve(reply(3,5));await tick();assert.equal(dialog.read(3)[0].number,5);dialog.set(null);shelf.set('collection',[3]);assert.equal(shelf.read(3)[0].number,5);
});
test('Daredevil S1 on disk exposes only started missing seasons and one local episode replaces its missing card',()=>{
 const local={id:'daredevil',kind:'series',title:'Daredevil',directors:[],files:[{id:'s1e8',season:1,episode:8}]};
 const art={daredevil:{media:'tv',tmdbId:61889}},dates=['2010-01-01','2015-04-10','2016-03-18','2018-10-19','2018-10-20',null].map((airDate,number)=>({number,airDate}));
 const options={releasedOnly:false,today:'2018-10-19',includeMissingSeasons:true},cards=(shows,o={})=>collectionSeasonCards(shows,art,()=>dates,{...options,...o});
 const result=cards([local]);assert.deepEqual(result.map(g=>[g.season,g.missing,g.files.length]),[[1,false,1],[2,true,0],[3,true,0]]);
 assert.equal(result[1].missingFromOwned,true);assert.equal(result[1].art.releaseDate,'2016-03-18');assert.equal(result[1].seriesId,local.id);
 assert.deepEqual(cards([local],{includeMissingSeasons:false}).map(g=>g.season),[1]);
 assert.deepEqual(cards([local],{allowShow:()=>false}).map(g=>g.season),[1],'missing-only filters never remove an owned season');
 assert.deepEqual(cards([local],{today:'2016-03-17'}).map(g=>g.season),[1]);
 const after=cards([{...local,files:[...local.files,{id:'s2e7',season:2,episode:7}]}]);
 assert.equal(after[1].id,result[1].id);assert.equal(after[1].missing,false);assert.deepEqual(after[1].files.map(f=>f.id),['s2e7']);assert.equal(after[2].missing,true);
 assert.equal(seasonPlayback(local,local.files,{s1e8:{rank:1,position:1795,duration:1800}}).next,undefined);
});
test('season ownership spans folders, skips duplicates, and never guesses the season of an unnumbered file',()=>{
 const g=(id,n)=>({id,kind:'series',files:[{id:id+'file',season:n}]}),a=g('a',1),b=g('b',2),x=g('x',null),art={a:{tmdbId:87},b:{tmdbId:87},x:{tmdbId:87},elsewhere:{media:'movie',tmdbId:87}};
 const remote={...g('remote',0),missing:true,art:{tmdbId:87}},dates=()=>[1,2,3].map(number=>({number,airDate:'2005-05-01'}));
 const make=(list,all)=>collectionSeasonCards(list,art,dates,{includeMissingSeasons:true,today:'2005-05-02',owned:ownedSeasonIndex(all,art)});
 assert.deepEqual(make([a],[a,b]).map(v=>[v.season,v.missing]),[[1,false],[3,true]]);
 assert.deepEqual(make([a,b,remote],[a,b]).filter(s=>s.missing).map(s=>s.season),[3]);
 assert.deepEqual(make([a,x],[a,b,x]).map(v=>v.season),[1,'other']);
 assert.deepEqual(make([a],[a,g('elsewhere',2)]).map(v=>v.season),[1,2,3]);
 assert.deepEqual(make([x],[x]).map(v=>v.season),['other']);assert.deepEqual(seasonShows([g('elsewhere',1)],art),[]);
 for(const scope of ['scripted','noTalk','all'])assert.equal(seasonTypeAllowed({type:'Miniseries',talk:false},scope),true);
 assert.equal(seasonTypeAllowed({type:'Reality'},'scripted'),false);assert.equal(seasonTypeAllowed({type:'Reality'},'noTalk'),true);assert.equal(seasonTypeAllowed({type:'Talk Show',talk:true},'noTalk'),false);
});

test('the S1 finale keeps S2E1 as Up Next on Home and in either season until two minutes of playback',()=>{
 const finale={id:'fin',season:1,episode:13},premiere={id:'next',season:2,episode:1};
 const show={kind:'series',files:[premiere,finale,{id:'later',season:2,episode:2}]};
 const positions={fin:{rank:1,position:1795,duration:1800}};
 assert.equal(seasonPlayback(show,[finale],positions).next.id,'next');
 assert.equal(seasonPlayback(show,[premiere],positions).here.nextUp,true);
 positions.next={rank:0,position:10,duration:1800};assert.equal(seasonPlayback(show,[finale],positions).next.id,'next');
 assert.equal(seasonPlayback(show,[premiere],positions).here.nextUp,true);
 positions.next={rank:0,position:120,duration:1800,inProgress:true};
 assert.equal(seasonPlayback(show,[premiere],positions).here.inProgress,true);
 assert.ok(!seasonPlayback(show,[finale],positions).next);
 assert.ok(!seasonPlayback({...show,files:[finale]},[finale],{fin:positions.fin}).next);
});
test('missing seasons respect release filters, skip specials, and keep the show if season metadata is unavailable',()=>{
 const g={id:'missing',kind:'series',missing:true,title:'Missing',art:{tmdbId:9,releaseDate:'2018-01-01'}};
 const seasons=[{number:0,airDate:'2018-01-01'},{number:1,airDate:'2018-12-01'},{number:2,airDate:'2090-01-01'},{number:3,airDate:null}];
 const split=(rows,on)=>collectionSeasonCards([g],{},()=>rows,{releasedOnly:on,today:'2025-01-01'});
 assert.deepEqual(split(seasons,true).map(g=>g.season),[1]);assert.deepEqual(split(seasons,false).map(g=>g.season),[1,2,3]);
 assert.deepEqual(split(seasons.slice(2),true),[]);assert.equal(split(null,true)[0],g);assert.equal(split([],true)[0],g);
 assert.deepEqual(seasonShows([g],{}),[9]);
});

test('season dates reuse type and owned-credit requests, restrict IDs to the open collection and share in-flight work',async()=>{
 const store=new Map(),calls=[],art={metadata:{local:{media:'tv',tmdbId:13}},api:async(route,p)=>{
  calls.push(route);await tick();const id=Number(route.split('/')[1]);return {id,type:'Scripted',production_companies:[],aggregate_credits:{cast:[]},seasons:[{season_number:1,air_date:'2001-05-01'},{season_number:2,air_date:'2001-02-30'}]};
 }};
 const s=new CollectionSources((k,d)=>store.get(k)??d,(k,v)=>store.set(k,v),art,null);
 const files=[{kind:'series',groupId:'local'}],hand={id:'c',members:['local']},linked={id:'l',members:[],source:{type:'studio',tmdbId:12,name:'Studio'}};
 store.set('collectionTV.studio.12',{shows:[{tmdbId:33},{tmdbId:44}]});
 const [local,batch]=await Promise.all([s.fetchLocal(13),s.seasonDates(hand,files,[13,999])]);assert.equal(local,true);assert.deepEqual(Object.keys(batch.rows),['13']);assert.deepEqual(calls,['tv/13']);
 assert.equal(batch.rows[13].seasons[1].airDate,null);assert.deepEqual(batch.rows[13].tvType,{type:'Scripted',talk:false});
 assert.deepEqual(Object.keys((await s.seasonDates(null,files,[13,33,999])).rows),['13'],'TV Shows checks only series matched on disk');assert.equal(calls.length,1);
 await Promise.all([s.fetchType(33),s.seasonDates(linked,files,[33,33,44])]);assert.deepEqual(calls.sort(),['tv/13','tv/33','tv/44']);
 const s2=new CollectionSources((k,d)=>store.get(k)??d,(k,v)=>store.set(k,v),art,null);
 assert.deepEqual((await s2.seasonDates(linked,files,[33])).rows[33].seasons[0],{number:1,airDate:'2001-05-01'});assert.equal(calls.length,3);
 for(const v of [[],[0],['1'],Array(9).fill(1)])assert.equal(validSeasonIds(v),false);
});
test('stale season dates remain usable offline and failed lookups are backed off',async()=>{
 let now=100,calls=0;const store=new Map(),s=new CollectionSeasons((k,d)=>store.get(k)??d,(k,v)=>store.set(k,v),()=>now);
 s.remember(7,{id:7,seasons:[{season_number:2,air_date:null},{season_number:2,air_date:'2009-01-15'},{season_number:-1,air_date:null}]});
 s.remember(7,{id:88,seasons:[]});now+=8*86400000;
 const load=async()=>{calls++;throw Error('Offline');};const r=await s.batch([7],load);assert.equal(r.rows[7].stale,true);assert.deepEqual(r.rows[7].seasons,[{number:2,airDate:'2009-01-15'}]);await s.batch([7],load);assert.equal(calls,1);
});
test('pre-upgrade season dates can use an existing TV classification without a new request',async()=>{
 const now=16000,data=new Map([['collectionSeasons.7',{saved:now,seasons:[{number:1,airDate:'2009-03-01'}]}],['collectionTVType.7',{type:'Talk Show',talk:true,saved:now}]]);
 const s=new CollectionSeasons((k,d)=>data.get(k)??d,(k,v)=>data.set(k,v),()=>now);
 let lookups=0;const r=await s.batch([7],async()=>{lookups++;});assert.equal(lookups,0);assert.equal(r.rows[7].tvType.talk,true);assert.equal(r.rows[7].stale,false);
});
test('browser loads seasons in bounded batches only while enabled and ignores a canceled shelf',async()=>{
 const calls=[],tickets=[];let paints=0;
 const l=createSeasonLoader((s,ids,signal)=>{calls.push([s,ids,signal]);return new Promise(resolve=>tickets.push(resolve));},()=>paints++,()=>50);
 const ids=Array.from({length:10},(_,i)=>i+1),response=ids=>({rows:Object.fromEntries(ids.map(id=>[id,{seasons:[],expires:1000}]))});
 l.set(null,ids);assert.equal(calls.length,0);l.set('c',ids);assert.equal(calls[0][1].length,8);
 tickets.shift()(response(ids.slice(0,8)));await tick();assert.deepEqual(calls[1][1],[9,10]);
 l.set(null);assert.equal(calls[1][2].aborted,true);tickets.shift()(response([9,10]));await tick();assert.equal(l.read(9),null);
 l.set('other',[2,9]);assert.deepEqual(calls[2][1],[9]);tickets.shift()(response([9]));await tick();assert.deepEqual(l.read(9),[]);assert.equal(paints,2);
});
test('collection season display defaults off and can be saved or cleared without changing the other view defaults',()=>{
 const base=readBrowseDefaults();assert.ok(!base.splitCollectionSeasons);
 const saved=updateBrowseDefaults(base,{views:{},splitCollectionSeasons:true});
 assert.equal(readBrowseDefaults(saved).splitCollectionSeasons,true);assert.deepEqual(readBrowseDefaults(saved).views,base.views);
 assert.equal(updateBrowseDefaults(saved,{views:{}}).splitCollectionSeasons,true);
 assert.ok(!readBrowseDefaults(updateBrowseDefaults(saved,{views:{},splitCollectionSeasons:false})).splitCollectionSeasons);
 assert.throws(()=>updateBrowseDefaults(saved,{views:{},splitCollectionSeasons:'yes'}));
 const tv=updateBrowseDefaults(base,{views:{},splitSeriesSeasons:true,showMissingSeriesSeasons:true});assert.ok(!tv.splitCollectionSeasons);
 const next=updateBrowseDefaults(tv,{views:{},splitCollectionSeasons:true});assert.equal(next.showMissingSeriesSeasons,true);assert.equal(next.splitSeriesSeasons,true);
 const cleared=updateBrowseDefaults(next,{views:{},splitSeriesSeasons:false});assert.equal(cleared.splitCollectionSeasons,true);assert.ok(!cleared.splitSeriesSeasons);
 for(const key of ['splitSeriesSeasons','showMissingSeriesSeasons'])assert.throws(()=>updateBrowseDefaults(base,{views:{},[key]:'true'}));
});
