import {continueFor} from '../app/public/continue.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHistory,inProgress,resetHistoryPosition,PlaybackProgress} from '../app/progress.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
test('reads MPC-BE sections, equals in filenames and zero positions',()=>{
 const entries=parseHistory(Buffer.from('\ufeff; MPC-BE History File 0.1\r\n[001]\r\nPath=E:\\Filme\\A=B.mkv\r\nPosition=01:03:12\r\n[002]\r\nPath=E:\\Serien\\Show.mkv\r\n[003]\r\nPath=bad.mkv\r\nPosition=garbage'));
 assert.equal(entries[0].position,3792);assert.equal(entries[0].path,'E:\\Filme\\A=B.mkv');assert.equal(entries[1].position,0);assert.equal(entries[2].position,0);
 assert.equal(parseHistory(Buffer.from('\ufeff[001]\nPath=test.mkv\nPosition=00:04:00','utf16le'))[0].position,240);
});
test('excludes starts, credits, unknown durations and invalid positions',()=>{
 assert.equal(inProgress(60,7200),false);assert.equal(inProgress(120,7200),true);
 assert.equal(inProgress(3600,7200),true);assert.equal(inProgress(6840,7200),false);
 assert.equal(inProgress(1100,1200),false);assert.equal(inProgress(600,1200),true);
 assert.equal(inProgress(600,undefined),false);assert.equal(inProgress(8000,7200),false);
});
test('reset only the selected episode, preserving order, other metadata and encoding',()=>{
 for(const encoding of ['utf8','utf16le']){
  const original=Buffer.from('\ufeff; History\r\n[001]\r\nPath=E:\\Show\\E02.mkv\r\nTitle=Episode two\r\nPosition=00:20:00\r\nAudioNum=2\r\n\r\n[002]\r\nPath=E:\\Show\\E01.mkv\r\nPosition=00:15:00',encoding);
  const reset=resetHistoryPosition(original,'e:\\show\\e02.mkv');
  assert.equal(reset.toString(encoding),original.toString(encoding).replace('00:20:00','00:00:00'));
  assert.deepEqual(parseHistory(reset).map(e=>e.position),[0,900]);
  assert.throws(()=>resetHistoryPosition(original,'E:\\absent.mkv'),/no longer/);
 }
});
test('latest show episode is selected before eligibility: resetting it never reveals an older episode',async()=>{
 const source=await fs.readFile(new URL('../app/public/app.js',import.meta.url),'utf8');
 const fn=source.slice(source.indexOf('function progressFor(g){'),source.indexOf('function progressLabel('));
 const library={states:{},playback:{positions:{older:{rank:1,position:900,inProgress:true},latest:{rank:0,position:1200,inProgress:true}}}};
 const ctx=vm.createContext({library,continueFor});vm.runInContext(fn,ctx);
 const show={id:'show',kind:'series',files:[{id:'older'},{id:'latest'}]};
 assert.equal(ctx.progressFor(show).file.id,'latest');
 library.playback.positions.latest.inProgress=false;library.playback.positions.latest.position=0;
 assert.equal(ctx.progressFor(show),undefined);
 library.playback.positions.latest.inProgress=true;library.playback.positions.latest.position=300;
 assert.equal(ctx.progressFor(show).file.id,'latest');
 library.states.latest={watched:true};library.states.show={watched:true};
 assert.equal(ctx.progressFor(show).file.id,'latest');
 const movie={id:'movie',kind:'movie',files:[{id:'latest',importedWatched:true}]};
 library.states.movie={watched:true};
 assert.equal(ctx.progressFor(movie).file.id,'latest');
 assert.equal(library.states.latest.watched,true);
 library.playback.positions.latest.inProgress=false;
 assert.equal(ctx.progressFor(movie),undefined);
});
test('real history writer backs up fixture and preserves other episodes',async t=>{
 if(process.platform!=='win32')return t.skip('Windows helper');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-reset-'));
 const file=path.join(dir,'history.mpc_lst');
 const original=Buffer.from('\ufeff[001]\r\nPath=E:\\Show\\E02.mkv\r\nPosition=00:20:00\r\n[002]\r\nPath=E:\\Show\\E01.mkv\r\nPosition=00:15:00');
 try{
  await fs.writeFile(file,original);
  const p=new PlaybackProgress((k,d)=>d,()=>{});p.historyFile=file;p.value.positions.ep={rank:0,position:1200,inProgress:true};
  try{await p.reset({id:'ep',path:'E:\\Show\\E02.mkv'});}catch(e){if(/Close MPC-BE/.test(e.message)){assert.deepEqual(await fs.readFile(file),original);return t.skip('Player is open; running-player guard verified');}throw e;}
  assert.deepEqual(parseHistory(await fs.readFile(file)).map(e=>e.position),[0,900]);
  assert.deepEqual(await fs.readFile(file+'.lunaflix-reset.bak'),original);
  assert.equal(p.value.positions.ep.inProgress,false);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
