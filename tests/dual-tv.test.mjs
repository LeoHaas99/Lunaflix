import test from 'node:test';
import {execFile,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {copyFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,rmdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {DualTV,dualHost,localRtxFlag,signInFlag} from '../app/dual-tv.mjs';
import {ProfilePlayback} from '../app/profile-playback.mjs';

test('Windows guards both displays through monitor changes and reserves the Moonlight keys',{skip:process.platform!=='win32'},t=>{
 const dir=mkdtempSync(join(tmpdir(),'lunaflix-dual-'));
 const exe=join(dir,'DualChecks.exe');
 t.after(()=>{rmSync(exe,{force:true});rmdirSync(dir);});
 const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const options={cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,timeout:20000};
 execFileSync(csc,['/nologo','/codepage:65001','/main:DualChecks','/out:'+exe,
  '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.Management.dll',
  ...['DualSession','DualSunshine','DualScreens','DualHdr','DualPointer','DualDisplay','DualAudio','DualPlayer','DualMpcProfile','BlackScreenInput','SunshineStream']
    .map(name=>join('native',name+'.cs')),join('tests','DualChecks.cs')],options);
 execFileSync(exe,[],options);
});

test('Moonlight keeps PC focus local and restores a hidden, blank library on Continue Streaming',
 {skip:process.platform!=='win32'},t=>{
 const dual=join(process.env.LOCALAPPDATA,'Programs','Lunaflix','dual');
 const dlls=['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'];
 if(!dlls.every(d=>existsSync(join(dual,d))))return t.skip('Optional Dual TV WebView2 components are not installed.');
 const dir=mkdtempSync(join(tmpdir(),'lunaflix-remote-')),at=file=>join(dir,file);
 t.after(()=>rmSync(dir,{force:true,recursive:true,maxRetries:10,retryDelay:100}));
 const cwd=fileURLToPath(new URL('..',import.meta.url));
 for(const dll of dlls)copyFileSync(join(dual,dll),at(dll));
 cpSync(join(cwd,'app','public'),at('public'),{recursive:true});
 // Use the real remote bridge, navigation and styles. After profile selection
 // a reload goes straight to a two-title Home screen.
 const page=at('public/index.html');
 writeFileSync(page,readFileSync(page,'utf8').replace('<script src="/app.js" type="module"></script>',`<script type="module">
  import {connectTV} from './tv.js';
  import {connectDualTV} from './dual-tv.js';
  import {homeTitles} from './cinema.js';
  connectDualTV();
  const home=!!sessionStorage.viewer;
  const search=document.querySelector('#search');
  document.querySelector('#navSearch').onclick=()=>search.focus();
  search.oninput=()=>{
   const titles=[{title:'One',collections:[]},{title:'Two',collections:[],directors:['Ang Lee']}];
   const results=homeTitles(titles,search.value);
   ['first','second'].forEach((id,i)=>document.getElementById(id).hidden=!results.includes(titles[i]));
  };
  for(const id of ['first','second']){
   const el=document.createElement('button');
   el.id=id;el.className=home?'card':'viewer-tile';
   if(!home)el.dataset.viewer=id;
   el.innerHTML='<span class="avatar-tile"></span>';
   el.onclick=()=>{window.chosen=id;if(!home)sessionStorage.viewer=id;};
   document.querySelector(home?'#grid':'#viewerList').append(el);
  }
  connectTV(()=>{});
  if(!home)document.querySelector('#profilesDialog').showModal();
 </script>`));
 const options={cwd,windowsHide:true,timeout:30000};
 const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const exe=at('DualRemoteChecks.exe');
 execFileSync(csc,['/nologo','/platform:x64','/codepage:65001','/main:DualRemoteChecks','/out:'+exe,
  '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.Management.dll',
  ...dlls.slice(0,2).map(d=>'/r:'+at(d)),
  ...['DualHost','DualSession','DualSunshine','DualScreens','DualHdr','DualPointer','DualAudio','DualPlayer','DualMpcProfile','BlackScreenInput','SunshineStream']
    .map(name=>join('native',name+'.cs')),join('tests','DualRemoteChecks.cs')],options);
 execFileSync(exe,[],options);
});

test('Windows sign-in requests a fresh session only when the installation has a saved flag',
 {skip:process.platform!=='win32',timeout:30000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'lunaflix dual login ')),at=file=>join(dir,file);
 const requests=[];
 const server=createServer(async(req,res)=>{
  let body='';
  for await(const chunk of req)body+=chunk;
  if(req.method==='POST')requests.push({path:req.url,token:req.headers['x-reelroom-token'],origin:req.headers.origin,body});
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({version:'42',token:'test-session'}));
 });
 t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const script=readFileSync(new URL('../app/Launch.ps1',import.meta.url),'utf8');
 assert.ok(script.includes('http://127.0.0.1:47831'));
 writeFileSync(at('Launch.ps1'),script.replaceAll('http://127.0.0.1:47831',origin));
 copyFileSync(new URL('../app/Server-Watch.ps1',import.meta.url),at('Server-Watch.ps1'));
 writeFileSync(at('version.txt'),'42');
 mkdirSync(at('dual'));
 const run=(...flags)=>promisify(execFile)('powershell.exe',
  ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',at('Launch.ps1'),'-NoWindow',...flags],
  {windowsHide:true,timeout:12000});
 await run('-SignIn');
 signInFlag(dir).set(true);
 await run();
 assert.deepEqual(requests,[]);
 await run('-SignIn');
 assert.deepEqual(requests.map(r=>({...r,body:JSON.parse(r.body)})),[
  {path:'/api/dual-tv',origin,token:'test-session',body:{enabled:true,atSignIn:true}}
 ]);
});

function setup(signIn,localRtx,probe){
 const sent=[],closed=[],records=[];
 let receive,exit;
 const tv=new DualTV({signIn,localRtx,probe,
  running:async()=>false,cache:()=>({}),
  settings:()=>({player:'installed-mpc-be64.exe',ffmpeg:'installed-ffmpeg.exe'}),
  profiles:{
   startTime:p=>p.resume,
   recordBrowserPlayback(p,item,pos,duration,ended,stopped){
    p.positions[item.id]={rank:records.length+1};
    records.push([p.id,item.id,pos,duration,ended,stopped]);
   }
  },
  notify:(...args)=>closed.push(args),
  host:(read,finish)=>{receive=read;exit=finish;return msg=>sent.push(msg);}
 });
 return {tv,sent,closed,records,
  start:async()=>{await tv.enable();receive({event:'ready'});},
  send:m=>receive(m),exit:()=>exit(),
  connection:connected=>receive({event:'connection',connected}),
  event:(index,event,props={})=>receive({...sent[index],event,duration:4200,position:32,...props})};
}
const local={launcher:'desktop'};
const movie={id:'a',path:'movie.mkv'};
const other={id:'b',path:'other.mkv'};
const viewer=(id,resume=0)=>({id,resume,positions:{},states:{}});
test('desktop toolbar and Settings share Dual TV actions and follow the host with Settings closed',async t=>{
 const {tv,send,connection,exit,sent}=setup();
 const elements=new Map();
 function control(selector){
  if(!elements.has(selector))elements.set(selector,{
   dataset:{},classList:{toggle(){}},setAttribute(key,value){this[key]=value;},querySelector:control
  });
  return elements.get(selector);
 }
 globalThis.location=new URL('http://localhost/?launcher=desktop');
 globalThis.document=Object.assign(new EventTarget(),{querySelector:control,documentElement:{dataset:{screen:'desktop'}}});
 globalThis.window=new EventTarget();
 globalThis.MutationObserver=class{observe(){}};
 t.after(()=>{delete globalThis.location;delete globalThis.document;delete globalThis.window;delete globalThis.MutationObserver;});
 let refresh,offline=false,reads=0;
 t.mock.method(globalThis,'setInterval',fn=>{refresh=fn;});
 t.mock.method(globalThis,'fetch',async url=>{
  assert.equal(url,'/api/dual-tv');reads++;
  return offline?Response.error():Response.json(tv.status());
 });
 const errors=[];
 const {connectDualTV}=await import('../app/public/dual-tv.js');
 connectDualTV(async(route,{enabled,calibrating})=>{
  assert.equal(route,'dual-tv');
  if(calibrating!==undefined){
   const change=tv.setCalibration(calibrating);
   send({...sent.at(-1),event:'calibration'});
   await change;
  }else if(enabled)await tv.enable();else tv.disable();
  return tv.status();
 },message=>errors.push(message));
 const toggle=control('#dualQuickToggle'),status=control('#dualQuickStatus'),button=control('#dualToggle');
 const calibration=control('#dualCalibration');
 await nextTurn();
 assert.equal(calibration.disabled,true);
 assert.equal(toggle['aria-label'],'Start Dual TV');
 assert.equal(status.dataset.state,'off');
 await toggle.onclick();
 assert.ok(toggle.disabled&&button.disabled);
 assert.equal(status.dataset.state,'pending');
 send({event:'ready',rate:120,hdrProfile:'Moonlight HDR profile active · Moonlight.icc'});await refresh();
 const profile=control('#dualHdrProfile');
 assert.equal(profile.hidden,false);
 assert.match(profile.textContent,/Moonlight\.icc/);
 assert.equal(status.dataset.state,'ready');
 assert.match(status.title,/120 Hz/);
 assert.equal(toggle.title,'End Dual TV');
 assert.equal(toggle.title,button.textContent);
 connection(true);await refresh();
 assert.equal(status.dataset.state,'connected');
 assert.equal(calibration.disabled,false);
 calibration.checked=true;
 await calibration.onchange();
 assert.equal(status.dataset.state,'calibration');
 assert.match(status.title,/Windows desktop/);
 assert.equal(tv.status().calibrating,true);
 send({event:'hdr',hdrProfile:'Saved · Updated.icc'});await refresh();
 assert.equal(profile.textContent,'Saved · Updated.icc');
 connection(false);await refresh();
 assert.equal(profile.textContent,'Saved · Updated.icc');
 assert.equal(calibration.checked,false);
 connection(true);await refresh();
 await toggle.onclick();
 assert.match(errors[0],/disconnect Moonlight/);
 connection(false);await button.onclick();
 assert.ok(toggle.disabled);
 exit();await refresh();
 assert.equal(profile.hidden,true);
 assert.equal(toggle.title,'Start Dual TV');
 offline=true;await refresh();
 assert.ok(toggle.disabled);
 assert.equal(status.dataset.state,'error');
 offline=false;await refresh();
 assert.equal(toggle.disabled,false);
 const before=reads;
 document.documentElement.dataset.screen='tv';
 window.dispatchEvent(new Event('lunaflix-display'));
 await refresh();
 assert.equal(control('#dualControls').hidden,true);
 assert.equal(reads,before);
});

test('HDR calibration requires host confirmation, protects playback and resets on disconnect or exit',async()=>{
 const {tv,start,sent,event,connection,exit}=setup();
 assert.throws(()=>tv.setCalibration(true),/Start Dual TV/);
 await start();connection(true);
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 const opened=tv.play(viewer('here'),movie,local);
 event(1,'progress');await opened;
 const pending=tv.setCalibration(true);
 assert.equal(sent[2].action,'calibration');
 event(2,'calibration',{ticket:'old-request'});
 assert.equal(tv.status().calibrating,false);
 assert.throws(()=>tv.setCalibration(true),/finish switching/);
 assert.throws(()=>tv.play(viewer('there'),other,remote),/Finish HDR/);
 event(2,'calibration');await pending;
 assert.ok(tv.status().calibrating&&tv.status().local);
 assert.throws(()=>tv.play(viewer('there'),other,remote),/Finish HDR/);
 const restore=tv.setCalibration(false);
 event(3,'calibration');await restore;
 assert.equal(tv.status().calibrating,false);
 const playing=tv.play(viewer('there'),other,remote);
 assert.throws(()=>tv.setCalibration(true),/Close the Moonlight video/);
 event(4,'progress');await playing;
 assert.throws(()=>tv.setCalibration(true),/Close the Moonlight video/);
 event(4,'closed');
 const refused=tv.setCalibration(true);
 event(5,'calibration',{error:'Wait for the display',calibrating:false});
 await assert.rejects(refused,/Wait for the display/);
 assert.equal(tv.status().calibrating,false);
 const enabled=tv.setCalibration(true);
 event(6,'calibration');await enabled;
 connection(false);
 event(6,'calibration');
 assert.ok(!tv.status().calibrating&&tv.status().local);
 connection(true);
 const interrupted=tv.setCalibration(true);
 exit();
 await assert.rejects(interrupted,/closed or disconnected/);
 assert.equal(tv.status().calibrating,false);
});

test('Dual TV lets the overlay handle episode endings while movies still exit automatically',async()=>{
 const {tv,start,sent,event,connection}=setup();
 await start();connection(true);
 const episode=tv.play(viewer('1'),{...movie,kind:'series',season:1,episode:3},local);
 const film=tv.play(viewer('2'),{...other,kind:'movie'},{launcher:'moonlight',roomKey:sent[0].key});
 assert.deepEqual(sent.slice(1).map(s=>s.episode),[true,false]);
 event(1,'progress');event(2,'progress');await Promise.all([episode,film]);
 event(1,'closed',{ended:true});event(2,'closed',{ended:true});
 connection(false);tv.disable();
});
test('Dual TV starts off, refuses a missing host or an active MPC-BE player and never silently falls back',async()=>{
 const {tv,send,exit}=setup();
 assert.equal(tv.status().state,'off');
 assert.throws(()=>dualHost('missing-dual-components'),/optional/);
 tv.running=async()=>true;
 await assert.rejects(tv.enable(),/MPC-BE/);
 tv.running=async()=>false;
 await tv.enable();
 assert.equal(tv.status().state,'starting');
 assert.throws(()=>tv.play(viewer('1'),movie,local),/unavailable/);
 await assert.rejects(tv.enable(),/already/);
 send({event:'failed',error:'No separate speakers'});
 exit();
 assert.equal(tv.status().state,'off');
 assert.equal(tv.status().error,'No separate speakers');
 assert.throws(()=>tv.play(viewer('2'),movie,{launcher:'moonlight'}),/unavailable/);
 const normal=new ProfilePlayback({}, {}, {settings:()=>({dualActive:true})});
 await assert.rejects(normal.start({},movie),/Dual TV/);
});
function savedState(t){
 const dir=mkdtempSync(join(tmpdir(),'lunaflix-signin-'));
 mkdirSync(join(dir,'dual'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return ()=>signInFlag(dir);
}
test('Sign-in restores only a working Dual TV session and manual End cancels the next start',async t=>{
 const saved=savedState(t),first=setup(saved());
 await first.tv.resume(()=>assert.fail('off at sign-in must be a no-op'));
 assert.deepEqual(first.sent,[]);
 await first.tv.enable();
 assert.equal(first.sent[0].atSignIn,false);
 assert.equal(saved().pending(),false);
 first.send({event:'ready'});
 assert.equal(saved().pending(),true);
 first.connection(true);
 assert.throws(()=>first.tv.disable(),/disconnect/);
 assert.equal(saved().pending(),true);
 const movieA=first.tv.play(viewer('1'),movie,local);
 first.event(1,'progress');await movieA;
 first.send({event:'shutdown'});
 first.event(1,'closed',{position:170});
 first.exit();
 assert.equal(first.tv.state,'off');
 assert.equal(first.tv.error,'');
 assert.equal(first.records.at(-1)[2],170);
 assert.equal(saved().pending(),true);
 const next=setup(saved());
 assert.equal(next.tv.state,'off');
 await next.tv.resume(async()=>true);
 assert.equal(next.sent[0].atSignIn,true);
 assert.notEqual(next.sent[0].key,first.sent[0].key);
 assert.equal(saved().pending(),false);
 next.send({event:'ready'});
 await next.tv.resume(()=>assert.fail('duplicate startup'));
 assert.equal(next.sent.length,1);
 assert.equal(next.tv.slots.size,0);
 assert.equal(saved().pending(),true);
 next.tv.disable();
 assert.equal(saved().pending(),false);
 next.exit();
 const off=setup(saved());
 await off.tv.resume(()=>assert.fail('manual End must stick'));
 assert.equal(off.sent.length,0);
});
test('Sign-in leaves existing playback alone and never repeats failed display approval',async t=>{
 const saved=savedState(t);
 saved().set(true);
 const busy=setup(saved());
 await assert.rejects(busy.tv.resume(async()=>false),/Finish playback/);
 assert.equal(busy.sent.length,0);
 assert.equal(saved().pending(),false);
 saved().set(true);
 const canceled=setup(saved());
 await canceled.tv.resume(async()=>true);
 canceled.send({event:'failed',error:'Display approval canceled'});
 canceled.exit();
 assert.match(canceled.tv.error,/canceled/);
 assert.equal(saved().pending(),false);
 await canceled.tv.resume(()=>assert.fail('declined elevation must not be retried'));
 assert.equal(canceled.sent.length,1);
 const lost=setup(saved());await lost.start();
 lost.send({event:'failed',error:'Display lost'});lost.exit();
 assert.equal(saved().pending(),false);
});
test('After a display failure the LG can finish and save progress while new launches are blocked',async t=>{
 const saved=savedState(t),{tv,start,event,send,connection,records,closed,exit}=setup(saved());
 await start();connection(true);
 const localMovie=tv.play(viewer('1'),movie,local);
 event(1,'progress',{position:216});await localMovie;
 connection(false);send({event:'failed',error:'Moonlight display unavailable.'});
 assert.equal(tv.status().state,'stopping');
 assert.equal(tv.status().local,true);
 assert.equal(tv.status().connected,false);
 assert.equal(saved().pending(),false);
 assert.throws(()=>tv.play(viewer('2'),other,local),/unavailable/);
 event(1,'progress',{position:225});
 event(1,'closed',{position:240});exit();
 assert.deepEqual(records.map(r=>[r[2],r[5]]),[[216,false],[225,false],[240,true]]);
 assert.deepEqual(closed.map(s=>s[0]),['local']);
 assert.equal(tv.status().state,'off');
 assert.equal(tv.status().error,'Moonlight display unavailable.');
});
test('RTX priority skips native UHD HDR on the LG in either launch order',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'lunaflix-rtx-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 mkdirSync(join(dir,'dual'));
 const pref=localRtxFlag(dir);
 assert.equal(pref.pending(),false);
 for(const [enabled,width,color_transfer,priority] of [
  [false,1920,'bt709',false],
  [true,1920,'bt709',true],
  [true,1920,'smpte2084',true],
  [true,3840,'bt709',true],
  [true,3840,'smpte2084',false],
 ]){
  for(const localFirst of [true,false]){
   pref.set(enabled);
   const probes=[];
   const {tv,start,sent,connection,event}=setup(signInFlag(dir),localRtxFlag(dir),async file=>{
    probes.push(file);
    return {streams:[{codec_type:'video',width,height:width*9/16,color_transfer}]};
   });
   await start();connection(true);
   assert.equal(tv.status().preferLocalRtx,enabled);
   const remote={launcher:'moonlight',roomKey:sent[0].key};
   const a=tv.play(viewer('1'),movie,localFirst?local:remote);
   await nextTurn();
   event(1,'progress');await a;
   const b=tv.play(viewer('2'),other,localFirst?remote:local);
   await nextTurn();
   event(2,'progress');await b;
   assert.deepEqual(probes,enabled?[localFirst?movie.path:other.path]:[]);
   assert.deepEqual(sent.slice(1).map(x=>x.preferLocalRtx),[priority&&localFirst,priority&&!localFirst]);
   event(1,'closed');event(2,'closed');connection(false);tv.disable();
   assert.equal(localRtxFlag(dir).pending(),enabled);
  }
 }
});
test('unavailable metadata keeps priority and a late result cannot start a movie in a new session',async()=>{
 const pending=Promise.withResolvers();
 let calls=0;
 const {tv,start,sent,event,exit}=setup(null,{pending:()=>true},async()=>{
  if(++calls===1)return pending.promise;
  throw Error('ffprobe unavailable');
 });
 await start();
 const old=tv.play(viewer('1'),movie,local);
 assert.throws(()=>tv.play(viewer('2'),other,local),/Close/);
 exit();await assert.rejects(old,/closed/);
 await start();
 const current=tv.play(viewer('2'),other,local);
 pending.resolve({streams:[]});
 await nextTurn();
 assert.deepEqual(sent.map(m=>m.action),['start','start','play']);
 assert.equal(sent[2].path,other.path);
 assert.equal(sent[2].preferLocalRtx,true);
 event(2,'progress');await current;
 event(2,'closed');tv.disable();
});
test('Dual TV pins Moonlight to its current session and saves simultaneous views separately',async()=>{
 const {tv,start,sent,send,event,closed,records,exit,connection}=setup();
 await start();
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 assert.ok(remote.roomKey);assert.equal(tv.status().key,undefined);
 assert.throws(()=>tv.play(viewer('2'),movie,remote),/Reconnect/);
 connection(true);
 assert.throws(()=>tv.play(viewer('2'),movie,{...remote,roomKey:'wrong'}),/Reconnect/);
 assert.throws(()=>tv.play(viewer('2'),movie,{launcher:'tv'}),/Start/);
 assert.throws(()=>tv.play(viewer('2'),movie,{...local,roomKey:remote.roomKey}),/Start/);
 const a=viewer('1',321.4),b=viewer('2',219);
 b.experience={dim:false};
 const film={...movie,kind:'movie',groupId:'film',originalLanguage:'ko'};
 a.states.film={audioLanguage:'de',subtitleLanguage:'en'};
 b.states.film={subtitleLanguage:'off'};
 const one=tv.play(a,film,{...local,player:'wrong.exe',originalLanguage:'fr'});
 assert.throws(()=>tv.play(a,movie,remote),/profile/);
 const two=tv.play(b,film,{...remote,fromStart:true,tvText:'extra'});
 assert.deepEqual(sent.slice(1).map(s=>s.fade),[true,false]);
 assert.match(sent[1].tracks,process.platform==='win32'?/^ko-de-en-[a-f0-9]{32}$/:/^ko$/);
 assert.match(sent[2].tracks,process.platform==='win32'?/^ko-und-off-[a-f0-9]{32}$/:/^ko$/);
 assert.ok(sent.slice(1).every(s=>s.player==='installed-mpc-be64.exe'&&s.ffmpeg==='installed-ffmpeg.exe'));
 assert.equal(Buffer.from(sent[1].label,'base64').toString(),'movie');
 assert.match(sent[1].style,/-desktop$/);assert.match(sent[2].style,/-extra$/);
 assert.throws(()=>tv.play(a,other,local),/Close/);
 assert.ok(tv.uses('1','a'));assert.ok(!tv.uses('1','b'));
 assert.deepEqual(sent.slice(1).map(s=>[s.room,s.start]),[['local',321],['remote',0]]);
 assert.notEqual(sent[1].ticket,sent[2].ticket);
 event(2,'progress');event(1,'progress',{position:370});
 assert.equal((await one).playbackRank,2);assert.equal((await two).playbackRank,1);
 assert.throws(()=>tv.disable(),/disconnect/);
 connection(false);
 event(2,'closed',{position:77});
 assert.equal(tv.status().local,true);
 assert.equal(tv.status().remote,false);
 assert.deepEqual(closed.map(s=>s[0]),['remote']);
 send({...sent[2],event:'progress',room:'local',duration:300,position:1});
 assert.equal(records.length,3);
 event(1,'closed',{position:4200,ended:true});
 assert.deepEqual(closed.map(([room,profile,,id])=>[room,profile,id]),[['remote','2','a'],['local','1','a']]);
 assert.deepEqual(records.slice(-2),[['2','a',77,4200,false,true],['1','a',4200,4200,true,true]]);
 tv.disable();assert.equal(sent.at(-1),null);exit();
 assert.equal(tv.status().state,'off');
 await start();connection(true);
 assert.throws(()=>tv.play(b,movie,remote),/Reconnect/);
});
test('A failed start, stale progress and a disconnect cannot close another movie',async()=>{
 const {tv,start,sent,event,connection,exit,records,closed}=setup();
 await start();connection(true);
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 const p=viewer('1');
 const localMovie=tv.play(p,movie,local);
 const remoteMovie=tv.play(p,other,remote);
 event(2,'error',{error:'Audio output missing'});await assert.rejects(remoteMovie,/Audio/);
 const again=tv.play(p,other,remote);
 event(2,'closed');
 assert.equal(tv.status().remote,true);
 assert.equal(records.length,0);
 event(1,'progress');await localMovie;
 exit();
 await assert.rejects(again,/closed/);
 assert.equal(tv.status().state,'off');
 assert.match(tv.status().error,/unexpectedly/);
 assert.deepEqual(closed.map(s=>s[0]),['local']);
});
test('Continue Streaming can resume the saved remote movie while the LG keeps playing',async()=>{
 const {tv,start,sent,event,connection,closed,records}=setup();
 await start();connection(true);
 const remote={launcher:'moonlight',roomKey:sent[0].key};
 const here=tv.play(viewer('1'),movie,local);
 const there=tv.play(viewer('2'),other,remote);
 event(1,'progress');event(2,'progress');await Promise.all([here,there]);
 connection(false);
 event(2,'closed',{position:179});
 assert.deepEqual(records.at(-1),['2','b',179,4200,false,true]);
 assert.throws(()=>tv.play(viewer('2'),other,remote),/Reconnect/);
 connection(true);
 const resumed=tv.play(viewer('2',179),other,remote);
 assert.equal(sent[3].start,179);
 event(3,'progress',{position:180});await resumed;
 event(2,'closed'); // A late close from before the disconnect.
 event(1,'progress',{position:510});
 assert.equal(tv.status().local,true);assert.equal(tv.status().remote,true);
 assert.deepEqual(closed.map(s=>s[0]),['remote']);
 assert.deepEqual(records.at(-1),['1','a',510,4200,false,false]);
 event(3,'closed');event(1,'closed');
});
