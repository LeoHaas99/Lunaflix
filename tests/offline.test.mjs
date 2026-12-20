import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {installedMobile,saveDownload,readDownload,savedTitles,deleteDownload,savedPosition,savePosition,
 pendingDownloads,saveQueue,resumeDownload} from '../app/public/phone-storage.js';
import {downloadSelection,estimateDownload} from '../app/public/phone-downloads.js';
import {downloadSizes,preparationProgress,rememberPrepared,matchesPrepared} from '../app/phone-media.mjs';

test('only a finalized, unchanged PC copy matches the same source and quality after restart',async t=>{
 const data=await mkdtemp(path.join(tmpdir(),'lunaflix-prepared-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const file=path.join(data,'phone-prepared.mp4');
 const key='movie|size|timestamp|false||720';
 await writeFile(file,'finished');
 assert.equal(await matchesPrepared(file,key),false);
 await rememberPrepared(file,key);
 assert.equal(await matchesPrepared(file,key),true);
 assert.equal(await matchesPrepared(file,key.replace('720','1080')),false);
 assert.equal(await matchesPrepared(file,key.replace('movie','episode')),false);
 await writeFile(file,'partial');
 assert.equal(await matchesPrepared(file,key),false);
});

test('episode, season and full-show downloads skip saved and queued episodes before estimating',async()=>{
 const files=[0,1,1,2,2,null].map((season,id)=>({id:String(id),season,sourceBytes:100*(id+1)}));
 const choose=(scope,season,id)=>downloadSelection(files,scope,season,id,new Map([['1',{}]]),new Map([['3',{}]]));
 assert.deepEqual(choose('episode','1','2').missing,[files[2]]);
 assert.deepEqual(choose('episode','2','3').missing,[]);
 assert.deepEqual(choose('season','1'),{selected:[files[1],files[2]],missing:[files[2]]});
 assert.deepEqual(choose('season','0').missing,[files[0]]);
 assert.deepEqual(choose('season','').missing,[files[5]]);
 const {missing}=choose('show');
 assert.deepEqual(missing,[files[0],files[2],files[4],files[5]]);
 const probes=[];
 const probe=async id=>{probes.push(id);return {estimates:{720:250,1080:500},ready:'720'};};
 assert.deepEqual(await estimateDownload(missing,probe),{sizes:{720:750,1080:1500}});
 assert.deepEqual(probes,['4']);
 assert.deepEqual(await estimateDownload([files[4]],probe),{sizes:{720:250,1080:500},ready:'720'});
});

test('download sizes use encoder limits for conversions and stream sizes for copies',()=>{
 const video={codec_type:'video',codec_name:'h264',level:41,pix_fmt:'yuv420p',width:1920,height:1080};
 const source={streams:[video,{codec_type:'audio',codec_name:'ac3'}],duration:100,size:95000000};
 const sizes=downloadSizes(source);
 assert.equal(sizes[480],Math.ceil(100*(2e6+128000)/8*1.01));
 assert.equal(sizes[720],Math.ceil(100*(5e6+128000)/8*1.01));
 assert.equal(sizes[1080],source.size);
 video.bit_rate='6000000';
 assert.equal(downloadSizes(source)[1080],Math.ceil(100*(6e6+128000)/8*1.01));
 assert.equal(downloadSizes({...source,duration:NaN})[720],null);
});

test('phone preparation reports encoded time and leaves the last percent for MP4 finalization',()=>{
 assert.deepEqual(preparationProgress('out_time_us=37500000',150),{seconds:37,percent:25});
 assert.equal(preparationProgress('out_time_us=160000000',150).percent,99);
 assert.deepEqual(preparationProgress('out_time_us=1500000',NaN),{seconds:1,percent:undefined});
 for(const line of ['out_time_us=N/A','out_time_us=-20','out_time_ms=5000000','progress=end'])
  assert.equal(preparationProgress(line,100),undefined);
});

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

test('reloads retain download order and quality without saving cancelled jobs or catalogue records',t=>{
 storage(t);
 const other={...file,id:'b'.repeat(24)};
 assert.equal(saveQueue([{file,quality:'1080'},{file:other,quality:'480'},
  {file:{id:'c'.repeat(24)},quality:'720',cancelled:true}]),true);
 assert.deepEqual(pendingDownloads(),[{id:file.id,quality:'1080'},{id:other.id,quality:'480'}]);
 saveQueue([]);
 assert.deepEqual(pendingDownloads(),[]);
});

test('a restarted writer reclaims an interrupted transfer and keeps a completed copy',async t=>{
 const {root}=storage(t);
 const folder=await root.getDirectoryHandle('lunaflix-downloads',{create:true});
 const partial=await folder.getDirectoryHandle(file.id,{create:true});
 partial.set('video.mp4',Buffer.from('abc'));
 assert.equal(await resumeDownload(folder,file.id),undefined);
 assert.equal(folder.has(file.id),false);
 await saveDownload(file,video(),new AbortController().signal);
 assert.deepEqual(await resumeDownload(folder,file.id),(await savedTitles())[0]);
 assert.equal(await (await readDownload(folder,file.id)).video.text(),'abcdef');
});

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
