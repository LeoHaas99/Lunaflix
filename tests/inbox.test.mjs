import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {Downloads} from '../app/downloads.mjs';
import {Inbox} from '../app/inbox.mjs';
import {ImportJobs,planImport,copyImportFile} from '../app/import-jobs.mjs';
import {automaticMovieImport} from '../app/auto-import.mjs';
import {DirectorReview} from '../app/director-review.mjs';
import {setImmediate as tick} from 'node:timers/promises';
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
 const state=new Map();
 const get=(key,fallback)=>structuredClone(state.get(key)??fallback),put=(key,next)=>state.set(key,structuredClone(next));
 const worker=(quietMs=-1000,reserved)=>new Inbox({settings:()=>settings,downloads:new Downloads(at('Downloads')),quietMs,get,put,reserved});
 const automatic=async({directors=['First','Second'],search,configured=true}={})=>{
  const inbox=worker(),queries=[];
  const art={metadata:{},status:()=>({configured}),api:async(route,{query}={})=>{
   if(route==='search/movie'){
    queries.push(query);
    const results=search?await search(query):[{id:42,title:'Daylight',release_date:'2020-01-02'}];
    return {results};
   }
   return {crew:directors.map((name,i)=>({name,id:i+1,job:'Director'}))};
  }};
  const review=new DirectorReview(get,put,art);
  let items;
  const scan=async()=>{items=(await scanRoot(settings.movies,'movie')).items;};
  await scan();
  const jobs=new ImportJobs(async file=>{
   const result=await copyImportFile(file);
   inbox.downloads.completed.set(file.sourceId,result);
   inbox.imported(file.sourceId);
   if(file.directorLinks)review.saveImport(file.directorLinks.groupId,file.directorLinks.record);
   return result;
  },scan);
  inbox.autoImport=automaticMovieImport({art,directorReview:review,downloads:inbox.downloads,jobs,items:()=>items,
   root:()=>settings.movies,waitForScan:()=>{}});
  const run=async()=>{
   await inbox.check();
   while(jobs.busy)await tick();
   return inbox.list(items).files.map(f=>f.name).sort();
  };
  return {run,inbox,jobs,review,queries};
 };
 const plan=(inbox,files)=>planImport({kind:'movie',folder:'',files},settings.movies,inbox.downloads,[]);
 return {worker,from,write,plan,at,settings,automatic};
}

test('a verified arrival imports immediately with subtitles, co-director links and Downloads cleanup',async t=>{
 const {write,from,at,automatic}=await fixture(t);
 await fs.mkdir(at('Movies','Second'));
 await write('Pack/Daylight.2020.1080p.mkv','film');
 await write('Pack/Subs/Daylight.2020.1080p.en.srt','text');
 await write('Pack/download.part','incomplete');
 const {run,inbox,jobs,review,queries}=await automatic();
 assert.deepEqual(await run(),[]);
 assert.deepEqual(queries,[]);
 await fs.unlink(from('Pack/download.part'));
 assert.deepEqual(await run(),[],inbox.status().warnings.join(' '));
 assert.deepEqual(jobs.list().map(j=>[j.status,j.done]),[['completed',2]]);
 assert.deepEqual(Object.values(review.links()),[['First']]);
 assert.deepEqual(await fs.readdir(at('Movies')),['Second']);
 assert.equal(await fs.readFile(at('Movies','Second','(2020) Daylight.mkv'),'utf8'),'film');
 assert.equal(await fs.readFile(at('Movies','Second','(2020) Daylight.en.srt'),'utf8'),'text');
 assert.deepEqual(await fs.readdir(at('Downloads')),[]);
 assert.deepEqual(await fs.readdir(at('Lunaflix Inbox')),[]);
 await run();
 assert.deepEqual(queries,['Daylight']);
});

test('loose film creates the first director folder, leaving unrelated subtitles and non-media files alone',async t=>{
 const {write,from,at,automatic}=await fixture(t);
 await write('Daylight.2020.mp4');
 await write('Daylight.2020.de.srt','German');
 await write('Other.2020.srt','unrelated');
 await write('notes.txt','keep');
 const {run}=await automatic();
 assert.deepEqual(await run(),['Other.2020.srt']);
 assert.deepEqual(await fs.readdir(at('Movies')),['First']);
 assert.equal(await fs.readFile(at('Movies','First','(2020) Daylight.de.srt'),'utf8'),'German');
 assert.equal(await fs.readFile(from('Other.2020.srt'),'utf8'),'unrelated');
 assert.equal(await fs.readFile(from('notes.txt'),'utf8'),'keep');
 await assert.rejects(fs.stat(from('Daylight.2020.mp4')),{code:'ENOENT'});
});

test('a mixed release imports the match once and holds a second copy and other films for review',async t=>{
 const {write,at,from,automatic}=await fixture(t);
 await write('Pack/Daylight.2020.mkv');
 await write('Pack/Daylight.2020.mp4');
 await write('Pack/Unknown.2020.mkv');
 await write('Pack/Unknown.2020.en.srt');
 const {run,jobs}=await automatic({directors:['Solo']});
 const remaining=await run();
 assert.equal(jobs.list().length,1);
 assert.equal(jobs.list()[0].status,'completed');
 assert.equal((await fs.readdir(at('Movies','Solo'))).length,1);
 assert.equal(remaining.filter(name=>name.startsWith('Daylight')).length,1);
 assert.deepEqual(remaining.filter(name=>name.startsWith('Unknown')),['Unknown.2020.en.srt','Unknown.2020.mkv']);
 assert.deepEqual((await fs.readdir(from('Pack'))).sort(),remaining);
});

test('a film waiting for manual review before the update stays in the inbox',async t=>{
 const {write,worker,automatic}=await fixture(t);
 await write('Daylight.2020.mkv');
 await worker().check();
 const {run,queries}=await automatic();
 assert.deepEqual(await run(),['Daylight.2020.mkv']);
 assert.deepEqual(queries,[]);
});

test('dotted episodes stay together for TV review, including older inbox copies without originals',async t=>{
 const {write,from,automatic,worker}=await fixture(t);
 const first='Show - S02.E01 - The Return.mkv',second='Show - S02.E02 - Daylight.mkv';
 await write('Season 02/'+first);
 await write('Season 02/'+second);
 await write('Season 01/Show - S01.E01.mkv');
 await write('Season 01/Show - S01.E02.mkv.!qB');
 const {run,inbox,queries}=await automatic();
 assert.deepEqual(await run(),[first,second]);
 assert.deepEqual(queries,[]);
 assert.equal(inbox.status().reviewSeries,1);
 assert.equal(inbox.status().reviewMovies,0);

 // Simulate a review saved before dotted episode numbers were recognized.
 for(const record of Object.values(inbox.records)){
  record.file.kind='movie';
  record.autoPending=true;
 }
 inbox.save();
 await fs.unlink(from('Season 02/'+first));
 const restored=worker();
 const stage=t.mock.method(restored,'stageBatch');
 await restored.check();
 assert.equal(stage.mock.callCount(),0);
 assert.equal(restored.status().reviewSeries,1);
 assert.equal(restored.status().reviewMovies,0);
 assert.deepEqual(restored.list([]).files.map(f=>f.name).sort(),[first,second]);
 assert.ok(Object.values(worker().records).every(record=>record.file.kind==='series'&&!record.autoPending));
});

test('idle checks restore reviews from the index and only a new arrival accesses the drive',async t=>{
 const {write,worker,settings,at}=await fixture(t);
 await write('Show/Show.S01E01.mkv');
 await write('Show/Show.S01E01.en.srt');
 await write('Waiting.2020.mp4');
 await worker().check();
 const inbox=worker();
 const stage=t.mock.method(inbox,'stageBatch');
 await inbox.check();
 await inbox.check();
 assert.equal(inbox.status().ready,3);
 assert.equal(stage.mock.callCount(),0);
 await write('Next.mkv.!qB');
 await inbox.check();
 assert.equal(stage.mock.callCount(),0);
 const movies=settings.movies;
 settings.movies=at('Offline');
 await write('New.2021.mp4');
 await inbox.check();
 assert.equal(stage.mock.callCount(),1);
 assert.match(inbox.warnings.join(' '),/Check Downloads/);
 await inbox.check();
 assert.equal(stage.mock.callCount(),1,'a failed copy must not keep waking the drive');
 settings.movies=movies;
 await inbox.check({refresh:true});
 assert.equal(inbox.status().ready,4);
});

test('unmatched titles, TV episodes and duplicate films stay for review without repeated lookups',async t=>{
 const {write,from,at,automatic}=await fixture(t);
 await fs.writeFile(at('Movies','(2020) Daylight.mkv'),'original');
 const files=['Daylight.2020.mp4','Mystery.2020.mkv','Serial.S01E01.mkv'];
 for(const file of files)await write(file);
 const {run,jobs,queries}=await automatic();
 assert.deepEqual(await run(),files);
 assert.deepEqual(await run(),files);
 assert.deepEqual(queries,['Mystery']);
 assert.deepEqual(jobs.list(),[]);
 const restart=await automatic();
 assert.deepEqual(await restart.run(),files);
 assert.deepEqual(restart.queries,[]);
 assert.equal(await fs.readFile(at('Movies','(2020) Daylight.mkv'),'utf8'),'original');
 for(const file of files)assert.equal(await fs.readFile(from(file),'utf8'),'example');
});

test('an uncertain year, missing director, destination conflict or offline lookup cannot remove a download',async t=>{
 for(const [label,options] of [
  ['year',{search:()=>[{id:42,title:'Daylight',release_date:'2021-01-02'}]}],
  ['credits',{directors:[]}],['no TMDB',{configured:false}],['offline',{search:()=>{throw Error('offline');}}],
  ['collision',{}]
 ])await t.test(label,async t=>{
  const {write,from,at,automatic}=await fixture(t);
  const file='Daylight.2020.mkv';
  await write(file);
  const {run,jobs}=await automatic(options);
  if(label==='collision'){
   await fs.mkdir(at('Movies','First'));
   await fs.writeFile(at('Movies','First','(2020) Daylight.mkv'),'occupied');
  }
  assert.deepEqual(await run(),[file]);
  assert.equal(await fs.readFile(from(file),'utf8'),'example');
  assert.deepEqual(jobs.list(),[]);
 });
});

test('an original that changes during automatic matching survives and the failed job stays visible',async t=>{
 const {write,from,at,automatic}=await fixture(t);
 const file='Daylight.2020.mkv';
 await write(file);
 const {run,jobs,inbox}=await automatic({directors:['Solo'],search:async()=>{
  await write(file,'new download');
  return [{id:42,title:'Daylight',release_date:'2020-01-02'}];
 }});
 assert.deepEqual(await run(),[file]);
 assert.equal(jobs.list()[0].status,'failed');
 assert.equal(inbox.status().reviewMovies,1);
 assert.equal(await fs.readFile(from(file),'utf8'),'new download');
 await assert.rejects(fs.stat(at('Movies','Solo','(2020) Daylight.mkv')),{code:'ENOENT'});
});

test('the settings count includes films and TV downloads but excludes subtitles and reserved imports',async t=>{
 const {worker,write,plan}=await fixture(t);
 for(const name of ['First.mkv','First.en.srt','Second.mp4','Show.S01E02.mkv','Waiting.mkv.!qB'])await write(name);
 const jobs=new ImportJobs(async()=>{await tick();throw Error('Drive unavailable');},async()=>{});
 const inbox=worker(-1000,file=>jobs.reserved(file));
 assert.equal(inbox.status().reviewMovies,0);
 assert.equal(inbox.status().reviewSeries,0);
 await inbox.check();
 const snapshot=inbox.list([]);
 assert.equal(snapshot.inbox.ready,4);
 assert.equal(snapshot.inbox.reviewMovies,2);
 assert.equal(snapshot.inbox.reviewSeries,1);
 const first=snapshot.files.find(f=>f.name==='First.mkv');
 jobs.add('first',plan(inbox,[{sourceId:first.sourceId,name:'(2020) First.mkv'}]));
 assert.equal(inbox.status().reviewMovies,1);
 assert.equal(inbox.list([]).inbox.reviewMovies,1);
 assert.ok(!inbox.list([]).files.some(f=>f.sourceId===first.sourceId));
 while(jobs.busy)await tick();
 assert.equal(inbox.status().reviewMovies,2);
 const cleanup=await inbox.reviewCleanup();
 await inbox.cleanup('remove',cleanup.files.filter(f=>['First.mkv','Second.mp4'].includes(f.name)).map(f=>f.key));
 assert.equal(inbox.status().ready,2);
 assert.equal(inbox.status().reviewMovies,0);
 assert.equal(inbox.status().reviewSeries,1);
});

test('each episode folder counts once, disappears during import and returns on failure',async t=>{
 const {worker,write,settings}=await fixture(t);
 for(const name of ['Show/Show.S01E01.mkv','Show/Show.S01E02.mkv','Show/Show.S01E01.en.srt',
  'Other.S01E01.mp4','Waiting.S01E01.mkv.!qB'])await write(name);
 const jobs=new ImportJobs(async()=>{await tick();throw Error('Drive unavailable');},async()=>{});
 const inbox=worker(-1000,file=>jobs.reserved(file));
 await inbox.check();
 const {files,inbox:status}=inbox.list([]);
 assert.equal(status.reviewMovies,0);
 assert.equal(status.reviewSeries,2);
 const episodes=files.filter(f=>f.kind==='series'&&f.name.startsWith('Show.'));
 assert.equal(episodes.length,2);
 jobs.add('show',planImport({kind:'series',folder:'Show',files:episodes.map(f=>({
  sourceId:f.sourceId,name:'(2020) '+f.name
 }))},settings.series,inbox.downloads,[]));
 assert.equal(inbox.status().reviewSeries,1);
 assert.equal(inbox.list([]).inbox.reviewSeries,1);
 while(jobs.busy)await tick();
 assert.equal(inbox.status().reviewSeries,2);
 const cleanup=await inbox.reviewCleanup();
 await inbox.cleanup('remove',cleanup.files.filter(f=>!f.name.endsWith('.srt')).map(f=>f.key));
 assert.equal(inbox.status().ready,1);
 assert.equal(inbox.status().reviewSeries,0);
});

test('cleanup removes selected copies, keeps originals, and skips unchanged downloads until restored',async t=>{
 const {worker,from,write,at,plan}=await fixture(t);
 await write('Junk/Ad.mp4','video');
 await write('Junk/Ad.srt','captions');
 await write('Keep.mkv','keep');
 await fs.writeFile(at('Movies','Keep.mkv'),'library copy');
 let inbox=worker();
 await inbox.check();
 const id=inbox.list([]).files.find(f=>f.name==='Ad.mp4').sourceId;
 const {files}=await inbox.reviewCleanup();
 assert.deepEqual(files.map(f=>[f.name,f.size,f.state]),[
  ['Junk/Ad.srt',8,'copy'],['Junk/Ad.mp4',5,'copy'],['Keep.mkv',4,'copy']
 ]);
 const keys=files.slice(0,2).map(f=>f.key);
 await assert.rejects(inbox.cleanup('remove',[...keys,from('Keep.mkv')]),/review/i);
 assert.equal((await fs.readdir(at('Lunaflix Inbox'))).length,3);
 const revision=inbox.status().revision;
 assert.deepEqual(await inbox.cleanup('remove',keys),{removed:2,bytes:13,skipped:[]});
 assert.ok(inbox.status().revision>revision);
 assert.throws(()=>plan(inbox,[{sourceId:id,name:'Ad.mp4'}]),/scan/i);
 assert.equal(await fs.readFile(from('Junk/Ad.mp4'),'utf8'),'video');
 assert.equal(await fs.readFile(from('Junk/Ad.srt'),'utf8'),'captions');
 assert.equal(await fs.readFile(at('Movies','Keep.mkv'),'utf8'),'library copy');
 assert.equal((await fs.readdir(at('Lunaflix Inbox'))).length,1);
 await inbox.check();
 inbox=worker();
 await inbox.check();
 assert.deepEqual(inbox.list([]).files.map(f=>f.name),['Keep.mkv']);
 assert.equal((await inbox.reviewCleanup()).ignored.length,2);
 await inbox.cleanup('restore',[id]);
 await inbox.check();
 assert.deepEqual(inbox.list([]).files.map(f=>f.name).sort(),['Ad.mp4','Keep.mkv']);
 await write('Junk/Ad.srt','new captions');
 await inbox.check();
 assert.equal(inbox.list([]).files.length,3);
 assert.deepEqual((await inbox.reviewCleanup()).ignored,[]);
});

test('cleanup can remove an identical inbox copy after only its change time moves',async t=>{
 const {worker,from,write}=await fixture(t);
 await write('Film/Clip.mp4');
 const inbox=worker();
 await inbox.check();
 const [record]=Object.values(inbox.records);
 // Simulate an older recorded change time without relying on filesystem clock precision.
 record.st.ctimeMs-=1000;
 const {files,warnings}=await inbox.reviewCleanup();
 assert.deepEqual(warnings,[]);
 assert.deepEqual(files.map(f=>[f.name,f.state]),[['Film/Clip.mp4','copy']]);
 assert.equal(await fs.readFile(record.path,'utf8'),'example');
 assert.equal((await inbox.cleanup('remove',[files[0].key])).removed,1);
 assert.equal(await fs.readFile(from('Film/Clip.mp4'),'utf8'),'example');
 await assert.rejects(fs.stat(record.path),{code:'ENOENT'});
 await inbox.check();
 assert.equal(inbox.status().ready,0);
});

test('Check Downloads reuses a verified copy after a metadata change without leaving an orphan',async t=>{
 const {worker,write,at}=await fixture(t);
 await write('Clip.mp4');
 const inbox=worker();
 await inbox.check();
 const [record]=Object.values(inbox.records);
 record.st.ctimeMs-=1000;
 await inbox.check({refresh:true});
 assert.deepEqual(await fs.readdir(at('Lunaflix Inbox')),[path.basename(record.path)]);
 const restored=worker();
 await restored.check();
 const [saved]=Object.values(restored.records);
 assert.equal(saved.st.ctimeMs,(await fs.lstat(record.path)).ctimeMs);
 assert.equal((await restored.reviewCleanup()).files[0].state,'copy');
});

test('a timestamp mismatch cannot bypass cleanup checks on the contents, original or link count',async t=>{
 const {worker,write,from,at}=await fixture(t);
 for(const name of ['Different','Missing','Linked','Changed'])await write(name+'.mp4');
 const inbox=worker();
 await inbox.check();
 const records=new Map(Object.values(inbox.records).map(r=>[r.file.name,r]));
 const different=records.get('Different.mp4');
 await fs.writeFile(different.path,'another');
 // A same-size edit with the old modification time must still fail the content check.
 different.st.mtimeMs=(await fs.lstat(different.path)).mtimeMs;
 await fs.unlink(from('Missing.mp4'));
 await fs.link(records.get('Linked.mp4').path,at('Movies','Linked.mp4'));
 await write('Changed.mp4','new original');
 for(const r of records.values())r.st.ctimeMs=(await fs.lstat(r.path)).ctimeMs-1000;
 const review=await inbox.reviewCleanup();
 assert.deepEqual(review.files,[]);
 assert.match(review.warnings.join(' '),/changed or linked/i);
 for(const r of records.values())assert.ok((await fs.lstat(r.path)).isFile());
});

test('loss of an original or a changed inbox copy invalidates the cleanup review',async t=>{
 const {worker,from,write}=await fixture(t);
 await write('Lost.mkv');
 await write('Changed.mkv');
 const inbox=worker();
 await inbox.check();
 const {files}=await inbox.reviewCleanup();
 const [lost,changed]=['Lost.mkv','Changed.mkv'].map(name=>files.find(f=>f.name===name));
 await fs.unlink(from('Lost.mkv'));
 await assert.rejects(inbox.cleanup('remove',[lost.key]),/inbox changed/i);
 const staged=inbox.downloads.entries.get(inbox.list([]).files.find(f=>f.name==='Changed.mkv').sourceId).staged;
 await fs.writeFile(staged.path,'changed copy');
 await assert.rejects(inbox.cleanup('remove',[changed.key]),/inbox changed/i);
 const review=await inbox.reviewCleanup();
 assert.equal(review.files.length,1);
 assert.equal(review.files[0].state,'only');
 assert.ok(review.warnings.length);
 await assert.rejects(inbox.cleanup('remove',[review.files[0].key]),/only copy/);
 assert.equal((await inbox.cleanup('remove',[review.files[0].key],true)).removed,1);
 assert.equal(await fs.readFile(staged.path,'utf8'),'changed copy');
 assert.equal(await fs.readFile(from('Changed.mkv'),'utf8'),'example');
 assert.deepEqual((await inbox.reviewCleanup()).ignored,[]);
});

test('cleanup finds abandoned partials across library drives and leaves other files and links alone',async t=>{
 const {worker,write,at,settings}=await fixture(t);
 settings.series=at('TV','Series');
 await fs.mkdir(settings.series,{recursive:true});
 const inbox=worker();
 assert.deepEqual((await inbox.reviewCleanup()).files,[]);
 await assert.rejects(fs.stat(at('Lunaflix Inbox')),{code:'ENOENT'});
 await write('Show.S02E03.mkv');
 await write('Film.mkv');
 await inbox.check();
 const folder=at('Lunaflix Inbox'),partial=path.join(folder,'.lunaflix-'+'a'.repeat(24)+'.partial');
 await fs.writeFile(partial,'incomplete');
 await fs.writeFile(path.join(folder,'personal.mp4'),'unrelated');
 await fs.writeFile(path.join(folder,'.lunaflix-custom.partial'),'unrelated');
 await fs.link(path.join(folder,'personal.mp4'),path.join(folder,'.lunaflix-'+'b'.repeat(24)+'.partial'));
 const {files}=await inbox.reviewCleanup();
 assert.equal(files.length,3);
 assert.equal(files[0].state,'partial');
 assert.equal((await inbox.cleanup('remove',files.map(f=>f.key))).removed,3);
 assert.deepEqual(await fs.readdir(at('TV','Lunaflix Inbox')),[]);
 await assert.rejects(fs.stat(partial),{code:'ENOENT'});
 assert.equal((await fs.readdir(folder)).length,3);
 await fs.rename(folder,at('Saved'));
 await fs.symlink(at('Saved'),folder,'junction');
 await fs.writeFile(partial,'outside');
 const linked=await inbox.reviewCleanup();
 assert.deepEqual(linked.files,[]);
 assert.match(linked.warnings.join(' '),/link or junction/);
 assert.equal(await fs.readFile(partial,'utf8'),'outside');
});

test('removing a TV episode does not duplicate its remaining subtitles on the movie drive',async t=>{
 const {worker,write,at,settings}=await fixture(t);
 settings.series=at('TV','Series');
 await fs.mkdir(settings.series,{recursive:true});
 await write('TV/Show.S02E03.mkv');
 await write('TV/Show.S02E03.srt');
 const inbox=worker();
 await inbox.check();
 const video=(await inbox.reviewCleanup()).files.find(f=>f.name.endsWith('.mkv'));
 await inbox.cleanup('remove',[video.key]);
 const restarted=worker();
 await restarted.check();
 assert.deepEqual(restarted.list([]).files.map(f=>f.name),['Show.S02E03.srt']);
 assert.equal((await fs.readdir(at('TV','Lunaflix Inbox'))).length,1);
 await assert.rejects(fs.stat(at('Lunaflix Inbox')),{code:'ENOENT'});
});

test('staging and cleanup cannot run over each other',async t=>{
 const {worker,write}=await fixture(t);
 await write('Spam.mp4');
 const inbox=worker();
 await inbox.check();
 const {files:[file]}=await inbox.reviewCleanup();
 const scan=inbox.check();
 await assert.rejects(inbox.cleanup('remove',[file.key]),/preparing/);
 await scan;
 const cleanup=inbox.cleanup('remove',[file.key]);
 await inbox.check();
 assert.ok(!inbox.work);
 await assert.rejects(inbox.cleanup('remove',[file.key]),/preparing/);
 await cleanup;
 assert.deepEqual(inbox.list([]).files,[]);
});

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
 // Same-sized writes can share a Windows filesystem clock tick.
 await fs.utimes(approved.source.staged.path,new Date(),new Date(approved.source.staged.st.mtimeMs+2000));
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
