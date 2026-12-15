import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fragments,phoneStreams,playlist,streamPlan} from '../app/phone-stream.mjs';
import {createPhoneServer} from '../app/phone.mjs';

const source={duration:18.25,streams:[
 {codec_type:'video',disposition:{attached_pic:1}},
 {codec_type:'video',avg_frame_rate:'24000/1001'},
 {codec_type:'audio'},
]};

test('stream advertises the entire movie including resume and a partial final segment',()=>{
 const plan=streamPlan(source,12.5);
 assert.deepEqual(plan,{duration:18.25,rate:24,seconds:4,count:5,audio:true,start:12.5});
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
