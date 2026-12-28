import test from 'node:test';
import assert from 'node:assert/strict';
import {Profiles} from '../app/profiles.mjs';
import {viewingLog,statistics} from '../app/viewing.mjs';
import {insights} from '../app/library-insights.mjs';
import {finishLabel} from '../app/public/statistics.js';
import {offlineTiming} from '../app/public/playback-time.js';
import {DualTV} from '../app/dual-tv.mjs';

const movie={id:'film',groupId:'m',kind:'movie',title:'A film',year:2005,duration:7200,path:'C:\\Film.mkv'};
const episode={id:'ep1',groupId:'show',kind:'series',title:'A show',season:1,episode:1,duration:2700,path:'C:\\TV\\ep1.mkv'};
const next={...episode,id:'ep2',episode:2,path:'C:\\TV\\ep2.mkv'};
const files=[movie,episode,next];
const groups=[{...movie,id:'m',files:[movie]},{...episode,id:'show',files:[episode,next]}];
const at=(date,time)=>new Date(date+'T'+time).getTime();
function fixture(t,date='2027-01-05',start='18:00:00'){
 t.mock.timers.enable({apis:['Date'],now:at(date,start)});
 const db=new Map(),get=(k,d)=>structuredClone(db.get(k)??d),put=(k,v)=>db.set(k,structuredClone(v));
 function load(){
  const profiles=new Profiles(get,put,files),p=profiles.get();
  profiles.sample=viewingLog(()=>profiles.save());
  const report=(year=0,month=0)=>statistics(p,groups,{},()=>null,year,month);
  const update=(file,pos,stop=false,ended=false)=>profiles.recordBrowserPlayback(p,file,pos,file.duration,ended,stop);
  function watch(file,from,to){
   update(file,from);
   let pos=from;
   while(pos<to){
    const step=Math.min(to-pos,15);
    t.mock.timers.tick(step*1000);
    pos+=step;
    update(file,pos,pos===to,pos===file.duration);
   }
  }
  return {profiles,p,report,update,watch,restart:load,db};
 }
 return load();
}

test('Jan 5 shows 27 movie minutes plus 45 minutes of TV, with a single movie finish on Jan 6',t=>{
 let f=fixture(t);
 f.watch(movie,0,27*60);
 f.watch(episode,0,45*60);
 let s=f.report();
 const date='2027-01-05';
 assert.equal(s.calendar[date],72*60);
 assert.deepEqual(s.types,{movie:1620,series:2700});
 assert.deepEqual(s.daily[date].map(r=>[r.id,r.seconds,finishLabel(r,date)]),[
  ['show',2700,'Episode finished · 19:12'],['m',1620,'In progress']
 ]);
 assert.deepEqual(s.diary.playback.map(r=>r.id),['show']);
 assert.equal(s.rankings.titles.length,1);
 t.mock.timers.setTime(at('2027-01-06','20:00:00'));
 f=f.restart();
 f.watch(movie,1620,7200);
 s=f.report();
 assert.deepEqual(s.calendar,{[date]:4320,'2027-01-06':5580});
 assert.equal(s.types.movie,7200);
 assert.equal(s.diary.estimated,0);
 const plays=s.diary.playback.filter(r=>r.kind==='movie');
 assert.equal(plays.length,1);
 assert.equal(plays[0].date,'2027-01-06');
 assert.equal(plays[0].rewatch,false);
 assert.equal(finishLabel(s.daily[date][1],date),'Finished · 6 Jan 2027 · 21:33');
 assert.equal(finishLabel(s.daily['2027-01-06'][0],'2027-01-06'),'Finished · 21:33');
 f.profiles.removeViewing(f.p,plays[0].key);
 assert.deepEqual(f.restart().report().calendar,{[date]:2700});
});

test('a sample crossing local midnight splits at the month boundary, independent of the log period',t=>{
 const f=fixture(t,'2027-01-31','23:59:53');
 f.watch(movie,7170,7200);
 const jan=f.report(2027,1),feb=f.report(2027,2);
 assert.deepEqual(jan.calendar,{'2027-01-31':7});
 assert.deepEqual(feb.calendar,{'2027-02-01':23});
 assert.equal(jan.count,0);
 assert.equal(feb.count,1);
 assert.deepEqual(jan.periods,['2027-02','2027-01']);
 assert.equal(f.report().types.movie,30);
});

test('TV episodes share one show row and individual finish times, including watched episodes',t=>{
 const f=fixture(t);
 f.profiles.setWatched(f.p,'show',true,files);
 f.watch(episode,0,2700);
 f.update(episode,2700,true,true);
 f.watch(next,0,2700);
 const s=f.restart().report(),date='2027-01-05';
 assert.equal(s.daily[date].length,1);
 const [row]=s.daily[date];
 assert.equal(row.seconds,5400);
 assert.equal(finishLabel(row,date),'2 episodes finished · 18:45, 19:30');
 assert.equal(s.diary.playback.length,1);
});

test('desktop ticks count once, ignoring pauses, seeks, stale sessions and the final shared position',t=>{
 const f=fixture(t);
 function track(file){
  const rank=f.profiles.started(f.p,file,0);
  const tick=(pos,ended=false)=>f.profiles.nativeProgress(f.p,file,rank,pos,file.duration,ended);
  tick(0);
  for(const pos of [10,10,1900,1910]){
   t.mock.timers.tick(10000);tick(pos);
  }
  t.mock.timers.tick(75000);tick(2030);
  t.mock.timers.tick(5000);tick(2035);
  f.profiles.settle({readable:true,positions:{[file.id]:{position:2035,duration:file.duration,historyPath:file.path}}},files,{});
  tick(file.duration,true);
 }
 track(movie);track(episode);
 const s=f.report();
 assert.deepEqual(s.types,{movie:25,series:25});
 assert.equal(s.calendar['2027-01-05'],50);
 assert.deepEqual(s.diary.playback.map(r=>r.id),['show']);
});

test('a seek straight to the end cannot add the entire running time to daily activity',t=>{
 const f=fixture(t);
 f.update(movie,0);
 t.mock.timers.tick(5000);
 f.update(movie,7195,true);
 assert.equal(f.report().types.movie,0);
 assert.equal(f.report().diary.estimated,0);
});

test('Dual TV times simultaneous rooms independently and the last report only once',t=>{
 const f=fixture(t);
 const tv=new DualTV({profiles:f.profiles,notify:()=>{}});
 const open=(room,item)=>{
  tv.slots.set(room,{ticket:room,item,profile:f.p,started:true});
  const send=(position,ended=false)=>tv.receive({room,ticket:room,position,duration:item.duration,ended,event:ended?'closed':'progress'});
  send(item.duration-15);
  return send;
 };
 const a=open('local',movie),b=open('remote',episode);
 for(let i=12;i>=0;i-=3){
  t.mock.timers.tick(3000);
  a(movie.duration-i,!i);b(episode.duration-i,!i);
 }
 b(episode.duration,true);
 assert.deepEqual(f.report().types,{movie:15,series:15});
 assert.equal(f.report().daily['2027-01-05'].length,2);
});

test('offline totals survive checkpoint replacement, midnight, sync retries and a storage failure',t=>{
 const f=fixture(t,'2027-01-31','23:59:45'),play={};
 function report(position,ended=false){
  return {id:movie.id,at:Date.now(),position,duration:7200,ended,stopped:ended,movieRun:1,timing:offlineTiming(play,position)};
 }
 const sync=row=>f.profiles.syncOffline(f.p,[row],files);
 report(7170);
 t.mock.timers.tick(10000);
 const part=report(7180);
 assert.deepEqual(sync(part),['saved']);
 t.mock.timers.tick(10000);report(7190);
 t.mock.timers.tick(10000);
 const end=report(7200,true);
 const put=f.profiles.put;
 f.profiles.put=()=>{throw Error('failed save');};
 assert.throws(()=>sync(end),/failed save/);
 assert.deepEqual(f.report().calendar,{'2027-01-31':10});
 f.profiles.put=put;
 assert.deepEqual(sync(end),['saved']);
 assert.deepEqual(sync(end),['duplicate']);
 assert.deepEqual(f.restart().report().calendar,{'2027-01-31':15,'2027-02-01':15});
});

test('a rewatch contributes only its own measured time, and removal leaves the first play intact',t=>{
 const f=fixture(t);
 f.watch(movie,0,7200);
 f.watch(movie,0,60);
 let s=f.report();
 assert.equal(s.types.movie,7260);
 assert.equal(s.diary.playback.length,1);
 f.watch(movie,60,7200);
 s=f.report();
 assert.equal(s.types.movie,14400);
 assert.equal(s.daily['2027-01-05'].length,1);
 assert.deepEqual(s.diary.playback.map(e=>e.rewatch),[false,true]);
 f.profiles.removeViewing(f.p,s.diary.playback[1].key);
 assert.equal(f.report().types.movie,7200);
});

test('the 2026 diary fills gaps, with measured overlaps taking precedence and no guessed finish time',async t=>{
 const f=fixture(t);
 const row={title:movie.title,year:movie.year,runtime:7200};
 const diary=['2025-12-25','2026-01-01','2026-01-02','2027-01-01'].map(date=>({...row,date}));
 const api=insights({profiles:f.profiles,get:key=>key==='letterboxdDiary.main'?{entries:diary}:null,groups:()=>groups,
  art:{metadata:{}},info:{cached:()=>null},diaryYear:2026});
 f.p.viewingDays={'2026-01-01':{m:{title:movie.title,kind:'movie',seconds:4900,completed:true}}};
 f.watch(movie,0,7200);
 const s=await api('statistics',{year:0},f.p);
 assert.deepEqual(s.calendar,{'2026-01-01':4900,'2026-01-02':7200,'2027-01-05':7200});
 assert.equal(s.diary.estimated,7200);
 assert.equal(s.diary.playback[0].rewatch,true);
 const day='2026-01-02';
 assert.equal(finishLabel(s.daily[day][0],day),'Finished');
 assert.equal(s.daily[day][0].estimated,7200);
});
