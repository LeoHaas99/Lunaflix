import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:net';
import {once} from 'node:events';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {validDownloadQuality,mediaTypes} from './public/phone-formats.js';

const run=promisify(execFile);
const adb=path.join(import.meta.dirname,'runtime','platform-tools','adb.exe');
const app='app.lunaflix.mobile';
const execute=async args=>(await run(adb,args,{windowsHide:true,timeout:15000})).stdout.trim();

export function usbTitles(items,search){
 const words=String(search||'').toLowerCase().trim().slice(0,120)
  .replace(/\bs0*(\d+)\s*e0*(\d+)\b/g,'s$1 e$2').split(/\s+/);
 const matches=[];
 let total=0;
 for(const {id,title,year,kind,season,episode,episodeTitle,edition,size} of items){
  const episodeCode=kind==='series'?'S'+season+' E'+episode:null;
  const prefix='('+year+') '+title;
  const detail=edition?.startsWith(prefix)?edition.slice(prefix.length).replace(/^[ ·]+/,''):edition;
  const name=[title,year,episodeCode,episodeTitle,detail].filter(Boolean).join(' · ');
  const lower=name.toLowerCase();
  if(!words.every(word=>lower.includes(word)))continue;
  if(++total<=150)matches.push({id,size,name});
 }
 return {matches,total};
}

export function parseDevices(output){
 return output.split(/\r?\n/).flatMap(line=>{
  const device=/^([A-Za-z0-9][\w.-]{1,95})\s+device\s+(.+)$/.exec(line);
  if(!device||/^emulator-|^adb-.*\._adb-tls-connect/i.test(device[1]))return [];
  const model=/\bmodel:([\w.-]+)/.exec(device[2])?.[1];
  return [{id:device[1],name:model?.replaceAll('_',' ')||'Android'}];
 });
}

async function devices(){
 if(!existsSync(adb))throw Error('Install the Android companion tools on this PC first.');
 const result=parseDevices(await execute(['devices','-l']));
 return result.map((d,i)=>({...d,name:d.name+(result.filter(other=>other.name===d.name).length>1?' · '+(i+1):'')}));
}

// Only a USB-authorized device can be selected. The temporary endpoint binds
// exclusively to loopback, accepts a single random ticket and sends one file.
export async function sendUsb({command,packageName=app,job,file,meta,captions,signal,waiting}){
 const nonce=randomBytes(24).toString('hex');
 const server=createServer();
 const sockets=new Set();
 let remote;
 const stop=()=>{for(const socket of sockets)socket.destroy();server.close();};
 signal.addEventListener('abort',stop,{once:true});
 try{
  signal.throwIfAborted();
  server.listen(0,'127.0.0.1');
  await once(server,'listening',{signal});
  const port=server.address().port;
  remote=await command(['reverse','tcp:0','tcp:'+port]);
  if(!/^\d{1,5}$/.test(remote)||Number(remote)>65535)throw Error('Could not connect over USB.');
  signal.throwIfAborted();
  const ready=new AbortController();
  const connection=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Open Lunaflix and accept the USB transfer on the device.')),120000);
   const abort=()=>reject(Error('Cancelled'));
   ready.signal.addEventListener('abort',()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);});
   signal.addEventListener('abort',abort,{once:true});
   server.on('connection',socket=>{
    sockets.add(socket);
    socket.on('close',()=>sockets.delete(socket));
    socket.on('error',()=>{});
    socket.setTimeout(10000,()=>socket.destroy());
    let line='';
    function read(data){
     line+=data.toString('ascii');
     if(line.length>49)return socket.destroy();
     if(!line.endsWith('\n'))return;
     if(line!==nonce+'\n')return socket.destroy();
     socket.off('data',read);
     socket.setTimeout(90000);
     resolve(socket);
    }
    socket.on('data',read);
   });
  });
  connection.catch(()=>{});
  try{
   waiting(true);
   const result=await command(['shell','am','start','-n',packageName+'/'+app+'.MainActivity','--es','lunaflixUsb',remote+'-'+nonce]);
   if(/Error|Exception/.test(result))throw Error('Install the Lunaflix Android app on this device first.');
   const socket=await connection;
   const header=Buffer.from(JSON.stringify(meta));
   if(header.length>16384)throw Error('Transfer metadata is too long.');
   const length=Buffer.alloc(4);
   length.writeUInt32BE(header.length);
   const closed=once(socket,'close').then(()=>Buffer.from('closed'));
   const reply=()=>Promise.race([once(socket,'data',{signal}).then(([data])=>data),closed]);
   const confirm=reply();
   socket.write(length);
   socket.write(header);
   const accepted=await confirm;
   // Older Android apps acknowledge with 2 and expect exactly the video.
   const withText=accepted[0]===3&&captions?.length===meta.captionBytes&&!!captions;
   if(accepted[0]!==2&&!withText)throw Error('The device declined the file. Check Downloads or available storage.');
   waiting(false);
   const ack=reply();
   ack.catch(()=>{});
   const input=createReadStream(file,{highWaterMark:256*1024});
   input.on('data',chunk=>{job.bytes+=chunk.length;});
   await pipeline(input,socket,{end:false,signal});
   if(withText)socket.write(captions);
   const response=await ack;
   if(response[0]!==1||job.bytes!==meta.size)throw Error('The device did not confirm the saved movie. Check space and retry.');
   return !!withText;
  }finally{ready.abort();}
 }finally{
  signal.removeEventListener('abort',stop);
  stop();
  if(/^\d{1,5}$/.test(remote))await command(['reverse','--remove','tcp:'+remote]).catch(()=>{});
 }
}

export function phoneUsb({items,transfers,prepare,preparedFile,capabilities,captions,list=devices,send=sendUsb,command=execute}){
 let active,notice='';
 async function start({device,id,quality,audio},viewer){
  if(active)throw Error('A USB transfer is already running.');
  const item=items().find(f=>f.id===id);
  if(!item||!validDownloadQuality(quality))throw Error('Choose a title and download quality.');
  const target=(await list()).find(d=>d.id===device);
  if(!target)throw Error('Connect and authorize your Android device first.');
  if(active)throw Error('A USB transfer is already running.');
  const call=args=>command(['-s',target.id,...args]);
  const controller=new AbortController();
  const {signal}=controller;
  const job=transfers.start(randomBytes(16).toString('hex'),item,quality);
  job.usb=target.name;
  job.abort=()=>controller.abort();
  const keep=setInterval(()=>transfers.state(job.id),15000).unref();
  active=job;
  notice='';
  async function perform(){
   const installed=await call(['shell','pm','path',app]);
   if(!installed.startsWith('package:'))throw Error('Install the Android app first.');
   signal.throwIfAborted();
   let file=item.path,language;
   if(quality!=='original'){
    const state=await prepare(item,true,false,null,quality,viewer,audio,[],job,true);
    if(state.state==='busy')throw Error('The PC is busy with a different conversion. Retry when it finishes.');
    await state.finished;
    signal.throwIfAborted();
    if(state.state!=='ready')throw Error('Could not prepare this quality. Check the source and available PC space.');
    file=preparedFile;
    language=state.audioLanguage;
   }
   const format=path.extname(file).slice(1).toLowerCase();
   if(!Object.hasOwn(mediaTypes,format))throw Error('Choose a converted quality for this format.');
   job.readingText=true;
   const text=await captions?.(item,signal).catch(()=>({incomplete:true}));
   job.readingText=false;
   job.total=(await stat(file)).size;
   const {groupId,kind,title,year,episode,episodeTitle,season,edition,duration}=item;
   const meta={id,groupId,kind,title,year,season,episode,episodeTitle,edition,duration,quality,format,
    audioLanguage:language,size:job.total,captionBytes:text?.data?.length,captionCount:text?.count,incomplete:text?.incomplete};
   signal.throwIfAborted();
   const copied=await send({command:call,job,file,meta,captions:text?.data,signal,waiting:value=>{job.waitingUsb=value;}});
   if(text?.incomplete||text?.data&&!copied)return ' Use Sync subtitles in the updated Android app to refresh missing text tracks.';
   if(copied&&text?.count)return ' Included '+text.count+' subtitle track'+(text.count===1?'':'s')+'.';
  }
  void perform().then((note='')=>{notice='Saved '+job.title+' on '+target.name+'.'+note;},error=>{
   notice=signal.aborted?'USB transfer cancelled.':error.code||error.stderr?'USB connection interrupted. Check the cable and device.':error.message;
  }).finally(()=>{clearInterval(keep);active=null;transfers.finish(job.id);});
  return {ok:true};
 }
 return {start,devices:list,titles:search=>usbTitles(items(),search),capabilities,status:()=>({active:!!active,notice})};
}
