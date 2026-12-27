import test from 'node:test';
import assert from 'node:assert/strict';
import {Profiles} from '../app/profiles.mjs';
import {ProfilePlayback} from '../app/profile-playback.mjs';
import {playerCommand,playbackTracks} from '../app/player.mjs';
import {connect} from 'node:net';
import {once} from 'node:events';
import {continueFor} from '../app/public/continue.js';
import {PlaybackProgress} from '../app/progress.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('removing the original viewer retires legacy history and only their playback records',async()=>{
 const {profiles,first,other,get,put,service}=fixture();
 profiles.data.legacyBaseline={f:120};
 profiles.data.owners={f:first.id,ep:other.id};
 profiles.data.sessions=[{profileId:first.id},{profileId:other.id}];
 profiles.remove(first.id);
 await assert.rejects(service.start(first,items[0]),/no longer exists/);
 const saved=new Profiles(get,put);
 assert.deepEqual(saved.get(),other);
 assert.deepEqual(saved.data.owners,{ep:other.id});
 assert.deepEqual(saved.data.sessions,[{profileId:other.id}]);
 assert.equal(saved.data.legacyBaseline,undefined);
 assert.equal(saved.seed({readable:true,positions:{}},items),false);
 assert.throws(()=>saved.remove(other.id),/at least one/);
});
const items=[{id:'f',groupId:'film',path:'E:/Movies/F.mkv',kind:'movie',size:1},{id:'ep',groupId:'show',path:'E:/TV/1.mkv',kind:'series',season:1,episode:1},{id:'next',groupId:'show',path:'E:/TV/2.mkv',kind:'series',season:1,episode:2},{id:'old',groupId:'legacy',importedWatched:true,kind:'movie'}];
function fixture(){
 const store={states:{film:{watched:true}}},get=(k,d)=>structuredClone(store[k]??d),put=(k,v)=>{store[k]=structuredClone(v);};
 const profiles=new Profiles(get,put,items),first=profiles.get(),other=profiles.get(profiles.add('Guest').id);
 let running=false,readable=true;
 const trace=[],raw={},reader={cache:{f:{duration:6000},ep:{duration:1800}},value:{positions:{}},warm:async()=>{},snapshot:async()=>({readable,positions:structuredClone(raw)}),reset:async f=>{raw[f.id].position=0;trace.push('reset '+f.id);}};
 const point=(id,position,rank=0)=>{raw[id]={position,historyPath:items.find(f=>f.id===id).path,rank,duration:reader.cache[id]?.duration};};
 const opts={items:()=>items,settings:()=>({}),isRunning:async()=>running,launch:async(a,b,c,sec)=>{trace.push(sec);running=true;return {visible:true};}};
 const service=new ProfilePlayback(profiles,reader,opts);
 return {profiles,first,other,service,point,trace,store,reader,get,put,opts,offline:()=>{readable=false;},close:async()=>{running=false;await service.closed();}};
}
test('a player close only signals positions actually saved for the launching viewer',async()=>{
 const x=fixture(),saved=[];
 x.service.onSaved=files=>saved.push(files);
 await x.service.start(x.first,items[0]);
 await x.close();
 assert.deepEqual(saved,[]);
 await x.service.start(x.other,items[1]);
 x.point('ep',308);
 await x.service.closed();
 assert.deepEqual(saved,[]);
 await x.close();
 await x.close();
 assert.deepEqual(saved,[[{id:'ep',profileId:x.other.id}]]);
 assert.equal(x.other.positions.ep.position,308);
});
test('audio and subtitle languages follow only that viewer and series across episodes and restarts',{skip:process.platform!=='win32'},async()=>{
 const x=fixture();
 x.first.states.show={watched:false};
 x.service.launch=async(...args)=>playerCommand(...args);
 const {playerWindow:{args}}=await x.service.start(x.first,{...items[1],originalLanguage:'en'});
 const tracks=args[args.indexOf('-Tracks')+1];
 assert.match(tracks,/^en-und-und-[a-f0-9]{32}$/);
 const pipe=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+tracks.split('-')[3]);
 await once(pipe,'connect');
 pipe.write('audio:it\nsubtitle:off\nsub');
 pipe.write('title:eng\naudio:d');
 pipe.end('e\n');
 await once(pipe,'close');
 await x.close();
 const saved=new Profiles(x.get,x.put,items);
 assert.deepEqual(saved.get().states.show,{watched:false,audioLanguage:'de',subtitleLanguage:'en'});
 const next={...items[2],originalLanguage:'en'};
 assert.match(playbackTracks(saved,saved.get(),next),/^en-de-en-/);
 assert.match(playbackTracks(saved,saved.get(x.other.id),next),/^en-und-und-/);
 assert.match(playbackTracks(saved,saved.get(),{...next,groupId:'elsewhere'}),/^en-und-und-/);
 saved.setTrackLanguage(saved.get(),next,'audio','und');
 assert.equal(saved.get().states.show.audioLanguage,'de');
 assert.deepEqual(saved.get().states.film,{watched:true});
});
test('resuming a movie after a restart restores audio, subtitles off and position',{skip:process.platform!=='win32'},async()=>{
 const x=fixture(),film={...items[0],originalLanguage:'en'};
 x.service.launch=async(...args)=>playerCommand(...args);
 const {playerWindow:{args}}=await x.service.start(x.first,film);
 const tracks=args[args.indexOf('-Tracks')+1];
 assert.match(tracks,/^en-und-und-[a-f0-9]{32}$/);
 const pipe=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+tracks.split('-')[3]);
 await once(pipe,'connect');
 pipe.end('audio:de\nsubtitle:en\nsubtitle:off\n');
 await once(pipe,'close');
 x.point('f',1345);
 await x.close();

 const saved=new Profiles(x.get,x.put,items);
 const service=new ProfilePlayback(saved,x.reader,{...x.opts,launch:x.service.launch});
 const {playerWindow:{args:resume}}=await service.start(saved.get(),film);
 assert.equal(resume[resume.indexOf('-StartMilliseconds')+1],'1345000');
 assert.match(resume[resume.indexOf('-Tracks')+1],/^en-de-off-[a-f0-9]{32}$/);
 assert.deepEqual(saved.get().states.film,{watched:true,audioLanguage:'de',subtitleLanguage:'off'});
 assert.match(playbackTracks(saved,saved.get(),{...film,id:'extended'}),/^en-de-off-/);
 assert.match(playbackTracks(saved,saved.get(x.other.id),film),/^en-und-und-/);
 assert.match(playbackTracks(saved,saved.get(),{...film,groupId:'other'}),/^en-und-und-/);
});
test('duplicate tracks survive a player and server restart for just that viewer and file',{skip:process.platform!=='win32'},async()=>{
 const x=fixture(),film={...items[0],originalLanguage:'id'};
 const save=async(profiles,choices)=>{
  const args=playbackTracks(profiles,profiles.get(),film);
  const pipe=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+args.split('-')[3]);
  await once(pipe,'connect');
  pipe.end(choices);
  await once(pipe,'close');
  return args;
 };
 x.first.states.film.subtitleLanguage='en';
 x.first.states.f={lastPlayed:'yesterday'};
 await save(x.profiles,'audio:en.1.2\nsubtitle:en.2.3\naudio:en.2.2\n');
 const saved=new Profiles(x.get,x.put);
 const launch=(viewer,file)=>playbackTracks(saved,viewer,{...film,...file});
 assert.match(launch(saved.get()),/^id-en\.2\.2-en\.2\.3-/);
 assert.match(launch(saved.get(x.other.id)),/^id-und-und-/);
 assert.match(launch(saved.get(),{id:'extended'}),/^id-en-en-/);
 assert.match(launch(saved.get(),{size:2}),/^id-en-en-/);
 assert.equal(saved.get().states.f.lastPlayed,'yesterday');
 assert.equal(saved.get().states.film.watched,true);
 await save(saved,'subtitle:off\n');
 assert.match(launch(saved.get()),/^id-en\.2\.2-off-/);
 assert.equal(saved.get().states.f.subtitleTrack,undefined);
 await save(saved,'subtitle:en.1.3\n');
 assert.match(launch(saved.get()),/^id-en\.2\.2-en\.1\.3-/);
});
test('track numbers are validated and a failed save preserves both choices',()=>{
 const {profiles,first}=fixture(),item=items[1];
 const save=track=>profiles.setTrackLanguage(first,item,'audio','eng',track);
 assert.equal(save({number:2,count:2}),true);
 for(const track of [null,{number:0,count:2},{number:3,count:2},{number:'1',count:2},{number:1,count:10000}]){
  assert.equal(save(track),false);
 }
 const before=structuredClone(first.states);
 profiles.put=()=>{throw Error('write failed');};
 assert.throws(()=>save({number:1,count:2}),/write failed/);
 assert.deepEqual(first.states,before);
});
test('subtitle choices survive watched updates, unknown languages and failed writes',()=>{
 const x=fixture(),item=items[1];
 x.profiles.setTrackLanguage(x.first,item,'subtitle','off');
 x.profiles.setTrackLanguage(x.first,item,'audio','deu');
 x.profiles.setSeasonWatched(x.first,'show',1,true,items);
 assert.equal(x.profiles.setTrackLanguage(x.first,item,'subtitle','und'),false);
 assert.equal(x.profiles.setTrackLanguage(x.first,item,'audio','off'),false);
 assert.deepEqual(x.first.states.show,{subtitleLanguage:'off',audioLanguage:'de'});
 x.profiles.put=()=>{throw Error('write failed');};
 assert.throws(()=>x.profiles.setTrackLanguage(x.first,item,'subtitle','en'),/write failed/);
 assert.equal(x.first.states.show.subtitleLanguage,'off');
});
test('one-time migration retains first viewer history and legacy flags; new profiles and external plays stay independent',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();
 assert.equal(x.first.states.film.watched,true);assert.equal(x.first.states.old.watched,true);assert.equal(x.first.positions.f.position,2700);
 assert.deepEqual(x.other.states,{});assert.deepEqual(x.other.positions,{});
 x.point('f',999);x.point('ep',1234);await x.service.ready();await x.service.closed();
 assert.equal(x.first.positions.f.position,2700);assert.equal(x.first.positions.ep,undefined);
 const restored=new Profiles(x.get,x.put,items);assert.deepEqual(restored.list(),x.profiles.list());assert.equal(restored.get().positions.f.position,2700);
 assert.deepEqual(x.store.states,{film:{watched:true}});
});
test('Start over launches at zero without resetting the existing resume point before playback',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();
 await x.service.start(x.first,items[0],{fromStart:true});
 assert.deepEqual(x.trace,[0]);
 assert.equal(x.first.positions.f.position,2700);
 assert.deepEqual(x.other.positions,{});
});
test('two profiles launch the same movie at different offsets and resume after an app restart',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();await x.service.start(x.other,items[0]);
 assert.deepEqual(x.trace,[0]);await assert.rejects(x.service.start(x.first,items[0]),/other profile/);
 x.point('f',800);await x.close();await x.service.start(x.first,items[0]);assert.equal(x.trace.at(-1),2700);
 x.point('f',2900);await x.close();assert.equal(x.other.positions.f.position,800);assert.equal(x.first.positions.f.position,2900);
 const restored=new Profiles(x.get,x.put,items), service=new ProfilePlayback(restored,x.reader,x.opts);
 await service.start(restored.get(x.other.id),items[0]);assert.equal(x.trace.at(-1),800);
});
test('a fullscreen library launches fullscreen playback without changing the viewer position or the windowed preference',async()=>{
 const x=fixture();x.point('f',1800);await x.service.ready();const calls=[];let prefer=false;
 x.service.settings=()=>({player:'MPC',fullscreen:prefer});x.service.launch=async(...args)=>calls.push(args);
 const appearance={bg:'#03060c',panel:'#080f1c',accent:'#5379ac'};
 x.other.experience={dim:false};
 await x.service.start(x.first,items[0],{fullscreen:true,appearance,tvText:'extra'});await x.close();
 await x.service.start(x.other,items[0],{fullscreen:false});await x.close();
 prefer=true;await x.service.start(x.other,items[0]);
 assert.deepEqual(calls.map(([,p,full,seek])=>[p,full,seek]),[[items[0].path,true,1800],[items[0].path,false,0],[items[0].path,true,0]]);
 assert.deepEqual(calls[0][5],{title:'F',appearance,tvText:'extra'});
 assert.deepEqual(calls.map(call=>playerCommand(...call).args.includes('-Fade')),[true,false,false]);
});
test('opting out of the overlay keeps native fullscreen playback and resume',async()=>{
 const x=fixture();x.point('f',370);await x.service.ready();
 x.service.settings=()=>({player:'MPC',fullscreen:true,playerOverlay:false});
 x.service.launch=async(...args)=>args;
 const {playerWindow}=await x.service.start(x.first,{...items[0],originalLanguage:'ko'},{launcher:'tv'});
 assert.deepEqual(playerWindow.slice(0,6),['MPC',items[0].path,true,370,'tv',null]);
 const {args}=playerCommand(...playerWindow);
 assert.ok(args.includes('-Fade'),'startup cover works without the custom playback controls');
 assert.match(args[args.indexOf('-Tracks')+1],process.platform==='win32'?/^ko-und-und-[a-f0-9]{32}$/:/^ko$/);
});
test('TV episodes and movies share the same Moonlight launch path with either set of controls',async()=>{
 for(const playerOverlay of [true,false]){
  const x=fixture();
  x.service.settings=()=>({player:'MPC',fullscreen:true,playerOverlay});
  x.service.launch=async(...args)=>playerCommand(...args);
  for(const launcher of ['tv','desktop']){
   const commands=[];
   for(const item of items.slice(0,2)){
    const {playerWindow:{args}}=await x.service.start(x.first,item,{launcher});
    assert.equal(args[args.indexOf('-OriginRole')+1],launcher);
    assert.equal(args[args.indexOf('-Media')+1],item.path);
    assert.equal(args.includes('-OverlayTitle'),playerOverlay);
    commands.push(args.filter(a=>a.startsWith('-')));
    await x.close();
   }
   assert.deepEqual(commands[1],commands[0]);
  }
 }
});
test('reset only the chosen viewer; reset native history only when its saved value belongs to that viewer',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();await x.service.start(x.other,items[0]);x.point('f',1200);await x.close();
 await x.service.reset(x.first,items[0]);assert.equal(x.first.positions.f.position,0);assert.equal(x.other.positions.f.position,1200);assert.deepEqual(x.trace,[0]);
 await x.service.reset(x.other,items[0]);assert.deepEqual(x.trace,[0,'reset f']);assert.equal(x.other.positions.f.position,0);
});
test('unchanged native position from a different viewer is never copied on close or launch failure',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();await x.service.start(x.other,items[0]);await x.close();
 assert.equal(x.other.positions.f,undefined);
 x.service.launch=async()=>{throw Error('failed to show window');};await assert.rejects(x.service.start(x.other,items[1]),/failed/);
 assert.equal(x.profiles.data.sessions.length,0);assert.equal(x.other.states.ep?.lastPlayed,undefined);
});
test('episode completion, next up, prompts and whole-show watched flags belong only to the viewer who played',async()=>{
 const x=fixture();await x.service.ready();const {playbackRank}=await x.service.start(x.other,items[1]);x.point('ep',1720);await x.close();
 const show={kind:'series',files:items.slice(1,3)},other=x.profiles.view(x.other,x.reader.cache),first=x.profiles.view(x.first,x.reader.cache);
 assert.equal(other.positions.ep.rank,playbackRank);
 assert.equal(other.confirmations.length,1);assert.equal(first.confirmations.length,0);assert.equal(continueFor(show,other.positions).file.id,'next');assert.equal(continueFor(show,first.positions),undefined);
 assert.throws(()=>x.profiles.acknowledge(x.first,other.confirmations[0].key,true,items),/no longer/);
 x.profiles.acknowledge(x.other,other.confirmations[0].key,true,items);assert.equal(x.other.states.ep.watched,true);assert.equal(x.first.states.ep,undefined);
 x.profiles.setWatched(x.first,'show',true,items);assert.equal(x.first.states.next.watched,true);assert.equal(x.other.states.next,undefined);
});
test('automatic episode marking uses the normal completion threshold and keeps movie prompts',async()=>{
 const x=fixture(),p=x.other;
 await x.service.ready();
 x.profiles.setWatched(p,'show',false,items);
 x.profiles.setAutoMarkEpisodes(p,true);
 await x.service.start(p,items[1]);x.point('ep',700);await x.close();
 assert.equal(p.states.ep.watched,false);
 assert.equal(p.prompts.length,0);
 await x.service.start(p,items[0]);x.point('f',5900);await x.close();
 assert.deepEqual(p.prompts.map(e=>e.id),['f']);
 assert.equal(p.states.f.watched,undefined);
 await x.service.start(p,items[1]);x.point('ep',1720);await x.close();
 const restored=new Profiles(x.get,x.put).get(p.id);
 assert.equal(restored.autoMarkEpisodes,true);
 assert.equal(restored.states.ep.watched,true);
 assert.ok(restored.states.ep.lastPlayed);
 assert.equal(restored.states.next.watched,false);
 assert.equal(restored.states.show.watched,undefined);
 assert.deepEqual(restored.prompts.map(e=>e.id),['f']);
 assert.equal(x.first.states.ep,undefined);
 assert.equal(continueFor({kind:'series',files:items.slice(1,3)},restored.positions).file.id,'next');
 x.profiles.setAutoMarkEpisodes(p,false);
 x.reader.cache.next={duration:1800};
 await x.service.start(p,items[2]);x.point('next',1799);await x.close();
 assert.equal(p.states.next.watched,false);
 assert.deepEqual(p.prompts.map(e=>e.id),['f','next']);
});
test('the same profile setting applies to phone endings and stops, never to heartbeats or movies',()=>{
 const {profiles,first,other}=fixture();
 profiles.setAutoMarkEpisodes(other,true);
 profiles.recordBrowserPlayback(other,items[1],1740,1800,false,false);
 assert.equal(other.states.ep.watched,undefined);
 profiles.recordBrowserPlayback(other,items[1],1740,1800,false,true);
 assert.equal(other.states.ep.watched,true);
 profiles.recordBrowserPlayback(other,items[2],90,90,true,true);
 assert.equal(other.states.next.watched,true);
 assert.deepEqual(other.prompts,[]);
 profiles.recordBrowserPlayback(other,items[0],6000,6000,true,true);
 assert.equal(other.prompts[0].id,'f');
 assert.equal(other.states.f.watched,undefined);
 profiles.recordBrowserPlayback(first,items[1],1800,1800,true,true);
 assert.equal(first.prompts[0].id,'ep');
 assert.equal(first.states.ep.watched,undefined);
});
test('offline progress reaches the correct PC and TV start point and keeps real viewing order',async()=>{
 const {profiles,first,other,get,put,reader,opts,trace}=fixture();
 const at=Date.now()-120000;
 const movie={id:'f',at,position:870.6,duration:6000,ended:false,stopped:true};
 const end={id:'ep',at:at+1000,position:1800,duration:1800,ended:true,stopped:false};
 profiles.setAutoMarkEpisodes(other,true);
 profiles.recordBrowserPlayback(other,items[2],480,1800,false,true);
 assert.deepEqual(profiles.syncOffline(other,[movie,end],items),['saved','saved']);
 assert.deepEqual(profiles.syncOffline(other,[movie,end],items),['duplicate','duplicate']);
 assert.equal(other.states.ep.watched,true);
 assert.equal(other.states.f.lastPlayed,new Date(at).toISOString());
 assert.equal(first.positions.f,undefined);
 assert.equal(first.states.ep,undefined);
 const restored=new Profiles(get,put,items),viewer=restored.get(other.id);
 const card=continueFor({kind:'series',files:items.slice(1,3)},restored.view(viewer,reader.cache).positions);
 assert.equal(card.file.id,'next');
 assert.equal(card.position,480);
 const service=new ProfilePlayback(restored,reader,opts);
 await service.start(viewer,items[0],{launcher:'tv'});
 assert.deepEqual(trace,[870]);
});
test('pending plays respect active native playback, later exits, explicit resets and newer watched choices',async()=>{
 const {profiles,other,service,point,close}=fixture();
 const pending={id:'ep',at:Date.now()-20000,position:390,duration:1800,ended:false,stopped:true};
 const apply=entry=>profiles.syncOffline(other,[entry],items)[0];
 await service.start(other,items[1]);
 assert.equal(apply(pending),'retry');
 point('ep',675);
 await close();
 assert.equal(apply(pending),'newer');
 assert.equal(other.positions.ep.position,675);
 profiles.reset(other,'ep');
 assert.equal(apply(pending),'newer');
 assert.equal(other.positions.ep.position,0);
 profiles.setSeasonWatched(other,'show',1,false,items);
 assert.equal(apply({id:'next',at:pending.at,watched:true}),'newer');
 assert.equal(other.states.next.watched,false);
 assert.equal(apply({...pending,id:'missing'}),'retry');
 assert.equal(apply({...pending,at:Date.now()+60000}),'retry');
});
test('offline completion keeps normal confirmation rules, scoped marks and safe retries on a failed save',()=>{
 const {profiles,other}=fixture(),at=Date.now()-5000;
 profiles.setTrackLanguage(other,items[1],'audio','eng');
 const end={id:'ep',at,position:1750,duration:1800,ended:false,stopped:true};
 const put=profiles.put;
 profiles.put=()=>{throw Error('disk full');};
 assert.throws(()=>profiles.syncOffline(other,[end],items),/disk full/);
 assert.equal(other.positions.ep,undefined);
 assert.deepEqual(other.prompts,[]);
 profiles.put=put;
 assert.deepEqual(profiles.syncOffline(other,[end,end],items),['saved','duplicate']);
 assert.equal(other.prompts.length,1);
 assert.equal(other.positions.ep.completed,true);
 assert.deepEqual(profiles.syncOffline(other,[{id:'ep',at:at+50,watched:true}],items),['saved']);
 assert.deepEqual(other.prompts,[]);
 assert.equal(other.states.ep.watched,true);
 assert.equal(other.states.next,undefined);
 assert.equal(other.states.show.audioLanguage,'en');
 const replay={...end,at:at+100,position:302};
 assert.deepEqual(profiles.syncOffline(other,[replay],items),['saved']);
 assert.equal(profiles.startTime(other,'ep',{}),302);
});
test('the download snapshot waits for native playback and carries subsequent resets and season edits',async()=>{
 const {profiles,other,first,service,reader,point,close}=fixture();
 const snapshot=()=>profiles.downloadHistory(other,[items[1],items[2]],reader.cache);
 await service.start(other,items[1]);
 assert.deepEqual(snapshot(),{playing:true,history:{}});
 point('ep',1528);
 await close();
 const {playing,history:{ep}}=snapshot();
 assert.equal(playing,false);
 assert.ok(ep.updated);
 assert.equal(ep.position,1528);
 assert.equal(ep.duration,1800);
 assert.equal(ep.completed,false);
 profiles.reset(other,'ep');
 assert.equal(snapshot().history.ep.position,0);
 assert.ok(snapshot().history.ep.updated>=ep.updated);
 profiles.setSeasonWatched(other,'show',1,true,items);
 const {history}=snapshot();
 assert.equal(history.ep.watched,true);
 assert.ok(history.next.watchedAt);
 assert.equal(history.next.position,undefined);
 assert.deepEqual(profiles.downloadHistory(first,items.slice(1,3),reader.cache).history,{});
});
test('a failed preference write leaves automatic marking off',()=>{
 const {profiles,other}=fixture();
 profiles.put=()=>{throw Error('Storage full');};
 assert.throws(()=>profiles.setAutoMarkEpisodes(other,true),/Storage full/);
 assert.ok(!other.autoMarkEpisodes);
});
test('moving or replacing a file transfers saved progress and flags for every viewer',async()=>{
 const x=fixture();x.point('f',2700);await x.service.ready();await x.service.start(x.other,items[0]);x.point('f',700);await x.close();
 x.profiles.move('f','new','E:/New/F.mkv');assert.equal(x.first.positions.new.position,2700);assert.equal(x.other.positions.new.position,700);assert.equal(x.other.positions.f,undefined);assert.equal(x.profiles.data.owners.new,x.other.id);
});
test('names are validated and renaming does not change identity',()=>{
 const x=fixture();assert.throws(()=>x.profiles.add(' guest '));assert.throws(()=>x.profiles.add('   '));x.profiles.rename(x.other,'Living room');assert.equal(x.profiles.get(x.other.id).name,'Living room');
});
test('the queued episode survives short exits, including a player exit at zero, and resumes at two minutes',async()=>{
 const x=fixture(),show={kind:'series',files:items.slice(1,3)},p=x.other;
 const card=profile=>continueFor(show,x.profiles.view(profile,x.reader.cache).positions);
 await x.service.ready();await x.service.start(p,items[1]);x.point('ep',1790);await x.close();
 assert.equal(card(p).file.id,'next');
 for(const seconds of [0,10,119,120]){
  await x.service.start(p,items[2]);if(seconds===120)x.reader.cache.next={duration:1800};
  x.point('next',seconds);await x.close();
  const result=card(p);assert.equal(result.file.id,'next');assert.equal(!!result.nextUp,seconds<120);
  assert.equal(result.position,seconds<120?0:seconds);assert.equal(result.rank,p.positions.next.rank);
  assert.equal(card(x.first),undefined);
 }
 await x.service.reset(p,items[2]);assert.equal(card(p),undefined);
 await x.service.start(p,items[2]);x.point('next',0);await x.close();
 const restored=new Profiles(x.get,x.put,items);
 assert.equal(continueFor(show,restored.view(restored.get(p.id),x.reader.cache).positions).nextUp,true);
 await x.service.reset(p,items[2]);assert.equal(card(p),undefined);
});
test('upgrade during playback merges the final legacy position once without changing an explicitly reset title',()=>{
 const x=fixture(),snapshot=(a,b)=>({readable:true,found:true,positions:{f:{position:a,rank:0,duration:6000},ep:{position:b,rank:1,duration:1800}}});
 x.profiles.seed(snapshot(650,300),items,true);
 x.profiles.reset(x.first,'ep');x.profiles.finishLegacy(snapshot(1600,300));x.profiles.finishLegacy(snapshot(2000,950));
 assert.equal(x.first.positions.f.position,1600);assert.equal(x.first.positions.ep.position,0);assert.deepEqual(x.other.positions,{});
});
test('real MPC-BE history file supplies one offset while two viewers keep independent resume times',async()=>{
 const temp=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(temp,'lunaflix-resume-fixture-'));
 try{
  const player=path.join(dir,'mpc-be64.exe'),media=path.join(dir,'Fixture.mkv'),history=path.join(dir,'history.mpc_lst');
  await fs.writeFile(path.join(dir,'mpc-be64.ini'),'[Settings]\r\n');
  const raw=async t=>fs.writeFile(history,'\ufeff[001]\r\nPath='+media+'\r\nPosition='+t+'\r\n','utf16le');
  const item={...items[0],path:media},store={mediaDurations:{f:{size:1,duration:6000}}};
  const get=(k,d)=>structuredClone(store[k]??d),put=(k,v)=>{store[k]=structuredClone(v);};
  const p=new Profiles(get,put,[item]),guest=p.get(p.add('Second').id),reader=new PlaybackProgress(get,put),starts=[];
  const session=new ProfilePlayback(p,reader,{items:()=>[item],settings:()=>({player}),isRunning:async()=>false,launch:async(_,file,_full,start)=>{assert.equal(file,media);starts.push(start);}});
  await raw('00:45:00');await session.ready();await session.start(guest,item);await raw('00:10:00');await session.closed();
  await session.start(p.get(),item);await raw('00:50:00');await session.closed();
  await session.start(guest,item);assert.deepEqual(starts,[0,2700,600]);assert.equal(p.get().positions.f.position,3000);
 }finally{const checked=await fs.realpath(dir);if(path.dirname(checked)===temp&&path.basename(checked).startsWith('lunaflix-resume-fixture-'))await fs.rm(checked,{recursive:true,force:true});}
});
