import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {installedMobile,saveDownload,readDownload,savedTitles,deleteDownload,savedPosition,savePosition} from '../app/public/phone-storage.js';

test('only a secure, installed mobile window offers downloads',()=>{
 const phone=(userAgent,standalone,options={})=>installedMobile({
  isSecureContext:true,navigator:{userAgent,...options},matchMedia:()=>({matches:standalone})
 });
 assert.equal(phone('Android',false),false);
 assert.equal(phone('Android',true),true);
 assert.equal(phone('iPhone',false,{standalone:true}),true);
 assert.equal(phone('Mozilla',true,{platform:'MacIntel',maxTouchPoints:5}),true);
 assert.equal(phone('Windows NT',true),false);
 assert.equal(installedMobile({isSecureContext:false,navigator:{userAgent:'Android',standalone:true}}),false);
});

test('offline shell serves only local static files and upgrades never evict saved posters',async()=>{
 const events={},removed=[],cached=[];
 const script=await readFile(new URL('../app/public/phone-worker.js',import.meta.url),'utf8');
 const origin='https://lunaflix.local',paths=['/','/phone.js','/phone-player.svg'];
 const self={location:{origin},phoneShell:{name:'lunaflix-shell-new',paths},
  addEventListener(type,fn){events[type]=fn;},skipWaiting(){},clients:{claim(){}}};
 const caches={
  keys:async()=>['lunaflix-shell-old','lunaflix-shell-new','lunaflix-saved-posters'],
  delete:async key=>removed.push(key),
  open:async()=>({addAll:async list=>cached.push(...list),match:path=>cached.includes(path)?new Response(path):null})
 };
 vm.runInNewContext(script,{self,caches,URL,Response,fetch:()=>assert.fail('Expected a cached asset')});
 for(const event of ['install','activate']){
  let done;
  events[event]({waitUntil:work=>{done=work;}});
  await done;
 }
 assert.deepEqual(removed,['lunaflix-shell-old']);
 function request(url,method='GET'){
  let response;
  events.fetch({request:{url:new URL(url,origin).href,method,mode:url==='/'?'navigate':'cors'},
   respondWith:result=>{response=result;}});
  return response;
 }
 assert.equal(await (await request('/')).text(),'/');
 assert.equal(await (await request('/phone-player.svg?v=2')).text(),'/phone-player.svg');
 for(const url of ['/api/catalogue','/api/login','/video/123','/artwork/movie-1-poster.jpg','https://other.test/phone.js'])
  assert.equal(request(url),undefined);
 assert.equal(request('/phone.js','POST'),undefined);
});

// A small in-memory implementation of the asynchronous directory and
// synchronous worker handles exercises short transfers and incomplete writes.
class Folder extends Map{
 kind='directory';
 async getDirectoryHandle(key,{create}={}){
  if(!this.has(key)&&create)this.set(key,new Folder());
  if(!this.has(key))throw new DOMException('Missing','NotFoundError');
  return this.get(key);
 }
 async getFileHandle(key,{create}={}){
  if(!this.has(key)&&!create)throw new DOMException('Missing','NotFoundError');
  return {
   getFile:async()=>new Blob([this.get(key)]),
   createSyncAccessHandle:async()=>({
    truncate:()=>this.set(key,Buffer.alloc(0)),
    write:(chunk,{at})=>{
     assert.equal(this.get(key).length,at);
     this.set(key,Buffer.concat([this.get(key),chunk]));
     return chunk.length;
    },flush(){},close(){}
   })
  };
 }
 async removeEntry(key){this.delete(key);}
}
const file={id:'a'.repeat(24),groupId:'b'.repeat(24),kind:'series',title:'Show',season:2,episode:4,private:'not for offline use'};
function storage(t){
 const root=new Folder();
 const space={quota:1000,usage:0};
 const local=new Map();
 for(const [object,key,value] of [
  [navigator,'storage',{getDirectory:async()=>root,estimate:async()=>space}],
  [navigator,'locks',{request:async(id,options,run)=>run({})}],
  [globalThis,'localStorage',{getItem:id=>local.get(id),setItem:(id,v)=>local.set(id,v),removeItem:id=>local.delete(id)}]
 ]){
  const old=Object.getOwnPropertyDescriptor(object,key);
  Object.defineProperty(object,key,{value,configurable:true});
  t.after(()=>{if(old)Object.defineProperty(object,key,old);else delete object[key];});
 }
 return {root,space};
}
const video=(size=6,status=200)=>new Response(new ReadableStream({start(controller){
 for(const part of ['abc','def'])controller.enqueue(new TextEncoder().encode(part));
 controller.close();
}}),{status,headers:{'Content-Type':'video/mp4','Content-Length':String(size)}});

test('saved episodes and local positions survive replay and completion until manual deletion',async t=>{
 const {root}=storage(t),progress=[];
 await saveDownload(file,video(),new AbortController().signal,n=>progress.push(n));
 assert.deepEqual(progress,[3,6]);
 const [saved]=await savedTitles();
 assert.equal(saved.episode,4);assert.equal(saved.private,undefined);
 savePosition(file.id,3.5);assert.equal(savedPosition(file.id),3.5);
 savePosition(file.id,0);assert.equal(savedPosition(file.id),0);
 const directory=await root.getDirectoryHandle('lunaflix-downloads');
 assert.equal(await (await readDownload(directory,file.id)).video.text(),'abcdef');
 await assert.rejects(saveDownload(file,video(),new AbortController().signal),/previous copy/);
 assert.deepEqual(await savedTitles(),[saved]);
 await deleteDownload(file.id);
 assert.deepEqual(await savedTitles(),[]);
});

test('quota, cancellation, partial responses and wrong sizes never publish incomplete videos',async t=>{
 const {space}=storage(t);
 const run=(response,job=new AbortController())=>saveDownload(file,response,job.signal,()=>job.abort());
 await assert.rejects(run(video()),{name:'AbortError'});
 await assert.rejects(run(video(6,206)),/complete video/);
 await assert.rejects(saveDownload(file,video(7),new AbortController().signal),/interrupted/);
 await assert.rejects(saveDownload(file,video(4),new AbortController().signal),/size changed/);
 space.quota=5;
 await assert.rejects(run(video()),/Not enough room/);
 assert.deepEqual(await savedTitles(),[]);
});
