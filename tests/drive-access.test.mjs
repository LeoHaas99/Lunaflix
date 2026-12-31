import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {parseFile} from '../app/library.mjs';

test('startup, idle checks, browsing and cached inbox reviews leave the media drive alone',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'lunaflix-drive-'));
 const at=name=>path.join(dir,name);
 for(const sub of ['data','downloads','media/movies','media/tv','player'])await fs.mkdir(at(sub),{recursive:true});
 const settings={movies:at('media/movies'),series:at('media/tv'),player:at('player/mpc-be64.exe')};
 const movie=parseFile(at('media/movies/(2020) Feature.mkv'),settings.movies,'movie',10);
 const episode=parseFile(at('media/tv/Show S01E02.mkv'),settings.series,'series',10);
 const socket=createServer().listen(0,'127.0.0.1');
 await once(socket,'listening');
 const port=socket.address().port,origin='http://127.0.0.1:'+port;
 await new Promise(resolve=>socket.close(resolve));
 let child,token;
 const stop=async()=>{
  if(!child||child.exitCode!==null||child.signalCode)return;
  const exit=once(child,'exit');
  child.kill();await exit;
 };
 t.after(async()=>{await stop();await fs.rm(dir,{force:true,recursive:true});});
 async function start(items){
  const db=new DatabaseSync(at('data/library.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const save=db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)');
  const source={root:at('downloads'),path:at('downloads/Waiting.mkv')};
  const file={name:'Waiting.mkv',webkitRelativePath:'Waiting.mkv',sourceId:'waiting',kind:'movie'};
  const downloadInbox={
   waiting:{source,file,confirmed:true,path:at('media/Lunaflix Inbox/waiting.mkv')},
   legacy:{source:{...source,path:at('downloads/Legacy.mkv')},file:{...file,name:'Legacy.mkv',sourceId:'legacy',webkitRelativePath:'Legacy.mkv'},path:at('media/Lunaflix Inbox/legacy.mkv')}
  };
  for(const [key,v] of Object.entries({settings,items,downloadInbox}))save.run(key,JSON.stringify(v));
  db.close();
  const preload=new URL('./fixtures/trace-drive.mjs',import.meta.url);
  child=fork(new URL('../app/server.mjs',import.meta.url),[],{
   execArgv:['--import',preload.href],windowsHide:true,
   env:{...process.env,REELROOM_DATA:at('data'),REELROOM_PORT:String(port),APPDATA:dir,
    REELROOM_DOWNLOADS:at('downloads'),REELROOM_DOWNLOAD_QUIET_MS:'0'}
  });
  for(let n=0;n<100;n++){
   const session=await fetch(origin+'/api/session').catch(()=>null);
   if(session?.ok){token=(await session.json()).token;return;}
   await sleep(50);
  }
  assert.fail('Test server did not start');
 }
 const calls=async(tick=false)=>{
  const next=once(child,'message');
  child.send(tick);
  return (await next)[0];
 };
 const get=async route=>(await fetch(origin+'/api/'+route)).json();
 const post=(route,body={})=>fetch(origin+'/api/'+route,{method:'POST',headers:{
  Origin:origin,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 await start([]);
 assert.deepEqual((await get('library')).items,[]);
 assert.deepEqual(await calls(true),[]);
 assert.equal((await get('import/jobs')).inbox.reviewMovies,1);
 await post('import/downloads',{refresh:true});
 assert.ok((await calls(true)).some(([name])=>name==='lstat'));
 assert.deepEqual(await calls(true),[]);
 assert.equal((await get('import/jobs')).inbox.reviewMovies,0);
 await stop();

 await start([movie,episode]);
 assert.equal((await get('library')).items.length,2);
 assert.deepEqual((await get('storage')).drives,[]);
 await get('progress');
 assert.equal(await (await post('insights/file',{id:movie.id})).json(),null);
 assert.deepEqual(await (await post('movie-durations',{ids:[movie.id]})).json(),{[movie.id]:null});
 assert.equal((await post('series/frame',{id:episode.id})).status,200);
 assert.deepEqual(await calls(true),[]);

 // A real Play request must still check the file, even with no known drive state.
 assert.equal((await post('play',{id:movie.id})).status,409);
 assert.deepEqual(await calls(),[['existsSync',path.relative(at('media'),movie.path)]]);
 assert.equal((await post('scan')).status,200);
 assert.ok((await calls()).some(([name])=>name==='readdir'));
 assert.ok((await get('storage')).drives[0].total>0);
 assert.deepEqual(await calls(true),[]);
});
