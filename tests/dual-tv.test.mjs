import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {DualTV,dualHost} from '../app/dual-tv.mjs';
import {ProfilePlayback} from '../app/profile-playback.mjs';

test('Windows rejects a primary, missing or SDR output and reserves the Moonlight keys',{skip:process.platform!=='win32'},t=>{
 const dir=mkdtempSync(join(tmpdir(),'lunaflix-dual-'));
 const exe=join(dir,'DualChecks.exe');
 t.after(()=>{rmSync(exe,{force:true});rmdirSync(dir);});
 const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const options={cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,timeout:20000};
 execFileSync(csc,['/nologo','/codepage:65001','/main:DualChecks','/out:'+exe,
  '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.Management.dll',
  ...['DualSunshine','DualScreens','DualDisplay','DualAudio','DualPlayer','DualMpcProfile','BlackScreenInput','SunshineStream']
    .map(name=>join('native',name+'.cs')),join('tests','DualChecks.cs')],options);
 execFileSync(exe,[],options);
});

function setup(){
 const sent=[],closed=[],records=[];
 let receive,exit;
 const tv=new DualTV({
  running:async()=>false,cache:()=>({}),
  settings:()=>({player:'installed-mpc-be64.exe',ffmpeg:'installed-ffmpeg.exe'}),
  profiles:{
   startTime:p=>p.resume,
   recordBrowserPlayback(p,item,pos,duration,ended,stopped){
    p.positions[item.id]={rank:records.length+1};
    records.push([p.id,item.id,pos,duration,ended,stopped]);
   }
  },
  notify:(...args)=>closed.push(args),
  host:(read,finish)=>{receive=read;exit=finish;return msg=>sent.push(msg);}
 });
 return {tv,sent,closed,records,
  start:async()=>{await tv.enable();receive({event:'ready'});},
  send:m=>receive(m),exit:()=>exit(),
  connection:connected=>receive({event:'connection',connected}),
  event:(index,event,props={})=>receive({...sent[index],event,duration:4200,position:32,...props})};
}
const local={launcher:'desktop'};
const movie={id:'a',path:'movie.mkv'};
const other={id:'b',path:'other.mkv'};
const viewer=(id,resume=0)=>({id,resume,positions:{}});
test('Dual TV starts off, refuses a missing host or an active MPC-BE player and never silently falls back',async()=>{
 const {tv,send,exit}=setup();
 assert.equal(tv.status().state,'off');
 assert.throws(()=>dualHost('missing-dual-components'),/optional/);
 tv.running=async()=>true;
 await assert.rejects(tv.enable(),/MPC-BE/);
 tv.running=async()=>false;
 await tv.enable();
 assert.equal(tv.status().state,'starting');
 assert.throws(()=>tv.play(viewer('1'),movie,local),/unavailable/);
 await assert.rejects(tv.enable(),/already/);
 send({event:'failed',error:'No separate speakers'});
 exit();
 assert.equal(tv.status().state,'off');
 assert.equal(tv.status().error,'No separate speakers');
 assert.throws(()=>tv.play(viewer('2'),movie,{launcher:'moonlight'}),/unavailable/);
 const normal=new ProfilePlayback({}, {}, {settings:()=>({dualActive:true})});
 await assert.rejects(normal.start({},movie),/Dual TV/);
});
test('Dual TV pins Moonlight to its current session and saves simultaneous views separately',async()=>{
 const {tv,start,sent,send,event,closed,records,exit,connection}=setup();
 await start();
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 assert.ok(remote.roomKey);assert.equal(tv.status().key,undefined);
 assert.throws(()=>tv.play(viewer('2'),movie,remote),/Reconnect/);
 connection(true);
 assert.throws(()=>tv.play(viewer('2'),movie,{...remote,roomKey:'wrong'}),/Reconnect/);
 assert.throws(()=>tv.play(viewer('2'),movie,{launcher:'tv'}),/Start/);
 assert.throws(()=>tv.play(viewer('2'),movie,{...local,roomKey:remote.roomKey}),/Start/);
 const a=viewer('1',321.4),b=viewer('2',219);
 const one=tv.play(a,movie,{...local,player:'wrong.exe'});
 assert.throws(()=>tv.play(a,movie,remote),/profile/);
 const two=tv.play(b,movie,{...remote,fromStart:true,tvText:'extra'});
 assert.ok(sent.slice(1).every(s=>s.player==='installed-mpc-be64.exe'&&s.ffmpeg==='installed-ffmpeg.exe'));
 assert.equal(Buffer.from(sent[1].label,'base64').toString(),'movie');
 assert.match(sent[1].style,/-desktop$/);assert.match(sent[2].style,/-extra$/);
 assert.throws(()=>tv.play(a,other,local),/Close/);
 assert.ok(tv.uses('1','a'));assert.ok(!tv.uses('1','b'));
 assert.deepEqual(sent.slice(1).map(s=>[s.room,s.start]),[['local',321],['remote',0]]);
 assert.notEqual(sent[1].ticket,sent[2].ticket);
 event(2,'progress');event(1,'progress',{position:370});
 assert.equal((await one).playbackRank,2);assert.equal((await two).playbackRank,1);
 assert.throws(()=>tv.disable(),/disconnect/);
 connection(false);
 event(2,'closed',{position:77});
 assert.equal(tv.status().local,true);
 assert.equal(tv.status().remote,false);
 assert.deepEqual(closed.map(s=>s[0]),['remote']);
 send({...sent[2],event:'progress',room:'local',duration:300,position:1});
 assert.equal(records.length,3);
 event(1,'closed',{position:4200,ended:true});
 assert.deepEqual(records.slice(-2),[['2','a',77,4200,false,true],['1','a',4200,4200,true,true]]);
 tv.disable();assert.equal(sent.at(-1),null);exit();
 assert.equal(tv.status().state,'off');
 await start();connection(true);
 assert.throws(()=>tv.play(b,movie,remote),/Reconnect/);
});
test('A failed start, stale progress and a disconnect cannot close another movie',async()=>{
 const {tv,start,sent,event,connection,exit,records,closed}=setup();
 await start();connection(true);
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 const p=viewer('1');
 const localMovie=tv.play(p,movie,local);
 const remoteMovie=tv.play(p,other,remote);
 event(2,'error',{error:'Audio output missing'});await assert.rejects(remoteMovie,/Audio/);
 const again=tv.play(p,other,remote);
 event(2,'closed');
 assert.equal(tv.status().remote,true);
 assert.equal(records.length,0);
 event(1,'progress');await localMovie;
 exit();
 await assert.rejects(again,/closed/);
 assert.equal(tv.status().state,'off');
 assert.match(tv.status().error,/unexpectedly/);
 assert.deepEqual(closed.map(s=>s[0]),['local']);
});
