import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {Downloads} from '../app/downloads.mjs';
import {Inbox} from '../app/inbox.mjs';
import {planImport,copyImportFile} from '../app/import-jobs.mjs';
import {scanRoot} from '../app/library.mjs';
import {importNames} from '../app/public/film-destination.js';

async function fixture(t){
 const temp=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'lunaflix-inbox-'));
 t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const at=(...parts)=>path.join(temp,...parts);
 const settings={movies:at('Movies'),series:at('Series')};
 for(const folder of ['Movies','Series','Downloads'])await fs.mkdir(at(folder));
 const from=name=>at('Downloads',name);
 const write=async(name,data='example')=>{
  await fs.mkdir(path.dirname(from(name)),{recursive:true});
  await fs.writeFile(from(name),data);
 };
 let state={};
 const worker=(quietMs=-1000)=>new Inbox({
  settings:()=>settings,downloads:new Downloads(at('Downloads')),quietMs,
  get:()=>structuredClone(state),put:(_,next)=>{state=structuredClone(next);}
 });
 const plan=(inbox,files)=>planImport({kind:'movie',folder:'',files},settings.movies,inbox.downloads,[]);
 return {worker,from,write,plan,at};
}

test('waits for a quiet folder including nested incomplete markers and empty videos',async t=>{
 const {worker,write,from,at}=await fixture(t);
 await write('Season/Show.S01E01.mkv');
 await write('Season/Subs/language.srt.!qB');
 await write('Other/Video.mp4');
 await write('Other/unfinished.crdownload');
 await write('Third/empty.mp4','');
 await write('Third/another.mkv');
 await write('Loose.mkv');
 await write('Loose.mkv.aria2');
 await write('Finished/Sample/Sample.mkv');
 await write('Finished/Film.sample.mkv');
 await write('Finished/Film.sample.en.srt');
 const inbox=worker();
 await inbox.check();
 assert.deepEqual(inbox.list([]).files,[]);
 await assert.rejects(fs.stat(at('Lunaflix Inbox')),{code:'ENOENT'});
 await fs.rename(from('Season/Subs/language.srt.!qB'),from('Season/Subs/language.srt'));
 const quiet=worker(60000);
 await quiet.check();
 assert.deepEqual(quiet.list([]).files,[]);
 await inbox.check();
 assert.deepEqual(inbox.list([]).files.map(f=>f.webkitRelativePath).sort(),['Season/Show.S01E01.mkv','Season/Subs/language.srt']);
 await write('Season/more.mkv.part');
 await inbox.check();
 assert.deepEqual(inbox.list([]).files,[]);
});

test('staging survives restart and approval publishes the verified NTFS file without recopying',async t=>{
 const {worker,write,from,at,plan}=await fixture(t);
 await write('Feature/Film.2001.mkv','video bytes');
 await write('Feature/Film.2001.en.srt','subtitles');
 let inbox=worker();
 const check=inbox.check();
 assert.equal(inbox.check(),check);
 await check;
 const files=inbox.list([]).files;
 assert.equal(files.length,2);
 const video=files.find(f=>f.name.endsWith('.mkv')),sub=files.find(f=>f!==video);
 const staged=inbox.downloads.entries.get(video.sourceId).staged;
 assert.equal(path.dirname(staged.path),at('Lunaflix Inbox'));
 assert.equal(await fs.readFile(staged.path,'utf8'),'video bytes');
 assert.equal(await fs.readFile(from(video.webkitRelativePath),'utf8'),'video bytes');
 assert.deepEqual(await fs.readdir(at('Movies')),[]);
 inbox=worker();
 await inbox.check();
 assert.equal(inbox.downloads.entries.get(video.sourceId).staged.path,staged.path);
 const approved=plan(inbox,[{sourceId:video.sourceId,name:'(2001) Film.mkv'},
  {sourceId:sub.sourceId,name:'(2001) Film.en.srt',videoSourceId:video.sourceId}]);
 for(const entry of approved){
  const result=await copyImportFile(entry,()=>assert.fail('no copy or hashing during approval'));
  assert.equal(result.warning,'');
  assert.equal((await fs.stat(result.target)).ino,entry.source.staged.st.ino);
  inbox.imported(entry.sourceId);
 }
 assert.deepEqual(await fs.readdir(at('Lunaflix Inbox')),[]);
 await assert.rejects(fs.stat(from('Feature')),{code:'ENOENT'});
 assert.equal(await fs.readFile(at('Movies','(2001) Film.en.srt'),'utf8'),'subtitles');
});

test('two movies and an extra version share one new director folder and keep their own subtitles',async t=>{
 const {worker,write,at,plan}=await fixture(t);
 const inputs=['Film.2023.1080p.mkv','Film.2023.2160p.mkv','Other.2021.mkv','Film.2023.2160p.en.srt'];
 for(const name of inputs)await write(name,name);
 const inbox=worker();
 await inbox.check();
 const reserve=importNames('movie',[]);
 const id=name=>inbox.list([]).files.find(file=>file.name===name).sourceId;
 const files=inputs.slice(0,3).map((file,i)=>({
  sourceId:id(file),folder:'One Director',name:reserve(i===2?'(2021) Other.mkv':'(2023) Film.mkv','add')
 }));
 files.push({sourceId:id(inputs[3]),videoSourceId:files[1].sourceId,name:'(2023) Film [Version 2].en.srt'});
 for(const entry of plan(inbox,files)){
  await copyImportFile(entry);
  inbox.imported(entry.sourceId);
 }
 assert.deepEqual(await fs.readdir(at('Movies')),['One Director']);
 for(const [i,file] of files.entries())assert.equal(await fs.readFile(at('Movies','One Director',file.name),'utf8'),inputs[i]);
 const {items}=await scanRoot(at('Movies'),'movie');
 assert.equal(items.length,3);
 assert.equal(new Set(items.map(i=>i.groupId)).size,2);
 assert.equal(items.filter(i=>i.title==='Film').length,2);
});

test('changed inbox files, destination collisions and modified originals never delete sources',async t=>{
 const {worker,from,write,plan,at}=await fixture(t);
 await write('Feature.mkv');
 const inbox=worker();
 await inbox.check();
 const [{sourceId}]=inbox.list([]).files;
 const [approved]=plan(inbox,[{sourceId,name:'(2010) Film.mkv'}]);
 await fs.writeFile(approved.target,'existing');
 await assert.rejects(copyImportFile(approved),/already exists/);
 assert.equal(await fs.readFile(approved.target,'utf8'),'existing');
 await fs.unlink(approved.target);
 await fs.writeFile(approved.source.staged.path,'changed');
 await assert.rejects(copyImportFile(approved),/inbox copy changed/);
 assert.equal(await fs.readFile(from('Feature.mkv'),'utf8'),'example');
 await write('Feature.mkv','new download');
 await assert.rejects(copyImportFile(approved),/changed/);
 await inbox.check();
 assert.equal(inbox.list([]).files.length,1);
 assert.notEqual(inbox.list([]).files[0].sourceId,sourceId);
 assert.deepEqual(await fs.readdir(at('Movies')),[]);
});

test('a verified copy can still be filed when the owner already removed the original',async t=>{
 const {worker,from,write,plan}=await fixture(t);
 await write('Feature.mkv');
 await worker().check();
 await fs.unlink(from('Feature.mkv'));
 const inbox=worker();
 await inbox.check();
 const [{sourceId}]=inbox.list([]).files;
 const [approved]=plan(inbox,[{sourceId,name:'(2010) Film.mkv'}]);
 await copyImportFile(approved);
 assert.equal(await fs.readFile(approved.target,'utf8'),'example');
});

test('a staged replacement stays bound to the reviewed library file',async t=>{
 const {worker,write,from,at}=await fixture(t);
 const existing={kind:'movie',id:'old',path:at('Movies','(2024) Film.mkv'),title:'Film',year:'2024'};
 await fs.writeFile(existing.path,'first version');
 await write('Film.2024.mkv','second version');
 const inbox=worker();
 await inbox.check();
 const [{sourceId}]=inbox.list([existing]).files;
 const replacement=()=>planImport({kind:'movie',folder:'',files:[
  {sourceId,name:'(2024) Film.mkv',action:'replace',replaceId:'old'}
 ]},at('Movies'),inbox.downloads,[existing])[0];
 const stale=replacement();
 await fs.writeFile(existing.path,'changed');
 await assert.rejects(copyImportFile(stale),/changed/);
 assert.equal(await fs.readFile(from('Film.2024.mkv'),'utf8'),'second version');
 assert.equal(await fs.readFile(existing.path,'utf8'),'changed');
 await copyImportFile(replacement());
 assert.equal(await fs.readFile(existing.path,'utf8'),'second version');
 assert.deepEqual(await fs.readdir(at('Movies')),['(2024) Film.mkv']);
});
