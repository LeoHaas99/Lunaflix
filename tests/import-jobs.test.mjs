import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {setImmediate as tick} from 'node:timers/promises';
import {ImportJobs, planImport} from '../app/import-jobs.mjs';

function entry(name) {
  const target=path.resolve('fixture-hdd',name), source=path.resolve('fixture-downloads',name);
  return {name,target,source:{path:source,st:{size:100}},keys:new Set([target,source].map(p=>p.toLowerCase()))};
}

test('two independent imports run together, a third waits, and conflicting files stay reserved',async()=>{
  const gates=new Map(),scans=[];
  const jobs=new ImportJobs(async(file,progress)=>{
    progress('Verifying copy',50);
    await new Promise(resolve=>gates.set(file.name,resolve));
    return {warning:''};
  },async()=>scans.push('scan'));
  const first=entry('one.mkv'), second=entry('two.mkv'), third=entry('three.mkv');
  assert.equal(jobs.add('one',[first]).percent,50);
  assert.equal(jobs.add('two',[second]).status,'running');
  assert.equal(jobs.add('three',[third]).status,'queued');
  assert.throws(()=>jobs.add('repeated source',[first]),/already using/);
  assert.throws(()=>jobs.add('same destination',[{...second,keys:new Set([first.target.toLowerCase()])}]),/already using/);
  assert.equal(jobs.reserved(third.source.path),true);
  gates.get(first.name)();await tick();
  assert.equal(jobs.list().find(j=>j.id==='three').status,'running');
  assert.equal(jobs.list().find(j=>j.id==='one').percent,100);
  assert.equal(jobs.reserved(first.source.path),false);
  gates.get(second.name)();gates.get(third.name)();await tick();
  assert.equal(scans.length,3);assert.equal(jobs.busy,false);
});

test('a subtitle retry keeps its completed video and reports partial failures and cleanup warnings',async()=>{
  const calls=[];let fail=true,refreshes=0;
  const jobs=new ImportJobs(async(file)=>{
    calls.push(file.name);
    if(file.name==='one.en.srt'&&fail)throw Error('Disconnected');
    return {warning:file.name.endsWith('.srt')?'Source kept':''};
  },async()=>{refreshes++;});
  jobs.add('batch',[entry('one.mkv'),entry('one.en.srt')]);await tick();
  assert.equal(jobs.list()[0].status,'failed');
  assert.equal(jobs.list()[0].done,1);
  assert.equal(jobs.list()[0].currentFile,'one.en.srt');
  assert.equal(jobs.list()[0].error,'Disconnected');
  assert.equal(refreshes,1);assert.equal(jobs.busy,false);
  fail=false;jobs.retry('batch');await tick();
  assert.deepEqual(calls,['one.mkv','one.en.srt','one.en.srt']);
  assert.equal(jobs.list()[0].status,'completed');assert.equal(jobs.list()[0].done,2);
  assert.match(jobs.list()[0].warnings[0],/Source kept/);
});

test('batch approval resolves subtitles to their selected video and validates the entire plan',()=>{
  const root=path.resolve('fixture-hdd');
  const downloads={entries:new Map(['video.mkv','sub.srt'].map(n=>[n,{path:path.resolve('fixture-downloads',n),st:{size:100},duplicates:[]}])),completed:new Map()};
  const movie={sourceId:'video.mkv',name:'(2025) Example.mkv'};
  const sub={sourceId:'sub.srt',name:'(2025) Example.en.srt',videoSourceId:'video.mkv'};
  const plan=(files,folder='A')=>planImport({kind:'movie',folder,files},root,downloads,[]);
  const approved=plan([sub,movie]);
  assert.deepEqual(approved.map(f=>f.sourceId),['video.mkv','sub.srt']);
  assert.equal(approved[1].mediaName,movie.name);assert.equal(approved[1].target,path.join(root,'A',sub.name));
  assert.throws(()=>plan([sub]),/Choose a video/);
  assert.throws(()=>plan([movie,{...sub,name:'(2025) Other.en.srt'}]),/must match/);
  assert.throws(()=>plan([movie,movie]),/same source or destination/);
  assert.throws(()=>plan([movie],'..'),/valid Windows/);
});
