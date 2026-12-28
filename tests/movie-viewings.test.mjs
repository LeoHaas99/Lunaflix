import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {connect} from 'node:net';
import {Profiles} from '../app/profiles.mjs';
import {DualTV} from '../app/dual-tv.mjs';
import {playbackTracks} from '../app/player.mjs';
import {insights} from '../app/library-insights.mjs';
import {statistics,viewingLog} from '../app/viewing.mjs';
import {filterLog,logEntries} from '../app/public/diary.js';
import {localAirDate} from '../app/public/collection-seasons.js';

const movie={kind:'movie',id:'f',groupId:'film',title:'Story',year:1997,path:'C:\\Movies\\Story.mkv',duration:3600};
const cut={...movie,id:'c',groupId:'cut'};
const remake={...movie,id:'r',groupId:'remake',year:2019};
const files=[movie,cut,remake];
const groups=files.map(f=>({id:f.groupId,title:f.title,kind:f.kind,files:[f],year:f.year,directors:['Director']}));
const metadata={film:{tmdbId:11},cut:{tmdbId:11},remake:{tmdbId:12}};
const imported={date:'2020-01-04',title:'Another name',year:1997,tmdbId:11,runtime:3600,rating:4};
function fixture(diary=[]){
 const db=new Map(),get=(k,v)=>structuredClone(db.get(k)??v),put=(k,v)=>db.set(k,structuredClone(v));
 put('letterboxdDiary.main',{entries:diary});
 const restart=()=>{
  const profiles=new Profiles(get,put,files,metadata),p=profiles.get();
  profiles.sample=viewingLog(()=>profiles.save());
  const api=insights({profiles,get,groups:()=>groups,art:{metadata},info:{cached:()=>({cast:['Actor']})}});
  const report=(year=0,month=0)=>api('statistics',{year,month},p);
  const remove=(key,viewer=p)=>api('statistics-remove',{key},viewer);
  const progress=(position,ended=false,stopped=false,file=movie)=>profiles.recordBrowserPlayback(p,file,position,3600,ended,stopped);
  return {get,put,p,profiles,api,report,remove,progress,restart};
 };
 return restart();
}
const rows=async f=>logEntries((await f.report()).diary);

test('finishing a movie removes only that viewer’s matching watchlist entry before the watched prompt',async()=>{
 const f=fixture(),other=f.profiles.get(f.profiles.add('Other').id);
 const tv={key:'tv:11',media:'tv',tmdbId:11};
 const missing={key:'movie:11',media:'movie',tmdbId:11,missingWhenSaved:true};
 f.p.watchlist=[missing,tv];
 await f.api('watchlist',{id:remake.groupId},f.p);
 await f.api('watchlist',{id:movie.groupId},other);
 const original=structuredClone(f.p.watchlist);
 f.progress(1500,false,true);
 f.progress(3550); // A heartbeat during credits is not a finish.
 assert.deepEqual(f.p.watchlist,original);
 f.progress(3550,false,true);
 assert.deepEqual(f.p.watchlist,[original[0],tv]);
 assert.equal(other.watchlist.length,1);
 f.profiles.acknowledge(f.p,f.p.prompts[0].key,false,files);
 assert.deepEqual(f.restart().p.watchlist,[original[0],tv]);
 await f.api('watchlist',{id:movie.groupId},f.p);
 f.progress(3550,false,true); // A duplicate stop must preserve the new save.
 assert.equal(f.p.watchlist.length,3);
 f.progress(3600,true,true,cut);
 assert.deepEqual(f.p.watchlist,[original[0],tv]);
});

test('marking a movie watched by title or file clears a local save, while TV and unwatched marks leave it alone',()=>{
 const {profiles,p,restart}=fixture();
 const ep={id:'ep',groupId:'show',kind:'series',title:'Show'};
 const local={key:'local:film',media:'movie',groupId:'film'};
 const show={key:'local:show',media:'tv',groupId:'show'};
 p.watchlist=[local,show];
 profiles.setWatched(p,movie.groupId,false,files);
 profiles.setWatched(p,ep.groupId,true,[ep]);
 profiles.recordBrowserPlayback(p,ep,1800,1800,true,true);
 assert.deepEqual(p.watchlist,[local,show]);
 profiles.setWatched(p,movie.groupId,true,files);
 assert.deepEqual(restart().p.watchlist,[show]);
 p.watchlist=[local,show];
 profiles.setWatched(p,movie.id,true,files);
 assert.deepEqual(p.watchlist,[show]);
 assert.deepEqual(p.moviePlays,[]);
 p.watchlist=[local,show];
 profiles.recordBrowserPlayback(p,movie,3600,3600,true,true);
 assert.deepEqual(p.watchlist,[show]);
 assert.deepEqual(p.prompts,[]);
});

test('offline finishes and watched marks update the watchlist atomically and preserve newer saves',()=>{
 const f=fixture(),at=Date.now()-10000;
 const saved={key:'movie:11',media:'movie',tmdbId:11,saved:at+1};
 f.p.watchlist=[saved,{key:'movie:12',media:'movie',tmdbId:12,saved:at-1}];
 const sync=()=>f.profiles.syncOffline(f.p,[
  {id:movie.id,at,position:3600,duration:3600,ended:true},
  {id:remake.id,at:at+1,watched:true}
 ],files);
 f.profiles.put=()=>{throw Error('failed');};
 assert.throws(sync,/failed/);
 assert.equal(f.p.watchlist.length,2);
 f.profiles.put=f.put;
 assert.deepEqual(sync(),['saved','saved']);
 assert.deepEqual(f.restart().p.watchlist,[saved]);
 f.profiles.syncOffline(f.p,[{id:cut.id,at:at+2,position:3600,duration:3600,ended:true}],files);
 assert.deepEqual(f.p.watchlist,[]);
});

test('only a finish logs a movie, and the same-day replay is separate even after restarts and repeated stop reports',async()=>{
 let f=fixture();
 f.progress(20);f.progress(1700,false,true);
 assert.deepEqual(await rows(f),[]);
 f=f.restart();
 assert.equal(f.profiles.startTime(f.p,movie.id,{}),1700);
 f.progress(1700);f.progress(3500); // a heartbeat in the credits
 assert.deepEqual(await rows(f),[]);
 f.progress(3600,true);f.progress(3600,true,true);f.progress(3600,false,true);
 assert.equal((await rows(f)).length,1);
 f=f.restart();
 f.progress(0);f.progress(1300,false,true);
 assert.equal((await rows(f)).length,1);
 f.progress(1300);f.progress(3450,false,true); // a real exit during credits
 f.progress(3450,false,true);
 const {diary,count,types}=await f.report();
 assert.equal(count,1);
 assert.equal(types.movie,7200);
 assert.deepEqual(diary.playback.map(e=>e.rewatch),[false,true]);
 assert.equal(new Set(diary.playback.map(e=>e.key)).size,2);
 assert.equal(filterLog(logEntries(diary),'','rewatch','newest').length,1);
});

test('all-time Letterboxd matches work across editions and periods, without mixing remakes or viewers',async()=>{
 const f=fixture([imported]);
 f.progress(3600,true,true,cut);
 f.progress(3600,true,true,remake);
 const {diary}=await f.report(new Date().getFullYear());
 assert.equal(diary.entries.length,0);
 assert.deepEqual(diary.playback.map(e=>e.rewatch),[true,false]);
 const other=f.profiles.get(f.profiles.add('Other').id);
 f.profiles.recordBrowserPlayback(other,movie,3600,3600,true,true);
 assert.equal((await f.api('statistics',{year:0},other)).diary.playback[0].rewatch,false);
 assert.deepEqual(f.get('letterboxdDiary.main').entries,[imported]);
});

test('a manual watched flag counts as prior history but answering the prompt cannot relabel the first watch',async()=>{
 const f=fixture();
 f.profiles.setWatched(f.p,movie.groupId,true,files);
 assert.deepEqual(await rows(f),[]);
 f.progress(3600,true,true);
 f.progress(3600,true,true,remake);
 f.profiles.acknowledge(f.p,f.p.prompts[0].key,true,files);
 assert.deepEqual((await f.report()).diary.playback.map(e=>e.rewatch),[true,false]);
});

test('two offline finishes survive a sync batch, retries, and a failed write without counting resumes',async()=>{
 const f=fixture();
 const at=new Date(2023,10,30,22).getTime();
 const end={id:movie.id,at,movieRun:1,position:3600,duration:3600,ended:true,stopped:false};
 const changes=[{...end,at:at-1000,position:600,ended:false,stopped:true},end,
  {...end,movieRun:2,at:at+3600000},{...end,movieRun:3,at:at+86400000}];
 const sync=()=>f.profiles.syncOffline(f.p,changes,files);
 f.profiles.put=()=>{throw Error('failed');};
 assert.throws(sync,/failed/);
 assert.deepEqual(await rows(f),[]);
 f.profiles.put=f.put;
 assert.deepEqual(sync(),Array(4).fill('saved'));
 sync();
 const report=await f.restart().report();
 assert.deepEqual(report.calendar,{'2023-11-30':7200,'2023-12-01':3600});
 assert.deepEqual(report.diary.playback.map(e=>e.rewatch),[false,true,true]);
 assert.equal((await f.report(2023,12)).diary.playback[0].rewatch,true);
 assert.deepEqual(logEntries(report.diary).map(e=>e.at),changes.slice(1).map(e=>e.at).reverse());
});

test('Dual TV resumes the same movie and logs each finish once, even if a closed ticket reports again',async()=>{
 const f=fixture([imported]);
 const tv=new DualTV({profiles:f.profiles,notify:()=>{}});
 const play=(ticket,position)=>{
  const item={...movie,sample:true};
  tv.slots.set('local',{ticket,item,profile:f.p,started:true});
  const send=(event,position,ended=false)=>tv.receive({event,room:'local',ticket,position,duration:3600,ended});
  send('progress',position);
  return send;
 };
 const first=play('open',0);
 first('closed',1250);
 const resume=play('resume',1250);
 first('closed',3600,true);
 resume('progress',3599);
 assert.equal((await rows(f)).length,1);
 resume('closed',3600,true);
 resume('closed',3600,true);
 play('again',0)('closed',3560);
 assert.deepEqual((await f.report()).diary.playback.map(e=>e.rewatch),[true,true]);
});

test('the desktop receiver attributes EOF once even when the shared player history resets or repeats',async()=>{
 const f=fixture();
 await f.api('watchlist',{id:movie.groupId},f.p);
 const settle=position=>f.profiles.settle({readable:true,positions:{f:{position,duration:3600,historyPath:movie.path}}},files,{});
 const start=(position,before)=>f.profiles.started(f.p,movie,position,{position:before,historyPath:movie.path});
 const old=start(0,0);
 settle(1400);
 start(1400,1400);
 f.profiles.nativeProgress(f.p,movie,old,3600,3600,true);
 settle(2300);
 assert.deepEqual(await rows(f),[]);
 assert.equal(f.p.watchlist.length,1);
 start(2300,2300);settle(3500);
 assert.deepEqual(f.p.watchlist,[]);
 start(0,3500);settle(3500); // same other player's record, no evidence of playback
 const rank=start(0,3500);
 f.profiles.nativeProgress(f.p,movie,rank,3500,3600,false);
 settle(3500);
 const next=start(0,3500);
 if(process.platform==='win32'){
  const tracks=playbackTracks(f.profiles,f.p,movie,next);
  const socket=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+tracks.split('-').at(-1));
  await once(socket,'connect');
  socket.end('tick:3594:3600\nended:3600:3600\nended:3600:3600\n');
  await once(socket,'close');
 }else f.profiles.nativeProgress(f.p,movie,next,3600,3600,true);
 settle(0);settle(0);
 assert.deepEqual((await f.report()).diary.playback.map(e=>e.rewatch),[false,true,true]);
 assert.equal(f.profiles.startTime(f.p,movie.id,{}),0);
});

test('upgrading preserves incomplete resume points without carrying partial days into a later finish',async()=>{
 const f=fixture(),before=f.get('viewerProfiles.v1'),p=before.people[0];
 delete p.moviePlays;
 const updated=new Date(2023,4,6,12).getTime();
 p.positions={f:{position:1710,duration:3600,updated},r:{position:3550,duration:3600,updated}};
 p.viewingDays={'2023-05-06':{film:{kind:'movie',title:movie.title,seconds:600},remake:{kind:'movie',title:remake.title,seconds:3400}}};
 f.put('viewerProfiles.v1',before);
 const restored=f.restart();
 assert.deepEqual(restored.p.positions,p.positions);
 assert.deepEqual((await rows(restored)).map(e=>e.id),['remake']);
 restored.progress(3600,true);
 restored.progress(3600,true,true,remake);
 assert.deepEqual((await restored.restart().report()).diary.playback.map(e=>e.rewatch),[undefined,false,true]);
});

test('removing exactly one viewing recalculates later rewatches, periods and rankings without altering playback',async()=>{
 const f=fixture();
 f.progress(3600,true);f.progress(5);f.progress(3600,true);
 f.progress(3600,true,true,remake);
 const {diary,rankings}=await f.report();
 assert.deepEqual(rankings.actors,[['Actor',10800]]);
 const [first,second,third]=diary.playback;
 const other=f.profiles.get(f.profiles.add('Other').id);
 await assert.rejects(f.remove(first.key,other));
 await assert.rejects(f.remove(undefined));
 const before=structuredClone(f.p);
 f.profiles.put=()=>{throw Error('disk full');};
 await assert.rejects(f.remove(first.key),/disk full/);
 assert.deepEqual(f.p,before);
 f.profiles.put=f.put;
 await f.remove(first.key);
 await assert.rejects(f.remove(first.key));
 const fresh=f.restart(),result=await fresh.report();
 assert.equal(result.diary.playback.find(e=>e.key===second.key).rewatch,false);
 assert.equal(result.types.movie,7200);
 assert.deepEqual(fresh.p.positions,before.positions);
 assert.deepEqual(fresh.p.states,before.states);
 await fresh.remove(third.key);
 assert.deepEqual((await fresh.report()).rankings.actors,[]);
 await fresh.remove(second.key);
 assert.deepEqual((await fresh.report()).periods,[]);
 fresh.progress(60);fresh.progress(3600,true);
 assert.equal((await rows(fresh))[0].rewatch,false);
});

test('diary and live viewings on one day stay independent, including identical imported rows and legacy overlaps',async()=>{
 const row={...imported,date:localAirDate(),rewatch:true};
 const f=fixture([row,row]);
 f.p.viewingDays={[row.date]:{film:{kind:'movie',title:movie.title,seconds:3400}}};
 f.progress(3600,true);
 const result=await f.report();
 assert.equal(result.types.movie,10600);
 const [a,b]=result.diary.entries;
 assert.equal(result.diary.playback[0].rewatch,true);
 assert.notEqual(a.key,b.key);
 await f.remove(a.key);
 const remaining=await f.restart().report();
 assert.equal(remaining.types.movie,7200);
 assert.equal(remaining.diary.entries[0].key,b.key);
 assert.equal(remaining.diary.overlaps,0);
 await f.remove(b.key);
 assert.equal((await rows(f))[0].rewatch,false);
 assert.deepEqual(f.get('letterboxdDiary.main').entries,[row,row]);
});

test('a future diary date cannot establish an earlier rewatch',()=>{
 const p={states:{},moviePlays:[{key:'watch',date:'2020-01-01',at:1,id:'film',duration:3600,watched:false}]};
 const s=statistics(p,groups,metadata,()=>null,2020,1,[{...imported,id:'film'}]);
 assert.equal(s.diary.playback[0].rewatch,false);
});
