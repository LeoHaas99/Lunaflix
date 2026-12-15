import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createPhoneServer,validPhoneCode} from '../app/phone.mjs';
import {continueFor} from '../app/public/continue.js';
import {Profiles} from '../app/profiles.mjs';

test('a shorter phone code requires an explicit local opt-in',()=>{
 assert.equal(validPhoneCode('x'.repeat(20)),true);
 assert.equal(validPhoneCode('x'.repeat(19)),false);
 assert.equal(validPhoneCode('x'.repeat(10),'true'),false);
 assert.equal(validPhoneCode('x'.repeat(10),true),true);
 assert.equal(validPhoneCode('x'.repeat(9),true),false);
 assert.equal(validPhoneCode(undefined,true),false);
});

test('phone login throttles repeated failures and resets on success or timeout',async t=>{
 const password='test-code!';
 const server=createPhoneServer({host:'127.0.0.1',password,data:os.tmpdir()});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const login=async code=>{
  const response=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password:code})});
  await response.json();
  return response.status;
 };
 t.mock.timers.enable({apis:['setTimeout']});
 assert.equal(await login('wrong'),401);
 assert.equal(await login(password),200);
 for(let i=0;i<5;i++)assert.equal(await login('wrong'),401);
 assert.equal(await login(password),429);
 t.mock.timers.tick(60000);
 assert.equal(await login(password),200);
});

test('phone access protects the library, supports video seeking and shares viewer history',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-phone-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const item={id:'0123456789abcdef01234567',groupId:'film',kind:'movie',title:'Film',path:path.join(data,'film.mp4')};
 const episode={...item,id:'1123456789abcdef01234567',groupId:'show',kind:'series',season:1,episode:1};
 const nextEpisode={...episode,id:'2123456789abcdef01234567',episode:2};
 const files=[item,episode,nextEpisode];
 await writeFile(item.path,'0123456789');
 const profiles=new Profiles((_,fallback)=>fallback,()=>{},files);
 const guest=profiles.add('Guest');
 const password='phone fixture access code';
 const server=createPhoneServer({
  host:'127.0.0.1',password,publicDir:fileURLToPath(new URL('../app/public/',import.meta.url)),data,
  items:()=>files,artwork:()=>({}),profiles,cache:()=>({}),ready:async()=>{},onProgress:()=>{},
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(route,body,headers={})=>fetch(base+route,{method:'POST',headers:{Origin:base,...headers},body:JSON.stringify(body)});
 assert.equal((await fetch(base)).status,200);
 assert.equal((await fetch(base+'/continue.js')).status,200);
 assert.equal((await fetch(base+'/api/catalogue')).status,401);
 assert.equal((await post('/api/login',{password},{Origin:'http://example.com'})).status,403);
 assert.equal((await post('/api/login',{password:'wrong'})).status,401);
 const login=await post('/api/login',{password});
 assert.equal(login.status,200);
 const headers={Cookie:login.headers.get('set-cookie').split(';')[0],'X-Lunaflix-Profile':guest.id};
 const {items}=await (await fetch(base+'/api/catalogue',{headers})).json();
 assert.equal(items[0].path,undefined);
 assert.equal((await fetch(base+'/api/session',{headers})).status,404);
 const range=await fetch(base+'/video/'+item.id,{headers:{...headers,Range:'bytes=2-5'}});
 assert.equal(range.status,206);
 assert.equal(range.headers.get('content-range'),'bytes 2-5/10');
 assert.equal(await range.text(),'2345');
 assert.equal((await fetch(base+'/video/'+item.id,{headers:{...headers,Range:'bytes=10-'}})).status,416);
 assert.equal((await post('/api/history',{id:item.id,position:300,duration:2000},headers)).status,200);
 assert.equal(profiles.startTime(profiles.get(guest.id),item.id,{}),300);
 assert.equal(profiles.startTime(profiles.get(),item.id,{}),0);
 const completion={id:item.id,position:2000,duration:2000,ended:true};
 await post('/api/history',completion,headers);
 const {confirmations}=await (await post('/api/history',completion,headers)).json();
 assert.equal(confirmations.length,1);
 const {states}=await (await post('/api/history',{key:confirmations[0].key,watched:true},headers)).json();
 assert.equal(states.film.watched,true);
 assert.equal(profiles.get().states.film,undefined);
 const watchedEpisode=await post('/api/history',{id:episode.id,position:90,duration:90,ended:true},headers);
 const {positions}=await watchedEpisode.json();
 const next=continueFor({kind:'series',files:[episode,nextEpisode]},positions);
 assert.equal(next?.file.id,nextEpisode.id);
 assert.equal(next.nextUp,true);
});
