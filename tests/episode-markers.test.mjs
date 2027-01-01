import test from 'node:test';
import assert from 'node:assert/strict';
import {once,EventEmitter} from 'node:events';
import {connect} from 'node:net';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chapterMarks,combineMarks,fingerprint,repeated,visualMarks,markerService} from '../app/episode-markers.mjs';
import {playbackTracks,episodeHandoffs} from '../app/player.mjs';
import {nextEpisode,nextAvailable,missingEpisodes,continueFor,remainingCountdown} from '../app/public/continue.js';
import {numberRange} from '../app/library.mjs';

test('the fallback countdown only advances while the prompt is visible',()=>{
 assert.equal(remainingCountdown(15000,20000,false),15000);
 assert.equal(remainingCountdown(15000,20000,true),14500);
 assert.equal(remainingCountdown(15000,250,true),14750);
 assert.equal(remainingCountdown(100,250,true),0);
});

const episode=n=>({id:String(n),episode:n,season:1,kind:'series',groupId:'g'});

test('numeric titles do not make Next skip episodes, even with an old cached range',()=>{
 for(const [season,n,title,oldEnd] of [[7,12,'31st Century Fox',31],[3,3,'4-5-1',4]]){
  const file={...episode(n),season,episodeEnd:oldEnd,relative:'Show S0'+season+'E'+String(n).padStart(2,'0')+' - '+title+'.mkv'};
  const next={...episode(n+1),season};
  numberRange(file);
  assert.equal(file.episodeEnd,undefined);
  assert.equal(nextEpisode([file,next],file),next);
 }
 for(const suffix of ['E02','-02',' - 02','-E02',' - E02','+E02',' & E02']){
  const file={...episode(1),relative:'Show.S01E01'+suffix+'.1080p.mkv'};
  numberRange(file);
  assert.equal(file.episodeEnd,2,suffix);
 }
});

test('automatic next requires one exact successor and respects combined episodes',()=>{
 const [first,third,fourth]=[1,3,4].map(episode),files=[first,fourth,third];
 assert.equal(nextEpisode(files,first),undefined);
 assert.equal(nextAvailable(files,first),third);
 assert.equal(continueFor({kind:'series',files},{1:{rank:1,completed:true}}),undefined);
 assert.deepEqual(missingEpisodes(files,{5:{airDate:'2024-05-12'},6:{airDate:'2024-05-15'}},'2024-05-12'),[2,5]);
 numberRange(Object.assign(first,{relative:'Show.S01E01-E02.1080p.mkv'}));
 assert.equal(nextEpisode(files,first),third);
 assert.deepEqual(missingEpisodes(files),[]);
 assert.equal(nextEpisode([...files,episode(3)],first),undefined);
 assert.equal(nextEpisode(files,{...first,episode:null,episodeEnd:null}),undefined);
 const premiere={...episode(1),season:2};
 assert.equal(nextEpisode([...files,premiere],{...fourth,moreEpisodes:true}),undefined);
 assert.equal(nextEpisode([...files,premiere],fourth),premiere);
});

const chapter=(title,start_time,end_time)=>({tags:{title},start_time,end_time});
test('chapter intro is a manual window and early countdown needs independent evidence',()=>{
 const marks=chapterMarks([chapter('Intro',15,80),chapter('End credits',1150,1200)],1200);
 assert.deepEqual(marks,{intro:[15,80],credit:1150,final:true});
 assert.equal(combineMarks(1200,marks).safe,false);
 assert.equal(combineMarks(1200,marks,null,{start:1152}).safe,true);
 assert.equal(combineMarks(1200,marks,null,{start:1152,sceneAfter:true}).credit,undefined);
 const cut=chapterMarks([chapter('End credits',1120,1180),chapter('Scene',1180,1200)],1200);
 assert.equal(combineMarks(1200,cut,null,{start:1120}).credit,undefined);
 const remote={credits:[{start_ms:1100000,end_ms:1150000},{start_ms:1180000,end_ms:null}],intro:[{start_ms:null,end_ms:33000}]};
 assert.deepEqual(combineMarks(1200,{},remote,{start:1180}),{credit:1180,intro:[0,33],safe:true});
 assert.equal(combineMarks(1200,{},remote,{start:1100}).safe,false);
 remote.credits.pop();
 assert.equal(combineMarks(1200,{},remote,{start:1100}).credit,undefined);
});
test('visual tail detects text-like lines and a return to scenes, silence cannot match',()=>{
 const frame=Buffer.alloc(240*136);
 for(let i=0;i<5;i++)for(let x=40;x<140;x+=6)frame[i*240+x]=200;
 const bytes=Buffer.concat([...Array(9).fill(frame),...Array(2).fill(Buffer.alloc(frame.length,190))]);
 assert.deepEqual(visualMarks(bytes,600),{start:589,sceneAfter:true});
 const empty=fingerprint(Buffer.alloc(2000*110));
 assert.equal(repeated(empty,empty),null);
 const pattern=Array.from({length:100},(_,i)=>(i*13+i*i)%7);
 assert.ok(repeated([...empty,...pattern],[...pattern,...empty])[0]>=25);
});

test('ffprobe chapters work offline and the online lookup is keyed to the actual file duration',async t=>{
 try{for(const exe of ['ffmpeg','ffprobe'])execFileSync(exe,['-version'],{windowsHide:true});}catch{return t.skip('FFmpeg unavailable');}
 const dir=await mkdtemp(path.join(tmpdir(),'lf-segments-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const tags=path.join(dir,'chapters.txt'),file={...episode(1),path:path.join(dir,'show.mkv')};
 await writeFile(tags,';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1\nSTART=10\nEND=32\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1\nSTART=210\nEND=240\ntitle=Credits\n');
 execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=black:size=64x48:rate=1:duration=240','-i',tags,'-map_chapters','1','-c:v','mpeg4',file.path],{windowsHide:true});
 const db=new Map([['onlineSegments',false]]),plans=[],calls=[];
 const provider={cached:async(_,key,ttl,get)=>get(),send:async(_,url)=>{
  calls.push(new URL(url));return Response.json({type:'tv',season:'1',episode:'1',credits:[{start_ms:210000,end_ms:null}]});
 }};
 const plan=markerService({provider,get:k=>db.get(k),put:(k,v)=>db.set(k,v),items:()=>[file],art:{metadata:{g:{tmdbId:11}}}});
 await plan(file,p=>plans.push(p));
 assert.equal(calls.length,0);
 assert.deepEqual(plans.at(-1).intro,[10,32]);
 assert.equal(plans.at(-1).safe,false);
 db.set('onlineSegments',true);
 await plan(file,p=>plans.push(p));
 assert.equal(calls[0].searchParams.get('duration_ms'),'240000');
 assert.equal(plans.at(-1).safe,true);
});

test('an episode cover follows only its own viewer, room and launch until the next player has opened',async()=>{
 const covers=episodeHandoffs(),response=new EventEmitter();
 let done=false;
 const handoff=covers.wait('first','viewer','room').then(()=>{done=true;});
 assert.equal(covers.release('first','other','room'),false);
 assert.equal(covers.release('first','viewer',undefined),false);
 assert.equal(covers.release('other','viewer','room'),false);
 assert.equal(covers.release('first','viewer','room',response),true);
 assert.equal(covers.release('first','viewer','room'),false);
 await Promise.resolve();assert.equal(done,false);
 const second=covers.wait('second','viewer',undefined);
 assert.equal(covers.release('second','viewer',undefined),true,'prompt painted');
 await second;assert.equal(done,false,'the other room is still opening');
 response.emit('close');await handoff;
 assert.equal(done,true);
});

test('a closed library cannot leave a permanent black screen',async()=>{
 const covers=episodeHandoffs();
 const closed=covers.wait('closed','viewer',undefined);
 assert.equal(covers.release('closed','viewer',undefined,{destroyed:true}),true);
 await closed;
 await covers.wait('orphan','viewer',undefined,10);
 assert.equal(covers.release('orphan','viewer',undefined),false);
});

test('the outgoing player keeps its cover until the next request resolves or fails',{skip:process.platform!=='win32',timeout:5000},async t=>{
 for(const mode of ['now','manual','7']){
  const viewer={states:{},experience:{autoplay:true}},events=[],gate=Promise.withResolvers(),received=Promise.withResolvers();
  const params=playbackTracks({},viewer,{...episode(1),
   markers:async(_i,send)=>send({next:episode(2)}),
   advance:(file,countdown,covered)=>{events.push([file.id,countdown,covered]);received.resolve();return gate.promise;}});
  const socket=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+params.split('-').at(-1));
  t.after(()=>socket.destroy());
  await once(socket,'data');
  const messages=[];socket.on('data',chunk=>messages.push(String(chunk)));
  socket.write('covered:'+mode+'\nnext:now\n');
  await received.promise;
  assert.deepEqual(events,[['2',mode==='now'?0:mode==='manual'?null:7,true]]);
  assert.deepEqual(messages,[]);
  const released=once(socket,'data');
  if(mode==='manual')gate.reject(Error('Missing episode'));else gate.resolve();
  await released;assert.deepEqual(messages,['release\n']);
  socket.end();
 }
});

test('desktop player pipe handles track changes, progress and a single next request', {skip:process.platform!=='win32',timeout:5000},async t=>{
 const viewer={states:{},experience:{autoplay:true}},events=[];
 const next=episode(2);
 const params=playbackTracks({setTrackLanguage:(_p,_i,...v)=>events.push(v)},viewer,{...episode(1),
  markers:async(_i,send)=>send({intro:[18,88],next,credit:800,safe:true}),
  sample:(...v)=>events.push(v),advance:async(f,n)=>events.push([f.id,n])});
 const socket=connect('\\\\.\\pipe\\Lunaflix.Tracks.'+params.split('-').at(-1));
 t.after(()=>socket.destroy());
 const [plan]=await once(socket,'data');
 assert.equal(String(plan),'18|88|800|1|1|2|1\n');
 socket.end('audio:en.2.3\nsubtitle:off\ntick:45:900\ntick:999:900\nnext:9\nnext:now\n');
 await once(socket,'close');
 assert.deepEqual(events,[['audio','en',{number:2,count:3}],['subtitle','off',undefined],[45,900],['2',9]]);
});
