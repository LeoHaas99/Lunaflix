import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {setImmediate as tick} from 'node:timers/promises';
import {ImportJobs, planImport, copyImportFile} from '../app/import-jobs.mjs';
import {suggest} from '../app/importer.mjs';
import {parseFile} from '../app/library.mjs';
import {subtitleName} from '../app/public/subtitles.js';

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

test('a yearless series suggestion and its subtitle can be approved together, while films still need a year',async()=>{
  const root=path.resolve('fixture-hdd'),folder='Example Show/Season 03';
  const sourceId='Example Show - S03E22 - Home Again.mkv';
  const entries=new Map([sourceId,'sub.srt'].map(id=>[id,{path:path.resolve('fixture-downloads',id)}]));
  const plan=(kind,files)=>planImport({kind,folder,files},root,{entries},[]);
  const offline={status:()=>({configured:true}),api:async()=>{throw Error('Offline');}};
  const {name,note}=await suggest(sourceId,'series',offline);
  const video={sourceId,name},sub={sourceId:'sub.srt',videoSourceId:sourceId,name:subtitleName(name,'.en','sub.srt')};
  const [episode,track]=plan('series',[video,sub]);
  assert.doesNotMatch(note,/year/i);
  assert.equal(episode.target,path.join(root,folder,'Example Show S03E22 - Home Again.mkv'));
  assert.equal(track.target,path.join(root,folder,'Example Show S03E22 - Home Again.en.srt'));
  const item=parseFile(episode.target,root,'series',100);
  assert.deepEqual([item.title,item.season,item.episode,item.year],['Example Show',3,22,'']);
  assert.throws(()=>plan('series',[video,{...sub,name:'Other.en.srt'}]),/must match/);
  assert.throws(()=>plan('movie',[video]),/year/i);
});

test('film folders are independent, validated per video, and an explicit Unsorted overrides the batch default',()=>{
  const root=path.resolve('fixture-hdd'),entries=new Map(['one','two'].map(id=>[id,{path:path.resolve('downloads',id+'.mkv'),duplicates:[]}]));
  const downloads={entries,completed:new Map()},name='(2024) Example.mkv';
  const a={sourceId:'one',name,folder:'One'},b={sourceId:'two',name,folder:''};
  const plan=(files,kind='movie')=>planImport({kind,folder:'Shared',files},root,downloads,[]);
  assert.deepEqual(plan([a,b]).map(f=>f.target),[path.join(root,'One',name),path.join(root,name)]);
  assert.throws(()=>plan([a,{...b,folder:'ONE'}]),/same source or destination/);
  for(const folder of ['../outside','A//B','NUL',null,42])assert.throws(()=>plan([a,{...b,folder}]));
  const series=plan([{...a,name:'(2024) Show S01E01.mkv'},{...b,name:'(2024) Show S01E02.mkv'}],'series');
  assert.deepEqual(series.map(f=>f.folder),['Shared','Shared']);
});

test('co-director approval is bound to the reviewed download and the final indexed movie ID',()=>{
  const root=path.resolve('fixture-hdd'),name='(2024) One Film [Version 2].mkv';
  const directors=['a','b'].map(key=>({key,name:key,folder:key})),choice={tmdbId:7,selected:['b']};
  const source={path:path.resolve('downloads','film.mkv'),st:{size:12},filmMatch:{tmdbId:7,directors}};
  const downloads={entries:new Map([['v',source],['sub',{path:path.resolve('downloads','sub.srt'),st:{size:3}}]])};
  const video={sourceId:'v',name,folder:'a',directorLinks:choice};
  const plan=(files,kind='movie')=>planImport({kind,folder:'a',files},root,downloads,[]);
  const [approved]=plan([video]);assert.deepEqual(approved.directorLinks.record.people,[directors[1]]);
  assert.equal(approved.directorLinks.groupId,plan([{...video,name:'(2024) One Film.mkv'}])[0].directorLinks.groupId);
  assert.throws(()=>plan([{...video,directorLinks:{tmdbId:8,selected:['b']}}]),/review/i);
  assert.throws(()=>plan([video,{sourceId:'sub',name:'(2024) One Film [Version 2].en.srt',videoSourceId:'v',directorLinks:choice}]),/only to added films/);
  assert.throws(()=>plan([video],'series'),/only to added films/);
  delete source.filmMatch;assert.throws(()=>plan([video]),/review/i);
});

test('one batch copies films and paired subtitles to separate destinations, keeping a replacement in place',async t=>{
  const temp=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(temp,'lunaflix-film-folders-'));
  t.after(async()=>{const p=await fs.realpath(dir);assert.equal(path.dirname(p),temp);assert.match(path.basename(p),/^lunaflix-film-folders-/);await fs.rm(p,{recursive:true,force:true});});
  const root=path.join(dir,'Library'),src=path.join(dir,'Downloads'),fixed=path.join(root,'Existing');
  await fs.mkdir(fixed,{recursive:true});await fs.mkdir(src);
  const name='(2024) Example.mkv',subName='(2024) Example.en.srt';
  const existing=parseFile(path.join(fixed,name),root,'movie',8);await fs.writeFile(existing.path,'original');
  const entries=new Map();
  for(const id of ['one.mkv','two.mkv','three.mkv','a.srt','b.srt','c.srt']){
    const file=path.join(src,id);await fs.writeFile(file,'fixture '+id);
    entries.set(id,{root:src,path:file,st:await fs.stat(file),duplicates:['two.mkv','three.mkv'].includes(id)?[existing]:[]});
  }
  const files=[
    ...['one','two','three'].map((id,i)=>({sourceId:['a.srt','b.srt','c.srt'][i],videoSourceId:id+'.mkv',name:subName,folder:'Ignored'})),
    {sourceId:'one.mkv',name,folder:'Director A'},{sourceId:'two.mkv',name,folder:'Director B',action:'second',replaceId:existing.id},
    {sourceId:'three.mkv',name,action:'replace',replaceId:existing.id,folder:'Ignored'}
  ];
  const plan=planImport({kind:'movie',files},root,{entries,completed:new Map()},[existing]);
  assert.equal(plan[1].versionLink.groupId,existing.groupId);
  assert.equal(plan[1].replace,null);
  const jobs=new ImportJobs(copyImportFile,async()=>{});assert.equal(jobs.add('multi',plan).destination,'3 folders');
  while(jobs.busy)await tick();assert.equal(jobs.list()[0].status,'completed',jobs.list()[0].error);
  for(const [folder,vid,sub] of [['Director A','one','a'],['Director B','two','b'],['Existing','three','c']]){
    assert.equal(await fs.readFile(path.join(root,folder,name),'utf8'),'fixture '+vid+'.mkv');
    assert.equal(await fs.readFile(path.join(root,folder,subName),'utf8'),'fixture '+sub+'.srt');
  }
  assert.deepEqual(await fs.readdir(src),[]);assert.ok(!(await fs.readdir(root)).includes('Ignored'));
});
