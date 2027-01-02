import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {phoneUsb,parseDevices,sendUsb,usbTitles} from '../app/phone-usb.mjs';
import {phoneTransfers} from '../app/phone-transfers.mjs';
import {usbSubtitles} from '../app/phone-subtitles.mjs';
import {qualityChoices,transferGroups,transferSearch} from '../app/public/usb-picker.js';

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

test('USB browser groups long shows and finds a specific episode or edition',()=>{
 const series=Array.from({length:500},(_,n)=>({groupId:'show',id:String(n),title:'Luna',kind:'series',
  season:1+Math.floor(n/10),episode:1+n%10,episodeTitle:n===17?'Return':'',size:42}));
 const movie={groupId:'film',id:'cut',title:'First light',kind:'movie',edition:'Cinema',size:99};
 const groups=transferGroups({items:[...series.reverse(),movie,{...movie,id:'alt',edition:'Extended'}],
  playback:{positions:{17:{inProgress:true,rank:0}}}});
 assert.equal(groups.length,2);
 assert.equal(transferSearch(groups,'','series')[0].group.files[0].id,'0');
 assert.equal(transferSearch(groups,'luna s02e08')[0].match.id,'17');
 assert.equal(transferSearch(groups,'return')[0].match.id,'17');
 assert.equal(transferSearch(groups,'','','resume')[0].group.resume.id,'17');
 assert.equal(transferSearch(groups,'Light Extended','movie')[0].match.id,'alt');
 assert.deepEqual(transferSearch(groups,'S03E11'),[]);
});

test('USB quality follows source capabilities and identifies the prepared file',()=>{
 const estimates={1080:55,720:44,480:22};
 const hdr=qualityChoices({estimates,hdr:{}},100);
 assert.deepEqual(hdr.map(q=>q.value),['original','hdr10','hdr10-1080','1080','720','480']);
 assert.equal(hdr[0].size,100);
 const sdr=qualityChoices({estimates,rtx:{},rtx1080:{},ready:'rtx-1080'},100);
 assert.deepEqual(sdr.map(q=>q.value),['original','rtx','rtx-1080','1080','720','480']);
 assert.equal(sdr.find(q=>q.ready).value,'rtx-1080');
});

test('USB includes text sidecars as indexed WebVTT and skips bitmap-only tracks',async t=>{
 const {source}=await fixture(t);
 const file=source+'.en.srt';
 await writeFile(file,'1\n00:00:01,000 --> 00:00:03,000\nOne small step.\n');
 const text={id:'a'.repeat(24),label:'English',language:'en',file,format:'srt'};
 const signal=AbortSignal.timeout(4000);
 const bitmap={overlay:true,id:'b'.repeat(24)};
 assert.equal(await usbSubtitles([bitmap],null,signal),undefined);
 const {data,count,incomplete}=await usbSubtitles([text,bitmap],null,signal);
 assert.equal(count,1);
 assert.equal(incomplete,false);
 const offset=4+data.readUInt32BE(0);
 const [entry]=JSON.parse(data.toString('utf8',4,offset));
 assert.equal(entry.size,data.length-offset);
 assert.equal(entry.id,text.id);
 assert.equal(entry.language,'en');
 assert.match(data.toString('utf8',offset),/^WEBVTT[\s\S]*One small step/);
});

test('USB loopback requires consent, supports both caption and legacy clients and removes its reverse port',async t=>{
 const {prepared}=await fixture(t);
 const captions=Buffer.from('text');
 for(const accept of [2,3,0]){
  const expected=accept===3?'mobiletext':accept?'mobile':'';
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
     socket.write(Buffer.of(accept));
    }else{
     parts.push(chunk);
     if(Buffer.concat(parts).length===expected.length)socket.write(Buffer.of(1));
    }
   });
   return 'Starting';
  };
  const result=sendUsb({command,job,file:prepared,meta:{size:6,captionBytes:captions.length},captions,
   signal:AbortSignal.timeout(4000),waiting:()=>{}});
  if(accept)assert.equal(await result,accept===3);else await assert.rejects(result,/declined/);
  assert.equal(Buffer.concat(parts).toString(),expected);
  assert.deepEqual(calls.at(-1),['reverse','--remove','tcp:39001']);
 }
});
