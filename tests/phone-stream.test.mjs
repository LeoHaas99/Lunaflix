import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fragments,phoneStreams,playlist,streamPlan} from '../app/phone-stream.mjs';
import {createPhoneServer} from '../app/phone.mjs';
import {adaptiveQuality,attachStream,canRetryManaged,supportedStreamAudio} from '../app/public/phone-stream.js';

const source={duration:18.25,streams:[
 {codec_type:'video',disposition:{attached_pic:1}},
 {codec_type:'video',avg_frame_rate:'24000/1001',width:3840,height:2160},
 {codec_type:'audio'},
]};

const hdrSource={...source,audioIndex:1,streams:[
 {...source.streams[1],codec_name:'hevc',pix_fmt:'yuv420p10le',color_space:'bt2020nc',color_primaries:'bt2020',color_transfer:'smpte2084'},
 {codec_type:'audio',codec_name:'aac'},
 {codec_type:'audio',codec_name:'eac3',profile:'Dolby Digital Plus + Dolby Atmos'}
]};

test('fixed HDR10 streams offer the requested size and actual Dolby codec in native HLS',async()=>{
 const streams=phoneStreams('unused');
 const file={id:'a'.repeat(24),path:'movie.mkv'};
 for(const [quality,id,width,height,level] of [['hdr10-1080','1080',1920,1080,123],['hdr10','2160',3840,2160,153]]){
  const plan=streams.open(file,hdrSource,12.5,null,quality,false,['eac3']);
  assert.equal(plan.variants.length,1);
  assert.equal(plan.hdr,'hdr10');
  assert.equal(plan.audioLabel,'Dolby Digital Plus with Atmos');
  assert.equal(plan.copyAudio,true);
  assert.equal(plan.seconds,2);
  assert.equal(plan.count,10);
  const read=async name=>(await streams.read(plan.token,name,[file])).body.toString();
  const master=await read('index.m3u8');
  assert.ok(master.includes('CODECS="hvc1.2.4.L'+level+'.B0,ec-3",VIDEO-RANGE=PQ,RESOLUTION='+width+'x'+height+',FRAME-RATE=24'));
  assert.ok(master.includes(id+'/index.m3u8'));
  const list=await read(id+'/index.m3u8');
  assert.match(list,/#EXT-X-TARGETDURATION:2/);
  assert.match(list,/#EXT-X-START:TIME-OFFSET=12\.500/);
  assert.match(list,/#EXTINF:0\.250,\n9\.m4s/);
  streams.close(plan.token);
 }
 assert.equal(streams.open(file,source,0,null,'hdr10-1080',true,['eac3']),null);
});

test('HDR10 negotiates the selected audio without implying Atmos from codec support alone',()=>{
 const plan=(audio,supported)=>streamPlan({...hdrSource,streams:[hdrSource.streams[0],hdrSource.streams[1],audio]},0,'hdr10',true,supported);
 for(const [name,tag] of [['ac3','ac-3'],['truehd','mlpa'],['eac3','ec-3']]){
  const track={codec_type:'audio',codec_name:name};
  const dolby=plan(track,[name]);
  assert.equal(dolby.audioCodec,tag);
  assert.equal(dolby.copyAudio,true);
  assert.doesNotMatch(dolby.audioLabel,/Atmos/);
  for(const supported of [undefined,[],['unknown'],'eac3']){
   const fallback=plan(track,supported);
   assert.equal(fallback.audioCodec,'mp4a.40.2');
   assert.equal(fallback.audioLabel,'AAC stereo');
   assert.equal(fallback.copyAudio,false);
  }
 }
 const silent=streamPlan({...hdrSource,streams:[hdrSource.streams[0]]},0,'hdr10');
 assert.equal(silent.audio,false);
 assert.equal(silent.audioCodec,undefined);
});

test('MediaSource opens the negotiated HEVC and Dolby stream and resumes at its two-second fragment',async t=>{
 let media,codec;
 class Source extends EventTarget{
  static isTypeSupported(type){return type.includes('ec-3');}
  constructor(){super();media=this;}
  addSourceBuffer(type){
   codec=type;
   const buffer=new EventTarget();
   buffer.buffered={length:0};
   buffer.appendBuffer=()=>queueMicrotask(()=>buffer.dispatchEvent(new Event('updateend')));
   return buffer;
  }
 }
 globalThis.window={MediaSource:Source};
 t.after(()=>delete globalThis.window);
 const video=Object.assign(new EventTarget(),{canPlayType:()=>''});
 const supported=supportedStreamAudio(video);
 assert.deepEqual(supported,['eac3']);
 const plan={...streamPlan(hdrSource,8.5,'hdr10-1080',true,supported),token:'hdr'};
 const paths=[];
 t.mock.method(URL,'createObjectURL',()=> 'blob:hdr');
 t.mock.method(globalThis,'fetch',async path=>{paths.push(path);return new Response('part');});
 const detach=attachStream(video,plan,assert.fail);
 media.dispatchEvent(new Event('sourceopen'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(codec,'video/mp4; codecs="hvc1.2.4.L123.B0, ec-3"');
 assert.deepEqual(paths.slice(0,2),['/stream/hdr/init.mp4','/stream/hdr/4.m4s']);
 detach();
});

test('stream advertises the entire movie including resume and a partial final segment',()=>{
 const plan=streamPlan(source,12.5);
 const {variants,...timeline}=plan;
 assert.deepEqual(timeline,{duration:18.25,rate:24,seconds:4,count:5,audio:true,start:12.5});
 assert.deepEqual(variants.map(v=>v.height),[480,720,1080,2160]);
 const list=playlist(plan);
 assert.match(list,/^#EXTM3U/);
 assert.match(list,/#EXT-X-START:TIME-OFFSET=12\.500,PRECISE=YES/);
 assert.match(list,/#EXT-X-MAP:URI="init.mp4"/);
 assert.match(list,/#EXTINF:2\.250,\n4\.m4s\n#EXT-X-ENDLIST\n$/);
 assert.equal(streamPlan({...source,duration:20.022},50).count,5);
 assert.equal(streamPlan(source,-2).start,0);
 assert.equal(streamPlan({...source,duration:NaN}),null);
 assert.equal(streamPlan({...source,streams:[]}),null);
});

test('quality is bounded by the source, device and fixed setting',()=>{
 const heights=(media,quality,uhd)=>streamPlan(media,0,quality,uhd).variants.map(v=>v.height);
 for(const height of [480,720,1080])assert.deepEqual(heights(source,String(height)),[height]);
 assert.deepEqual(heights(source,'original'),[2160]);
 assert.deepEqual(heights(source,'auto',false),[480,720,1080]);
 assert.deepEqual(heights(source,'original',false),[1080]);
 const hd={...source,streams:[{codec_type:'video',width:1280,height:536}]};
 assert.deepEqual(heights(hd,'auto'),[480,720]);
 assert.deepEqual(heights(hd,'1080'),[720]);
 for(const invalid of [null,{},['auto'],'2160','-vf',720])assert.throws(()=>heights(source,invalid),/Invalid phone quality/);
});

test('Auto adapts to delivery speed and does not promote a data saver connection',()=>{
 const {variants}=streamPlan(source);
 const auto=adaptiveQuality(variants);
 assert.equal(auto.current.height,1080);
 auto.sample(1,4,5);
 auto.sample(1,4,7);
 assert.equal(auto.current.height,1080);
 auto.sample(1,4,10);
 assert.equal(auto.current.height,2160);
 for(const height of [1080,720,480,480]){
  auto.sample(4.5,4,3);
  assert.equal(auto.current.height,height);
 }
 const saver=adaptiveQuality(variants,{saveData:true});
 for(let i=0;i<6;i++)saver.sample(.1,4,16);
 assert.equal(saver.current.height,480);
 const fixed=adaptiveQuality(streamPlan(source,0,'1080').variants,{saveData:true});
 fixed.sample(9,4,0);
 assert.equal(fixed.current.height,1080);
});

test('iPhone can retry native HLS with managed fragments at the resume point',async t=>{
 let managed;
 class Managed extends EventTarget{
  static isTypeSupported(type){return type.includes('avc1.42C028');}
  constructor(){super();managed=this;}
  addSourceBuffer(){
   const buffer=new EventTarget();
   buffer.buffered={length:0};
   buffer.appendBuffer=()=>queueMicrotask(()=>buffer.dispatchEvent(new Event('updateend')));
   return buffer;
  }
 }
 globalThis.window={ManagedMediaSource:Managed};
 t.after(()=>delete globalThis.window);
 const video=Object.assign(new EventTarget(),{canPlayType:()=> 'probably',disableRemotePlayback:false});
 const plan={...streamPlan(source,12.5,'auto',false),token:'fixture'};
 const paths=[];
 t.mock.method(URL,'createObjectURL',()=> 'blob:retry');
 t.mock.method(globalThis,'fetch',async path=>{paths.push(path);return new Response('part');});
 assert.equal(canRetryManaged(video,plan),true);
 attachStream(video,plan,assert.fail)();
 assert.equal(video.src,'/stream/fixture/index.m3u8');
 const detach=attachStream(video,plan,assert.fail,true);
 assert.equal(video.disableRemotePlayback,true);
 managed.streaming=false;
 managed.dispatchEvent(new Event('sourceopen'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(paths,['/stream/fixture/1080/init.mp4']);
 managed.streaming=true;
 managed.dispatchEvent(new Event('startstreaming'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(paths[1],'/stream/fixture/1080/3.m4s');
 detach();
 assert.equal(video.disableRemotePlayback,false);
});

test('HLS Auto offers only available variants and keeps the same resume time',async()=>{
 const streams=phoneStreams('unused');
 const file={id:'a'.repeat(24),path:'movie.mkv'};
 const {token}=streams.open(file,source,8.5,null,'auto',false);
 const get=name=>streams.read(token,name,[file]);
 const master=(await get('index.m3u8')).body.toString();
 assert.match(master,/avc1.42C028,mp4a.40.2"\n1080\/index.m3u8/);
 assert.doesNotMatch(master,/2160/);
 assert.equal(await get('2160/init.mp4'),null);
 for(const height of [480,720,1080]){
  assert.ok(master.includes(height+'/index.m3u8'));
  const list=(await get(height+'/index.m3u8')).body.toString();
  assert.match(list,/#EXT-X-START:TIME-OFFSET=8\.500/);
  assert.match(list,/4\.m4s\n#EXT-X-ENDLIST/);
 }
 streams.close(token);
});

function box(name){
 const b=Buffer.alloc(11);
 b.writeUInt32BE(b.length);
 b.write(name,4);
 return b;
}
test('FFmpeg fragments survive arbitrary chunk boundaries without waiting for the end of input',async()=>{
 const init=Buffer.concat([box('ftyp'),box('moov')]);
 const media=Buffer.concat([box('moof'),box('mdat')]);
 const all=Buffer.concat([init,media,media]);
 for(const size of [1,7,8,17,all.length]){
  const chunks=[];
  for(let i=0;i<all.length;i+=size)chunks.push(all.subarray(i,i+size));
  assert.deepEqual(await Array.fromAsync(fragments(chunks)),[init,media,media]);
 }
 let finished=false;
 async function* input(){yield init;yield media;finished=true;}
 const reader=fragments(input());
 assert.deepEqual((await reader.next()).value,init);
 assert.deepEqual((await reader.next()).value,media);
 assert.equal(finished,false);
 await reader.return();
 await assert.rejects(Array.fromAsync(fragments([init,box('moof')])),/Incomplete/);
 await assert.rejects(Array.fromAsync(fragments([Buffer.alloc(8,255)])),/Unexpected/);
});

test('a stream is scoped to the original library file and expires when closed',async()=>{
 const streams=phoneStreams('unused');
 const file={id:'a'.repeat(24),path:'movie.mkv'};
 const {token}=streams.open(file,source,0);
 const read=(name,items=[file])=>streams.read(token,name,items);
 assert.equal((await read('index.m3u8')).type,'application/vnd.apple.mpegurl');
 assert.equal(await read('index.m3u8',[{...file,path:'changed.mkv'}]),null);
 assert.equal(await read('5.m4s'),null);
 streams.close(token);
 assert.equal(await read('index.m3u8'),null);
});

test('stream creation, manifests, segments and cancellation require phone access',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-stream-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const password='phone fixture access code';
 const server=createPhoneServer({host:'127.0.0.1',password,data,items:()=>[],ffmpeg:'unused'});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const post=(route,body={},cookie='')=>fetch(origin+route,{method:'POST',headers:{origin,cookie},body:JSON.stringify(body)});
 const start='/stream/'+'a'.repeat(24);
 const base='/stream/'+'b'.repeat(32)+'/';
 assert.equal((await post(start)).status,401);
 assert.equal((await post(base+'stop')).status,401);
 const login=await post('/api/login',{password});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await post(start,{},cookie)).status,404);
 for(const part of ['index.m3u8','init.mp4','0.m4s']){
  assert.equal((await fetch(origin+base+part)).status,401);
  assert.equal((await fetch(origin+base+part,{headers:{cookie}})).status,404);
 }
});
