import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

test('Windows monitor recovers crashes, prevents duplicate starts and respects stop',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const folder=await mkdtemp(path.join(os.tmpdir(),'Lunaflix monitor '));
 const at=name=>path.join(folder,name);
 const launch=(...args)=>{
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',at('Launch.ps1'),...args],{windowsHide:true,stdio:'inherit'});
  return once(child,'exit').then(([code])=>assert.equal(code,0));
 };
 await mkdir(at('runtime'));
 await mkdir(at('data'));
 const db=new DatabaseSync(at('data/library.sqlite'));
 db.exec('CREATE TABLE kv(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 db.prepare('INSERT INTO kv VALUES(?,?)').run('settings',JSON.stringify({movies:at('movies'),series:at('series'),player:at('player.exe')}));
 db.close();
 const socket=createServer().listen(0,'127.0.0.1');
 await once(socket,'listening');
 const port=socket.address().port;
 await new Promise(resolve=>socket.close(resolve));
 const base='http://127.0.0.1:'+port;
 await copyFile(process.execPath,at('runtime/node.exe'));
 for(const name of ['Launch.ps1','Server-Watch.ps1','version.txt'])await copyFile(new URL('../app/'+name,import.meta.url),at(name));
 await writeFile(at('server.mjs'),`
  import fs from 'node:fs';
  fs.appendFileSync('starts',process.pid+'\\n');
  const count=fs.readFileSync('starts','utf8').trim().split('\\n').length;
  if(count===2)process.exit(17);
  process.env.REELROOM_DATA=process.cwd()+'/data';
  process.env.REELROOM_DOWNLOADS=process.cwd()+'/downloads';
  process.env.REELROOM_PORT='${port}';
  await import('${new URL('../app/server.mjs',import.meta.url).href}');
  if(count===1)setInterval(()=>{if(fs.existsSync('crash'))throw Error('test crash');},50);
 `);
 const starts=async()=>readFile(at('starts'),'utf8').then(s=>s.trim().split('\n'),()=>[]);
 const first=launch('-Watch');
 t.after(async()=>{
  await launch('-Stop');
  await first;
  await rm(folder,{recursive:true,force:true,maxRetries:5});
 });
 async function session(){
  for(let i=0;i<100;i++){
   const response=await fetch(base+'/api/session').catch(()=>null);
   if(response?.ok)return (await response.json()).token;
   await wait(50);
  }
  assert.fail('Temporary Lunaflix did not respond');
 }
 const oldToken=await session();
 await launch('-Watch');
 assert.equal((await starts()).length,1);
 await writeFile(at('crash'),'');
 for(let i=0;i<120&&(await starts()).length<3;i++)await wait(50);
 const ids=await starts();
 assert.equal(ids.length,3);
 assert.notEqual(await session(),oldToken);
 const source=await readFile(new URL('../app/public/app.js',import.meta.url),'utf8');
 const post=vm.runInNewContext(source.slice(source.indexOf('async function post('),source.indexOf('function watched('))+';post',{
  token:oldToken,roomKey:'',viewerHeaders:()=>({}),
  fetch:(url,opts)=>fetch(base+url,{...opts,headers:{...opts.headers,Origin:base}})
 });
 await post('scan');
 assert.ok((await fetch(base+'/api/library')).ok);
 const crash=JSON.parse(await readFile(at('data/server-crash.json'),'utf8'));
 assert.equal(crash.exitCode,17);
 assert.equal(crash.pid,Number(ids[1]));
 assert.equal(crash.retrySeconds,2);
 await launch('-Stop');
 await first;
 assert.throws(()=>process.kill(Number(ids[2]),0),{code:'ESRCH'});
 assert.deepEqual(await starts(),ids);
 await writeFile(at('server.mjs'),'process.exit(0);');
 await launch('-Watch');
});
