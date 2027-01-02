import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {installedMobile,estimatedSpace,preferDirectSave,saveDownload,readDownload,savedTitles,deleteDownload,savedPosition,savePosition,
 pendingDownloads,saveQueue,resumeDownload,partialDownload,writeJSON,readJSON,markDownload,
 fetchExtras,saveExtras,savedExtras,removeArtwork,applyDownloadHistory,loadInitialHistory} from '../app/public/phone-storage.js';
import {offlineGroups,selectDownloads,offlineHistory,savedFileInfo} from '../app/public/phone-offline.js';
import {deliverHistory,downloadHistory,refreshCopies} from '../app/public/phone-sync.js';
import {backgroundViewer,readRefresh,refreshTag,rememberViewer,saveRefresh,scheduleRefresh} from '../app/public/phone-refresh.js';
import {saveSubtitles,subtitleInfo,localSubtitles,showSubtitleImages} from '../app/public/phone-subtitles.js';
import {downloadSelection,downloadQuality,estimateDownload} from '../app/public/phone-downloads.js';
import {mediaTypes} from '../app/public/phone-formats.js';
import {runDownload} from '../app/public/phone-transfer.js';
import {saveParts} from '../app/public/phone-parts.js';
import {downloadParts,phoneTransfers} from '../app/phone-transfers.mjs';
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
 const custom=downloadSelection(files,'choose','2',null,new Set(['2']),new Set(['3']),new Set(['1','2','3','4']));
 assert.deepEqual(custom.missing,[files[1],files[4]]);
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
 assert.equal(phone('X11 Linux',true,{userAgentData:{mobile:false,platform:'Android'}}),true);
 assert.equal(phone('iPhone',false,{standalone:true}),true);
 assert.equal(phone('Mozilla',true,{platform:'MacIntel',maxTouchPoints:5}),true);
 assert.equal(phone('Windows NT',true),false);
 assert.equal(installedMobile({isSecureContext:false,navigator:{userAgent:'Android',standalone:true}}),false);
});

test('offline shell serves only local static files and upgrades never evict saved posters',async()=>{
 const events={},removed=[],cached=[];
 const script=await readFile(new URL('../app/public/phone-worker.js',import.meta.url),'utf8');
 const origin='https://lunaflix.local',paths=['/','/phone.js','/phone-player.svg','/icons.svg'];
 const self={location:{origin},phoneShell:{name:'lunaflix-shell-new',paths},
  addEventListener(type,fn){events[type]=fn;},skipWaiting(){},clients:{claim(){}}};
 const caches={
  keys:async()=>['lunaflix-shell-old','lunaflix-shell-new','lunaflix-saved-posters'],
  delete:async key=>removed.push(key),
  open:async()=>({addAll:async list=>{
   const sprite=list.find(entry=>entry.url===origin+'/icons.svg');
   assert.equal(sprite?.cache,'reload');
   cached.push(...list.map(entry=>entry.url?new URL(entry.url).pathname:entry));
  },match:path=>cached.includes(path)?new Response(path):null})
 };
 vm.runInNewContext(script,{self,caches,URL,Request,Response,fetch:()=>assert.fail('Expected a cached asset')});
 for(const event of ['install','activate']){
  let done;
  events[event]({waitUntil:work=>{done=work;}});
  await done;
 }
 assert.deepEqual(removed,['lunaflix-shell-old']);
 function request(url,method='GET',destination=''){
  let response;
  events.fetch({request:{url:new URL(url,origin).href,method,destination,mode:url==='/'?'navigate':'cors'},
   respondWith:result=>{response=result;}});
  return response;
 }
 assert.equal(await (await request('/')).text(),'/');
 assert.equal(await (await request('/phone-player.svg?v=2')).text(),'/phone-player.svg');
 assert.equal(await (await request('/icons.svg?v=2')).text(),'/icons.svg');
 for(const url of ['/api/catalogue','/api/login','/video/123','/artwork/movie-1-poster.jpg','https://other.test/phone.js'])
  assert.equal(request(url),undefined);
 assert.equal(request('/phone.js','POST'),undefined);
 const poster='/saved-poster/'+'a'.repeat(24);
 assert.equal(request(poster),undefined);
 assert.equal(request('https://other.test'+poster,'GET','image'),undefined);
 assert.equal(request('/saved-info/'+'a'.repeat(24),'GET','image'),undefined);
 assert.equal((await request(poster,'GET','image')).status,404);
 cached.push(poster);
 assert.equal(await (await request(poster,'GET','image')).text(),poster);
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
   createWritable:async({keepExistingData}={})=>{
    let data=keepExistingData?this.get(key):Buffer.alloc(0);
    return {
     truncate:async offset=>{data=data.subarray(0,offset);},
     seek:async offset=>assert.equal(offset,data.length),
     write:async part=>{
      if(part.type==='write'){
       const chunk=Buffer.from(await part.data.arrayBuffer());
       const result=Buffer.alloc(Math.max(data.length,part.position+chunk.length));
       data.copy(result);chunk.copy(result,part.position);data=result;
       return;
      }
      const chunk=typeof part==='string'?Buffer.from(part):Buffer.from(await part.arrayBuffer());
      data=Buffer.concat([data,chunk]);
     },
     close:async()=>this.set(key,data)
    };
   },
   createSyncAccessHandle:async()=>({
    truncate:offset=>this.set(key,offset?this.get(key).subarray(0,offset):Buffer.alloc(0)),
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
  [navigator,'locks',{request:async(id,options,run)=>(run??options)({})}],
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
 assert.equal(saveQueue([{file,quality:'1080',viewer:'main',audio:'de'},{file:other,quality:'480'},
  {file:{id:'c'.repeat(24)},quality:'720',cancelled:true}]),true);
 assert.deepEqual(pendingDownloads(),[{id:file.id,quality:'1080',viewer:'main',audio:'de'},{id:other.id,quality:'480'}]);
 const direct={id:file.id,quality:'rtx-1080',download:'d'.repeat(32),foreground:true};
 saveQueue([direct]);
 assert.deepEqual(pendingDownloads(),[direct]);
 saveQueue([]);
 assert.deepEqual(pendingDownloads(),[]);
});

test('progressive MP4 transfers overlap encoding, resume and patch the verified header last',async t=>{
 const {root}=storage(t);
 const folder=await root.getDirectoryHandle('lunaflix-downloads',{create:true});
 const plan=downloadParts(48),mp4=Buffer.alloc(1600000,0x31);
 plan.progress('total_size=1200000');
 plan.progress('out_time_us=7000000',7);
 assert.ok(plan.range(0).end>65536);
 assert.equal(plan.range(1),null);
 assert.equal(plan.range(2),null);
 const part=i=>{
  const range=plan.range(i);
  if(!range)throw new TypeError('Interrupted');
  const {start,end,total}=range;
  return new Response(mp4.subarray(start,end),{headers:{
   ETag:plan.layout.etag,'X-Video-Offset':start,'Content-Length':end-start,...(total?{'X-Video-Size':total}:{})
  }});
 };
 const movie={...file,quality:'rtx-1080'};
 await assert.rejects(saveParts(folder,movie,plan.layout,part),/Interrupted/);
 assert.equal((await partialDownload(folder,file.id)).part,1);
 assert.equal((await savedTitles())[0].incomplete,true);
 mp4.fill(0x47,0,65536);
 plan.complete(mp4.length);
 const calls=[];
 const saved=await saveParts(folder,movie,plan.layout,i=>{calls.push(i);return part(i);});
 assert.deepEqual(calls,[1,2]);
 assert.equal(saved.size,mp4.length);
 assert.deepEqual(Buffer.from(await (await readDownload(folder,file.id)).video.arrayBuffer()),mp4);
 assert.equal(await partialDownload(folder,file.id),undefined);
});

test('a stale or missing first MP4 block cannot publish a download, including a tiny file',async t=>{
 const {root}=storage(t);
 const folder=await root.getDirectoryHandle('lunaflix-downloads',{create:true});
 const plan=downloadParts(2);
 plan.complete(256);
 const read=(i,tag)=>{
  const {start,end,total}=plan.range(i);
  return new Response(Buffer.alloc(end-start),{headers:{'X-Video-Offset':start,
   'X-Video-Size':total,'Content-Length':end-start,ETag:tag||plan.layout.etag}});
 };
 await assert.rejects(saveParts(folder,file,plan.layout,i=>read(i,i===2?'"stale"':null)),/Incomplete/);
 assert.equal((await savedTitles())[0].incomplete,true);
 assert.equal((await saveParts(folder,file,plan.layout,i=>read(i))).size,256);
});

test('PC and mobile cancellations close readers, release only the last owner and reject stale retries',()=>{
 const downloads=phoneTransfers();
 const first='c'.repeat(32),second='d'.repeat(32);
 let killed=0,closed=0;
 const prep={state:'pending',percent:38,cancel(){killed++;}};
 const job=downloads.start(first,file,'rtx-1080');
 job.preparation=downloads.start(second,file,'rtx-1080').preparation=prep;
 job.responses.add({destroy(){closed++;}});
 assert.equal(downloads.list()[0].percent,38);
 assert.equal(downloads.list()[0].title,'Show · S2 E4');
 assert.equal(downloads.cancel(first),true);
 assert.equal(closed,1);
 assert.equal(killed,0);
 assert.equal(downloads.start(first,file,'rtx-1080'),undefined);
 assert.equal(downloads.state(first).state,'cancelled');
 assert.equal(downloads.cancel(second),true);
 assert.equal(killed,1);
 assert.deepEqual(downloads.list(),[]);
 downloads.close();
});

test('full resolution downloads are opt-in and both HDR10 and RTX sizes survive restart',t=>{
 storage(t);
 assert.equal(downloadQuality(null,'original'),'1080');
 assert.equal(downloadQuality(null,'auto'),'720');
 assert.equal(downloadQuality(null,'hdr10'),'hdr10-1080');
 assert.equal(downloadQuality(null,'hdr10-1080'),'hdr10-1080');
 assert.equal(downloadQuality('720','hdr10-1080'),'720');
 assert.match(savedFileInfo({quality:'hdr10-1080',size:12345}),/^1080p HDR10 · /);
 assert.match(savedFileInfo({quality:'rtx-1080',size:12345}),/^1080p RTX HDR · /);
 const jobs=['original','hdr10','hdr10-1080','rtx','rtx-1080'].map((quality,i)=>({id:String(i).repeat(24),quality}));
 saveQueue(jobs);
 assert.deepEqual(pendingDownloads(),jobs);
 for(const {quality} of jobs)assert.equal(downloadQuality(quality,'480'),quality);
});

test('Original goes straight to the source even when conversion is available',async t=>{
 storage(t);
 const events=[];
 const worker=class{
  postMessage({file,url}){
   events.push([file.quality,url]);
   this.onmessage({data:{saved:file}});
  }
  terminate(){}
 };
 const original=Object.getOwnPropertyDescriptor(navigator,'serviceWorker');
 Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve({})}});
 t.after(()=>{
  if(original)Object.defineProperty(navigator,'serviceWorker',original);
  else delete navigator.serviceWorker;
  delete globalThis.Worker;
 });
 globalThis.Worker=worker;
 t.mock.method(globalThis,'fetch',()=>assert.fail('Original must not prepare a converted copy'));
 const saved=await runDownload({file,quality:'original'},new AbortController().signal,()=>{});
 assert.equal(saved.quality,'original');
 assert.deepEqual(events,[['original','/video/'+file.id+'?original=1']]);
});

test('every original container preserves the same bytes across a broken transfer and an offline reopen',async t=>{
 const {root}=storage(t);
 const signal=new AbortController().signal;
 const contents=Buffer.from([0,255,0,1,7,0,180,55,98]);
 for(const [format,type] of Object.entries(mediaTypes)){
  const headers={'Content-Type':type,'Content-Length':'9','ETag':'"source"'};
  const original={...file,quality:'original',originalLanguage:'ja'};
  await assert.rejects(saveDownload(original,new Response(contents.subarray(0,5),{headers}),signal),/interrupted/);
  const folder=await root.getDirectoryHandle('lunaflix-downloads');
  const partial=await partialDownload(folder,file.id);
  assert.equal(partial.offset,5);
  const tail=new Response(contents.subarray(5),{status:206,headers:{...headers,'Content-Length':'4','Content-Range':'bytes 5-8/9'}});
  await saveDownload(original,tail,signal,null,partial);
  const saved=await readDownload(folder,file.id);
  assert.equal(saved.file.format,format);
  assert.equal(saved.file.originalLanguage,'ja');
  assert.equal(saved.video.type,format==='m4v'?'video/mp4':type);
  assert.deepEqual(Buffer.from(await saved.video.arrayBuffer()),contents);
  await deleteDownload(file.id);
 }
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
 await saveDownload({...file,audioLanguage:'ko'},video(),new AbortController().signal,n=>progress.push(n));
 assert.deepEqual(progress,[3,6]);
 const [saved]=await savedTitles();
 assert.equal(saved.audioLanguage,'ko');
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

test('fixed Chromium quotas are hidden and large prepared videos use a single copy',async()=>{
 const usage=123456789,gib=1024**3;
 for(const rounded of [10,8]){
  const free=await estimatedSpace({estimate:async()=>({quota:usage+rounded*gib,usage})});
  assert.equal(free,undefined);
  assert.equal(preferDirectSave(11009350156,free),true);
  assert.equal(preferDirectSave(gib,free),false);
 }
 assert.equal(await estimatedSpace({estimate:async()=>({quota:120,usage:23})}),97);
 assert.equal(await estimatedSpace({estimate:async()=>({quota:120,usage:123})}),0);
 assert.equal(await estimatedSpace({estimate:async()=>({quota:120})}),undefined);
 assert.equal(await estimatedSpace({estimate:async()=>{throw Error('Unavailable');}}),undefined);
 assert.equal(await estimatedSpace({}),undefined);
 assert.equal(preferDirectSave(60,100),true);
 assert.equal(preferDirectSave(60,100,20),false);
});

test('a partial is visible with its byte count and a stale cleanup cannot delete a completed movie',async t=>{
 const {root}=storage(t);
 const signal=new AbortController().signal;
 await assert.rejects(saveDownload(file,fragment('abc'),signal),/interrupted/);
 const partial=(await savedTitles())[0];
 assert.equal(partial.incomplete,true);
 assert.equal(partial.size,3);
 const folder=await root.getDirectoryHandle('lunaflix-downloads');
 await saveDownload(file,fragment('def','bytes 3-5/6'),signal,()=>{},await partialDownload(folder,file.id));
 await assert.rejects(deleteDownload(file.id,true),/finished/);
 assert.equal((await savedTitles())[0].size,6);
});

test('an underestimated quota never blocks a successful write',async t=>{
 const {space}=storage(t);
 space.quota=5;
 const saved=await saveDownload(file,video(),new AbortController().signal);
 assert.equal(saved.size,6);
 assert.equal((await savedTitles())[0].size,6);
});

test('quota, cancellation, partial responses and wrong sizes never publish incomplete videos',async t=>{
 storage(t);
 const run=(response,job=new AbortController())=>saveDownload(file,response,job.signal,()=>job.abort());
 await assert.rejects(run(video()),{name:'AbortError'});
 await assert.rejects(run(video(6,206)),/complete video/);
 await assert.rejects(saveDownload(file,video(7),new AbortController().signal),/interrupted/);
 await assert.rejects(saveDownload(file,video(4),new AbortController().signal),/size changed/);
 t.mock.method(Folder.prototype,'set',function(name,data){
  if(name==='video.mp4'&&data.length)throw new DOMException('Disk full','QuotaExceededError');
  return Map.prototype.set.call(this,name,data);
 });
 await assert.rejects(run(video()),{name:'QuotaExceededError'});
 assert.deepEqual(await savedTitles(),[]);
});

const fragment=(text,range,etag='"v1"')=>new Response(text,{status:range?206:200,headers:{
 'Content-Type':'video/mp4',ETag:etag,'Content-Length':range?String(text.length):'6',
 ...(range?{'Content-Range':range}:{})
}});

test('a partial file resumes at its byte offset only with matching range, size, format and validator',async t=>{
 const {root}=storage(t),{signal}=new AbortController();
 await assert.rejects(saveDownload(file,fragment('abc'),signal),/interrupted/);
 const folder=await root.getDirectoryHandle('lunaflix-downloads');
 assert.equal(await resumeDownload(folder,file.id),undefined);
 const partial=await partialDownload(folder,file.id);
 assert.deepEqual(partial,{offset:3,size:6,etag:'"v1"',format:'mp4'});
 assert.equal((await savedTitles())[0].incomplete,true);
 for(const response of [fragment('def','bytes 2-4/6'),fragment('def','bytes 3-5/6','"v2"'),
  fragment('def','bytes 3-5/7'),fragment('de','bytes 3-4/5')]){
  await assert.rejects(saveDownload(file,response,signal,null,partial),/safely/);
  assert.deepEqual(await partialDownload(folder,file.id),partial);
 }
 const progress=[];
 await saveDownload(file,fragment('def','bytes 3-5/6'),signal,n=>progress.push(n),partial);
 assert.deepEqual(progress,[3,6]);
 assert.equal(await (await readDownload(folder,file.id)).video.text(),'abcdef');
 assert.equal(await partialDownload(folder,file.id),undefined);
});

test('a stale If-Range starts the replacement from byte zero without mixing copies',async t=>{
 const {root}=storage(t),{signal}=new AbortController();
 await assert.rejects(saveDownload(file,fragment('abc'),signal),/interrupted/);
 const folder=await root.getDirectoryHandle('lunaflix-downloads');
 const partial=await partialDownload(folder,file.id);
 await saveDownload(file,fragment('uvwxyz',null,'"v2"'),signal,null,partial);
 assert.equal(await (await readDownload(folder,file.id)).video.text(),'uvwxyz');
});

function subtitleCache(t){
 const entries=new Map();
 const cache={
  match:async key=>entries.get(key)?.clone(),
  put:async(key,value)=>entries.set(key,value),
  delete:async key=>entries.delete(key)
 };
 const previous=Object.getOwnPropertyDescriptor(globalThis,'caches');
 Object.defineProperty(globalThis,'caches',{configurable:true,value:{open:async()=>cache}});
 t.after(()=>{if(previous)Object.defineProperty(globalThis,'caches',previous);else delete globalThis.caches;});
}

test('a closed-app refresh is available offline only to the same viewer and the same downloaded copy',async t=>{
 storage(t);subtitleCache(t);
 const first={...file,downloadedAt:10},second={...file,id:'d'.repeat(24),downloadedAt:30};
 const copies=[first,second];
 const points=new Map([[first,{position:353,updated:123,duration:1800}],[second,{position:427,updated:125,duration:1800}]]);
 await rememberViewer('main');
 assert.equal(await backgroundViewer(),'main');
 assert.equal(await saveRefresh('guest',copies,points,42),false);
 assert.ok(await saveRefresh('main',copies,points,42));
 assert.equal(await readRefresh('guest',copies,()=>true),undefined);
 // A second check occurs during native playback and omits the open title.
 assert.ok(await saveRefresh('main',copies,new Map(),0));
 const held=await readRefresh('main',copies,f=>f!==first);
 assert.deepEqual([...held.changes],[second.id]);
 assert.equal(savedPosition(first.id,'main'),0);
 assert.equal(savedPosition(second.id,'main'),427);
 const saved=await readRefresh('main',copies,()=>true);
 assert.equal(saved.when,42);
 assert.equal(savedPosition(first.id,'main'),353);
 assert.equal(savedPosition(first.id,'guest'),0);
 assert.equal(await readRefresh('main',copies,()=>true),undefined);
 savePosition(first.id,222,1800,false,'main',128);
 const later=new Map([[first,{position:371,updated:126}],[second,{position:500,updated:131}]]);
 await saveRefresh('main',copies,later,61);
 const result=await readRefresh('main',[first,{...second,downloadedAt:40}],()=>true);
 assert.equal(result.changes.size,0);
 assert.equal(savedPosition(first.id,'main'),222);
 assert.equal(savedPosition(second.id,'main'),427);
});

test('automatic checks respect browser eligibility, maintain the schedule and stop after the last deletion',async t=>{
 const previous=Object.getOwnPropertyDescriptor(navigator,'permissions');
 let state='denied';
 Object.defineProperty(navigator,'permissions',{configurable:true,value:{query:async({name})=>{
  assert.equal(name,'periodic-background-sync');
  return {state};
 }}});
 t.after(()=>{if(previous)Object.defineProperty(navigator,'permissions',previous);else delete navigator.permissions;});
 const tags=new Set(),calls=[];
 const worker={periodicSync:{
  getTags:async()=>[...tags],
  register:async(tag,options)=>{calls.push(options.minInterval);tags.add(tag);},
  unregister:async tag=>tags.delete(tag)
 }};
 assert.equal(await scheduleRefresh({},true),false);
 assert.equal(await scheduleRefresh(worker,true),false);
 state='granted';
 assert.equal(await scheduleRefresh(worker,true),true);
 assert.equal(await scheduleRefresh(worker,true),true);
 assert.deepEqual([...tags],[refreshTag]);
 assert.deepEqual(calls,[3600000]);
 await scheduleRefresh(worker,false);
 assert.equal(tags.size,0);
});

test('copies are shared but saved positions, completions and marks belong to the selected viewer',t=>{
 storage(t);
 const files=[{...file,playable:true,size:80}];
 localStorage.setItem('lunaflix-position-'+file.id,'304.5');
 assert.equal(savedPosition(file.id,'main'),304.5);
 assert.equal(savedPosition(file.id,'guest'),0);
 savePosition(file.id,815,1250,false,'guest');
 markDownload(file.id,true,'main');
 assert.equal(offlineGroups(files,'guest')[0].entry.position,815);
 assert.equal(offlineGroups(files,'guest')[0].watched,false);
 assert.equal(offlineGroups(files,'main')[0].entry.position,304.5);
 assert.equal(offlineGroups(files,'main')[0].watched,true);
 savePosition(file.id,0,1250,true,'guest');
 assert.ok(offlineHistory(files,'guest').positions[file.id].completed);
 assert.equal(savedPosition(file.id,'main'),304.5);
});
test('an incoming position can rewind, newer local checkpoints survive and watched changes have their own clock',t=>{
 storage(t);
 const viewer='guest';
 const apply=point=>applyDownloadHistory(file,viewer,point);
 const history=()=>offlineHistory([file],viewer);
 const start={position:333,duration:1800,updated:100,rank:-100};
 assert.equal(apply(start),true);
 assert.equal(apply(start),false);
 assert.equal(savedPosition(file.id,viewer),333);
 assert.equal(savedPosition(file.id,'main'),0);
 assert.equal(apply({...start,position:151,updated:200,rank:-200}),true);
 assert.equal(history().positions[file.id].position,151);
 markDownload(file.id,true,viewer,400);
 savePosition(file.id,450,1800,false,viewer,300);
 assert.equal(apply({...start,watched:false,watchedAt:350}),false);
 assert.equal(savedPosition(file.id,viewer),450);
 assert.equal(history().states[file.id].watched,true);
 assert.ok(apply({watched:false,watchedAt:450}));
 assert.equal(history().states[file.id].watched,false);
 assert.equal(savedPosition(file.id,viewer),450);
 assert.deepEqual(pendingDownloads(),[]);
});
test('synced endings move to the next available episode and an explicit PC reset hides older episodes',t=>{
 storage(t);
 const viewer='main',first={...file,id:'0'.repeat(24),episode:3,playable:true,size:10};
 const files=[first,{...file,size:10,playable:true}];
 const show=()=>offlineGroups(files,viewer)[0];
 applyDownloadHistory(first,viewer,{position:1791,duration:1800,updated:500,rank:-500,watched:true,watchedAt:500});
 assert.equal(savedPosition(first.id,viewer),0);
 assert.equal(show().entry.nextUp,true);
 assert.equal(show().entry.file.id,file.id);
 applyDownloadHistory(file,viewer,{position:608,duration:1800,updated:600,rank:-600});
 assert.equal(show().entry.position,608);
 applyDownloadHistory(file,viewer,{position:0,duration:1800,updated:700,rank:-600});
 assert.equal(savedPosition(file.id,viewer),0);
 assert.equal(show().entry.inProgress,undefined);
 assert.equal(show().entry.nextUp,undefined);
 assert.equal(show().entry.file.id,file.id);
});
test('pulling selected copies batches IDs, ignores late responses and never accepts a different viewer',async t=>{
 storage(t);
 const copies=Array.from({length:130},(_,i)=>({...file,id:i.toString(16).padStart(24,'0')}));
 const scope=new Set(copies),sizes=[];
 const unrelated='f'.repeat(24),sample={position:245,duration:600,updated:400,rank:-400};
 const {changes,playing}=await refreshCopies('main',copies,f=>scope.has(f),async(viewer,ids)=>{
  assert.equal(viewer,'main');
  sizes.push(ids.length);
  scope.delete(copies[0]);
  return {history:Object.fromEntries([...ids,unrelated].map(id=>[id,sample])),playing:ids.length===128};
 });
 assert.deepEqual(sizes,[128,2]);
 assert.equal(changes.size,129);
 assert.ok(playing);
 assert.equal(savedPosition(copies[0].id,'main'),0);
 assert.equal(savedPosition(unrelated,'main'),0);
 assert.equal(savedPosition(copies[1].id,'main'),245);
 await assert.rejects(downloadHistory('main',[file.id],async(url,options)=>{
  assert.equal(url,'/api/history/downloads');
  assert.equal(options.headers['X-Lunaflix-Profile'],'main');
  assert.deepEqual(JSON.parse(options.body),{ids:[file.id]});
  return Response.json({viewer:'guest',history:{}});
 }),/Unexpected profile/);
});
test('a missing PC record never clears a local resume point, including old untimed positions',t=>{
 storage(t);
 localStorage.setItem('lunaflix-position-'+file.id,'187');
 assert.equal(applyDownloadHistory(file,'main',undefined),false);
 assert.equal(applyDownloadHistory(file,'main',{position:0,updated:0,rank:4}),false);
 assert.equal(savedPosition(file.id,'main'),187);
 assert.equal(applyDownloadHistory(file,'main',{position:0,updated:10,rank:4}),true);
 assert.equal(savedPosition(file.id,'main'),0);
});
test('sync groups ordered batches by original viewer and only acknowledges confirmed updates',async()=>{
 const checks=[],ack=[];
 const entries=Array.from({length:19},(_,i)=>({viewer:'A',id:i.toString(16).padStart(24,'0'),at:i+1,watched:true}));
 entries.push({viewer:'B',id:file.id,at:2,watched:false},{viewer:'deleted',id:file.id,at:3,watched:true});
 const result=await deliverHistory(entries.reverse(),done=>ack.push(...done),async(url,options)=>{
  assert.equal(url,'/api/history/offline');
  assert.equal(options.method,'POST');
  const viewer=options.headers['X-Lunaflix-Profile'],{changes}=JSON.parse(options.body);
  checks.push([viewer,changes.length]);
  assert.ok(changes.every((c,i)=>!c.viewer&&(!i||c.at>changes[i-1].at)));
  if(viewer==='deleted')return new Response(null,{status:410});
  return Response.json({results:changes.map(c=>c.at===6?'retry':c.at===7?'newer':'saved')});
 });
 assert.deepEqual(checks,[['A',16],['A',3],['B',1],['deleted',1]]);
 assert.equal(ack.length,20);
 assert.ok(!ack.some(c=>c.at===6));
 assert.ok(result.retry&&result.conflict&&result.removed);
 assert.deepEqual([...result.updated],['A','B']);
});
test('an expired session, malformed receipt or lost connection leaves the queue intact',async()=>{
 const entries=[{viewer:'main',id:file.id,at:1,watched:false}];
 for(const send of [async()=>new Response(null,{status:401}),async()=>Response.json({results:[]}),async()=>{throw Error('asleep');}]){
  let removed=false;
  await assert.rejects(deliverHistory(entries,()=>{removed=true;},send));
  assert.equal(removed,false);
 }
});
test('an offline shelf groups only saved copies, searches episode and director names, and follows local progress',t=>{
 storage(t);
 const first={...file,episode:1,season:1,episodeTitle:'Départ',size:80,playable:true,downloadedAt:5};
 const last={...first,episode:4,season:3,episodeTitle:'Return',size:90,id:'d'.repeat(24)};
 const movie={kind:'movie',title:'A film',year:2002,directors:['Sören'],duration:7000,size:160,
  id:'c'.repeat(24),groupId:'9'.repeat(24),downloadedAt:8,playable:true};
 const list=[last,first,movie,{id:'e'.repeat(24),incomplete:true}];
 localStorage.setItem('lunaflix-position-'+movie.id,'209.5');
 savePosition(first.id,90,1200);
 const groups=offlineGroups(list);
 assert.equal(groups.length,2);
 assert.equal(groups[0].size,170);
 assert.deepEqual(groups[0].files.map(f=>f.id),[first.id,last.id]);
 assert.ok(groups[0].files.every(f=>f.offline));
 assert.equal(groups[0].entry.file.id,first.id);
 assert.equal(selectDownloads(groups,'','depart','title')[0].id,first.groupId);
 assert.equal(selectDownloads(groups,'movie','soren','title')[0].entry.position,209.5);
 assert.equal(selectDownloads(groups,'','', 'recent')[0].id,movie.groupId);
 assert.equal(selectDownloads(groups,'','', 'size')[0].id,first.groupId);
 assert.equal(selectDownloads(groups,'progress','','watched').length,2);
 markDownload(first.id,true);
 assert.equal(savedPosition(first.id),90);
 savePosition(first.id,0,1200,true);
 const [show]=offlineGroups(list);
 assert.equal(show.entry.file.id,last.id);
 assert.ok(show.entry.nextUp);
 assert.equal(offlineHistory([first]).states[first.id].watched,true);
 assert.equal(offlineGroups([movie])[0].entry.duration,7000);
});

test('art and selective guide backfill preserve old video and progress, sharing covers until the last episode is deleted',async t=>{
 storage(t);
 subtitleCache(t);
 await saveDownload(file,video(),new AbortController().signal);
 savePosition(file.id,75);
 const source={...file,poster:'/artwork/tv-12-poster.jpg',backdrop:'/artwork/tv-12-backdrop.jpg',seriesYear:'2020'};
 const requests=[];
 t.mock.method(globalThis,'fetch',async url=>{
  requests.push(url);
  if(url.startsWith('/api/season/'))return Response.json({overview:'The show.',episodes:{
   4:{title:'Return',summary:'Arrival.',duration:1800,still:'https://example.test/private.jpg'},
   5:{title:'Unselected episode'}
  }});
  return new Response('image',{headers:{'Content-Type':'image/jpeg'}});
 });
 await saveExtras(await fetchExtras(source,true));
 const extras=await savedExtras(file);
 assert.deepEqual(extras,{overview:'The show.',seriesYear:'2020',episodeTitle:'Return',summary:'Arrival.',duration:1800,
  poster:'/saved-poster/'+file.groupId,backdrop:'/saved-backdrop/'+file.groupId,still:'/saved-still/'+file.id});
 assert.equal((await savedTitles())[0].size,6);
 assert.equal(savedPosition(file.id),75);
 requests.length=0;
 assert.deepEqual(await fetchExtras(source,true),[]);
 assert.deepEqual(requests,[]);
 await deleteDownload(file.id);
 assert.deepEqual(await savedExtras(file),{poster:extras.poster,backdrop:extras.backdrop});
 await removeArtwork(file.groupId);
 assert.deepEqual(await savedExtras(file),{});
});

test('movie backfill ignores unrelated URLs and never stores other recommendations or paths',async t=>{
 storage(t);
 subtitleCache(t);
 const movie={...file,kind:'movie',poster:'https://example.test/movie-1-poster.jpg',backdrop:'/api/catalogue'};
 const requests=[];
 t.mock.method(globalThis,'fetch',async url=>{
  requests.push(url);
  return Response.json({overview:'Film',year:2020,duration:7123,directors:['Lee'],more:{ids:['other']},path:'private'});
 });
 await saveExtras(await fetchExtras(movie,true));
 assert.deepEqual(requests,['/api/movie/'+movie.id]);
 assert.deepEqual(await savedExtras(movie),{overview:'Film',year:2020,duration:7123,directors:['Lee']});
});

function bundle(body,headers={}){
 const track={id:'b'.repeat(24),label:'English',language:'en',size:Buffer.byteLength(body)};
 const index=Buffer.from(JSON.stringify([track])),prefix=Buffer.alloc(4);
 prefix.writeUInt32BE(index.length);
 const bytes=Buffer.concat([prefix,index,Buffer.from(body)]);
 return new Response(bytes,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(bytes.length),
  'X-Subtitle-Count':'1',ETag:'"first"',...headers}});
}

test('adding or refreshing captions keeps the saved video and position, even on an interrupted refresh',async t=>{
 const {root}=storage(t);
 subtitleCache(t);
 await saveDownload(file,video(),new AbortController().signal);
 savePosition(file.id,75);
 assert.deepEqual(await localSubtitles(file.id),{tracks:[]});
 const text='WEBVTT\n\n00:00.000 --> 00:04.500\nHéllo';
 await saveSubtitles(file.id,bundle(text));
 assert.equal((await subtitleInfo(file.id)).etag,'"first"');
 await assert.rejects(saveSubtitles(file.id,bundle('short',{'Content-Length':'9999'})),/interrupted/);
 await assert.rejects(saveSubtitles(file.id,bundle('partial',{'X-Subtitle-Incomplete':'1'})),/Incomplete/);
 const {tracks}=await localSubtitles(file.id);
 assert.equal(tracks[0].blob.type,'text/vtt');
 assert.equal(await tracks[0].blob.text(),text);
 const folder=await root.getDirectoryHandle('lunaflix-downloads');
 assert.equal(await (await readDownload(folder,file.id)).video.text(),'abcdef');
 assert.equal(savedPosition(file.id),75);
 await deleteDownload(file.id);
 assert.equal(await subtitleInfo(file.id),undefined);
});

test('offline image tracks follow seeks, use the last frame at a timestamp and release the image on Off',async()=>{
 const video=new EventTarget(),image={hidden:true,removeAttribute(name){delete this[name];}};
 Object.assign(video,{currentTime:0,paused:true,playbackRate:1});
 const remove=showSubtitleImages(video,image,{frames:[[100,1],[100,2],[200,1]],blob:new Blob(['abcd'])});
 assert.equal(image.hidden,true);
 video.currentTime=.15;
 video.dispatchEvent(new Event('seeked'));
 assert.equal(await (await fetch(image.src)).text(),'bc');
 video.currentTime=.28;
 video.dispatchEvent(new Event('timeupdate'));
 assert.equal(await (await fetch(image.src)).text(),'d');
 video.currentTime=0;
 video.dispatchEvent(new Event('seeking'));
 assert.equal(image.hidden,true);
 remove();
 video.currentTime=.1;
 video.dispatchEvent(new Event('timeupdate'));
 assert.equal(image.src,undefined);
});

test('background completion preserves only consecutive matching parts and publishes once complete',async t=>{
 const {root}=storage(t),events={};
 subtitleCache(t);
 const previous=Object.getOwnPropertyDescriptor(globalThis,'self');
 Object.defineProperty(globalThis,'self',{configurable:true,value:{addEventListener(type,handler){events[type]=handler;}}});
 t.after(()=>{if(previous)Object.defineProperty(globalThis,'self',previous);else delete globalThis.self;});
 await import('../app/public/phone-background.js');
 const folder=await root.getDirectoryHandle('lunaflix-downloads',{create:true});
 const token='lunaflix-'+file.id+'-1',name=file.id+'.job';
 const part=(key,offset,data,tag='"v1"')=>({
  request:new Request('https://example.test/video?part='+key),
  responseReady:Promise.resolve(new Response(data,{headers:{
   'Content-Type':'video/x-matroska','Content-Length':String(data.length),'ETag':tag,
   'X-Video-Size':'9','X-Video-Offset':String(offset)
  }}))
 });
 async function receive(type,records){
  let finished;
  events[type]({registration:{id:token,matchAll:async()=>records},waitUntil(promise){finished=promise;}});
  await finished;
 }
 await writeJSON(folder,name,{file,token,offset:0,parts:3,state:'running'});
 await receive('backgroundfetchfail',[part('2-3-0',6,'ghi'),part('0-3-0',0,'abc'),part('1-3-0',3,'def','"v2"')]);
 assert.equal((await partialDownload(folder,file.id)).offset,3);
 assert.equal((await readJSON(folder,name)).state,'retry');
 assert.equal((await savedTitles())[0].incomplete,true);
 await writeJSON(folder,name,{file,viewer:'main',token,offset:3,parts:2,etag:'"v1"',state:'running'});
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url!=='/api/history/downloads')return new Response(null,{status:404});
  return Response.json({viewer:options.headers['X-Lunaflix-Profile'],history:{
   [file.id]:{position:911,duration:1800,updated:120,rank:-120}
  }});
 });
 const captions={request:new Request('https://example.test/subtitles/'+file.id+'/offline'),
  responseReady:Promise.resolve(bundle('WEBVTT'))};
 await receive('backgroundfetchsuccess',[part('1-2-3',6,'ghi'),captions,part('0-2-3',3,'def')]);
 assert.equal((await localSubtitles(file.id)).tracks.length,1);
 assert.equal((await readDownload(folder,file.id)).file.format,'mkv');
 assert.equal(await (await readDownload(folder,file.id)).video.text(),'abcdefghi');
 await loadInitialHistory(file);
 assert.equal(savedPosition(file.id,'main'),911);
 assert.equal(savedPosition(file.id,'guest'),0);
 assert.equal((await folder.getDirectoryHandle(file.id)).has('progress.json'),false);
 assert.equal(folder.has(name),false);
});
