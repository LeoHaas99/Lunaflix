import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {phoneUsb,parseDevices,sendUsb,usbTitles} from '../app/phone-usb.mjs';
import {phoneTransfers} from '../app/phone-transfers.mjs';

async function fixture(t){
 const root=await mkdtemp(path.join(tmpdir(),'lunaflix-usb-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source.mkv'),prepared=path.join(root,'prepared.mp4');
 await writeFile(source,'original movie');
 await writeFile(prepared,'mobile');
 return {source,prepared};
}

test('USB search accepts common episode codes and avoids repeated movie names',()=>{
 const list=[{id:'one',title:'Night Sky',kind:'series',season:2,episode:8,episodeTitle:'Return',size:10},
  {id:'two',title:'Island',kind:'movie',year:2021,size:20,edition:'(2021) Island · 720p · AAC Stereo',path:'private'}];
 for(const search of ['sky s02e08','Night S2E8','s2 e8 return'])
  assert.deepEqual(usbTitles(list,search).matches,[{id:'one',size:10,name:'Night Sky · S2 E8 · Return'}]);
 assert.deepEqual(usbTitles(list,'island').matches,[{id:'two',size:20,name:'Island · 2021 · 720p · AAC Stereo'}]);
});

test('USB picker excludes unauthorized devices, emulators and network transports',()=>{
 const list=parseDevices('List of devices attached\nserial12 device product:test model:Pixel_7_Pro usb:1\nlocked unauthorized usb:2\n'+
  'emulator-5582 device model:Android\n192.168.1.5:5555 device model:test\nABC01 offline\n');
 assert.deepEqual(list,[{id:'serial12',name:'Pixel 7 Pro'}]);
});

test('USB sends the chosen prepared file and Original alone skips conversion',async t=>{
 const {source,prepared}=await fixture(t);
 const item={id:'a'.repeat(24),groupId:'b'.repeat(24),path:source,kind:'movie',title:'Film'};
 const sent=[],calls=[];
 const transfers=phoneTransfers();
 t.after(()=>transfers.close());
 const usb=phoneUsb({items:()=>[item],transfers,preparedFile:prepared,list:async()=>[{name:'Tablet',id:'AA01'}],
  command:async()=> 'package:app.lunaflix.mobile',send:async({file,meta})=>sent.push({file,meta}),
  prepare:async(...args)=>{calls.push(args);return {state:'ready'};}});
 const args={id:item.id,device:'AA01'};
 await assert.rejects(usb.start({...args,quality:'bad'}));
 await assert.rejects(usb.start({...args,quality:'original',device:'AA01;bad'}));
 for(const quality of ['rtx-1080','original']){
  await usb.start({...args,quality},'main');
  for(let n=0;n<100&&usb.status().active;n++)await wait(5);
  assert.match(usb.status().notice,/Saved Film/);
  assert.deepEqual(transfers.list(),[]);
 }
 assert.equal(calls.length,1);
 assert.equal(calls[0][4],'rtx-1080');
 assert.equal(calls[0][5],'main');
 assert.equal(sent[0].file,prepared);
 assert.equal(sent[0].meta.size,6);
 assert.equal(sent[0].meta.quality,'rtx-1080');
 assert.equal(sent[1].file,source);
 assert.equal(sent[1].meta.format,'mkv');
 assert.ok(sent.every(({meta})=>!Object.hasOwn(meta,'path')));
});

test('USB loopback requires consent, delivers matching bytes and removes its reverse port',async t=>{
 const {prepared}=await fixture(t);
 for(const accept of [true,false]){
  const job={bytes:0},calls=[],parts=[];
  let port,confirmed=false;
  const command=async args=>{
   calls.push(args);
   if(args[0]==='reverse'){
    if(args[1]==='--remove')return '';
    port=Number(args[2].slice(4));
    return '39001';
   }
   const socket=createConnection(port,'127.0.0.1');
   socket.on('error',()=>{});
   socket.on('connect',()=>socket.write(args.at(-1).split('-')[1]+'\n'));
   let header=Buffer.alloc(0);
   socket.on('data',chunk=>{
    if(!confirmed){
     header=Buffer.concat([header,chunk]);
     if(header.length<4||header.length<4+header.readUInt32BE(0))return;
     assert.equal(header.length,4+header.readUInt32BE(0));
     assert.equal(job.bytes,0);
     if(!accept)return socket.end();
     confirmed=true;
     socket.write(Buffer.of(2));
    }else{
     parts.push(chunk);
     if(Buffer.concat(parts).length===6)socket.write(Buffer.of(1));
    }
   });
   return 'Starting';
  };
  const result=sendUsb({command,job,file:prepared,meta:{size:6},signal:AbortSignal.timeout(4000),waiting:()=>{}});
  if(accept)await result;else await assert.rejects(result,/declined/);
  assert.equal(Buffer.concat(parts).toString(),accept?'mobile':'');
  assert.deepEqual(calls.at(-1),['reverse','--remove','tcp:39001']);
 }
});
