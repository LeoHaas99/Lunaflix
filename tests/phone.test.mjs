import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createPhoneServer,validPhoneCode} from '../app/phone.mjs';
import {appVersion} from '../app/updates.mjs';
import {audioIndex,episodePreviews,overlayIndex,subtitleTracks,videoOptions} from '../app/phone-media.mjs';
import {selectAudio,trackNumber,savedTrack} from '../app/public/audio.js';
import {seasonSummary} from '../app/public/phone-episodes.js';
import {movieRuntime,versionName} from '../app/public/phone-movies.js';
import {audioOptions,preferredSubtitle,subtitlePreferences} from '../app/public/phone-settings.js';
import {playbackTime} from '../app/public/phone-player.js';
import {ProfilePictures} from '../app/profile-pictures.mjs';
import {continueFor,nextEpisode} from '../app/public/continue.js';
import {Profiles} from '../app/profiles.mjs';

test('phone movie details round runtime to minutes and distinguish editions',()=>{
 assert.equal(movieRuntime(1),'1m');
 assert.equal(movieRuntime(1340),'22m');
 assert.equal(movieRuntime(7199),'2h');
 assert.equal(movieRuntime(10140),'2h 49m');
 for(const missing of [0,null,undefined,NaN,Infinity])assert.equal(movieRuntime(missing),'');
 const files=[{edition:'Extended'},{},{edition:'DC'},{edition:'DC'},{edition:' '}];
 assert.deepEqual(files.map(f=>versionName(f,files)),['Extended','Version 1','DC · Version 1','DC · Version 2','Version 2']);
});

test('player time handles seconds, long movies and the end of a timeline',()=>{
 assert.equal(playbackTime(0),'0:00');
 assert.equal(playbackTime(63.75),'1:03');
 assert.equal(playbackTime(10822.187),'3:00:22');
 assert.equal(playbackTime(-.02),'0:00');
});

test('next episode skips alternate files and moves to the following season',()=>{
 const episode={season:1,episode:3};
 const next={season:2,episode:1};
 const files=[episode,{...episode},next,{season:2,episode:2}];
 assert.equal(nextEpisode(files,episode),next);
 assert.equal(nextEpisode(files,files.at(-1)),undefined);
});

test('the phone season action follows this viewer’s progress and only plays available episodes',()=>{
 const files=[1,2,3].map(episode=>({id:'e'+episode,groupId:'show',season:2,episode,playable:true}));
 assert.equal(seasonSummary(files,{}).caption,'Play · S2 E1');
 const history={states:{e1:{watched:true}},positions:{e1:{rank:1,completed:true}}};
 assert.equal(seasonSummary(files,history).caption,'Up next · S2 E2');
 history.positions.e2={rank:0,position:400,duration:1800,inProgress:true};
 assert.equal(seasonSummary(files,history).caption,'Resume · S2 E2');
 history.states.show={watched:true};
 history.states.e2={watched:false};
 assert.equal(seasonSummary(files,history).seen,2);
 files[1].playable=false;
 assert.equal(seasonSummary(files,history).caption,'Replay · S2 E1');
 assert.equal(seasonSummary(files,history,true).target,files[1]);
 assert.deepEqual(seasonSummary([files[1]],history),{seen:0});
 assert.equal(seasonSummary([{playable:true,season:0,episode:3}],{}).caption,'Play · S0 E3');
 assert.equal(seasonSummary([{playable:true,episodeTitle:'Behind the scenes'}],{}).caption,'Play · Behind the scenes');
});

test('episode previews skip cancelled work, reuse recent frames and refresh when a file changes',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-preview-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const item={path:path.join(data,'episode.mkv')};
 await writeFile(item.path,'sample');
 const {size,mtimeMs}=await stat(item.path);
 const indexed={...item,size,mtimeMs};
 let calls=0;
 const read=episodePreviews('unused',async()=>({duration:++calls}));
 assert.equal(read.cached(indexed),undefined);
 const {signal}=new AbortController();
 const [a,b]=await Promise.all([read(item,signal),read(item,signal)]);
 assert.equal(a.duration,1);
 assert.equal(a,b);
 await assert.rejects(read(item,AbortSignal.abort()),{name:'AbortError'});
 await writeFile(item.path,'changed');
 assert.equal(read.cached(indexed),a);
 assert.equal(read.cached({...indexed,size:size+1}),undefined);
 assert.equal((await read(item,signal)).duration,2);
});

test('phone movie details and episode stills never probe uncached media while browsing',async t=>{
 let accesses=0;
 const movie={kind:'movie',id:'a'.repeat(24),groupId:'film',get path(){accesses++;return 'unused';}};
 const episode={kind:'series',id:'b'.repeat(24)};
 const preview=async()=>{accesses++;};
 preview.cached=()=>null;
 const password='test phone access code';
 const server=createPhoneServer({host:'127.0.0.1',password,data:os.tmpdir(),ffmpeg:'unused',preview,items:()=>[movie,episode]});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const login=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password})});
 const headers={cookie:login.headers.get('set-cookie').split(';')[0]};
 assert.equal((await fetch(origin+'/api/movie/'+movie.id,{headers})).status,200);
 const url=origin+'/episode-preview/'+episode.id;
 assert.equal((await fetch(url,{headers})).status,204);
 preview.cached=()=>({duration:123,image:Buffer.from('cached')});
 const frame=await fetch(url,{headers});
 assert.equal(frame.headers.get('X-Duration-Seconds'),'123');
 assert.equal(await frame.text(),'cached');
 assert.equal(accesses,0);
});

test('phone streams and downloads use audio-relative indexes and the codec of the chosen language',()=>{
 const audio=(language,disposition={})=>({codec_type:'audio',tags:{language},disposition});
 const video={codec_type:'video',width:640,height:480,codec_name:'h264',pix_fmt:'yuv420p',level:41};
 const streams=[video,{...audio('ita'),codec_name:'eac3',channels:6},{codec_type:'subtitle',tags:{language:'eng'}},
  {...audio('eng'),codec_name:'aac',profile:'LC',channels:2},audio('ger'),audio('kor')];
 assert.equal(audioIndex(streams,'en'),1);
 assert.equal(audioIndex(streams,'ko'),3);
 assert.equal(audioIndex(streams,'fr'),1);
 assert.equal(audioIndex(streams,'de'),2);
 assert.equal(audioIndex(streams,'ko','de'),2);
 assert.equal(audioIndex(streams,'ko','es'),3);
 assert.deepEqual(videoOptions(streams,false,null,'auto',audioIndex(streams,'en')).args,['-c:v','copy','-c:a','copy']);
 assert.ok(videoOptions(streams,false,null,'auto',audioIndex(streams,'it')).args.includes('aac'));
 assert.equal(audioIndex([audio('eng'),audio('deu',{default:1})]),1);
 assert.equal(audioIndex([audio('de'),audio('en',{comment:1}),audio('en-US')],'en'),2);
 assert.equal(audioIndex([audio('eng'),audio('kor',{original:1})]),1);
 assert.equal(audioIndex([audio('fra'),audio('ita',{default:1}),audio('und')],'und'),1);
 assert.equal(audioIndex([video],'de'),0);
});

test('direct playback keeps the current English or German track unless the original is available',()=>{
 const tracks=[{language:'en',enabled:false},{language:'de-DE',enabled:true},{language:'kor',enabled:false}];
 selectAudio(tracks,'es');
 assert.deepEqual(tracks.map(t=>t.enabled),[false,true,false]);
 selectAudio(tracks,'ko');
 assert.deepEqual(tracks.map(t=>t.enabled),[false,false,true]);
 const list=Object.assign(new EventTarget(),tracks,{length:tracks.length});
 const choices=[];
 const stop=selectAudio(list,'ko','de',value=>choices.push(value));
 list.dispatchEvent(new Event('change'));
 assert.deepEqual(choices,[]);
 tracks[1].enabled=false;tracks[2].enabled=true;
 list.dispatchEvent(new Event('change'));
 stop();tracks[2].enabled=false;tracks[0].enabled=true;
 list.dispatchEvent(new Event('change'));
 assert.deepEqual(choices,['ko']);
 selectAudio(undefined,'ko');
});

test('duplicate phone mixes remain selectable in converted video and direct playback',()=>{
 const tracks=[{language:'en',enabled:true},{language:'de'},{language:'en',label:'Commentary'}];
 const options=audioOptions({audioLanguages:['en','de'],audioTracks:tracks});
 assert.deepEqual(options.map(o=>o.name),['English (1)','German','English (2) · Commentary']);
 assert.deepEqual(options[2].track,{number:2,count:2});
 const streams=tracks.map(tags=>({codec_type:'audio',tags,disposition:{comment:!!tags.label}}));
 assert.equal(audioIndex(streams,'de','en',options[2].track),2);
 assert.equal(audioIndex(streams.slice(0,2),'de','en',options[2].track),0);
 const list=Object.assign(new EventTarget(),tracks,{length:tracks.length});
 const changes=[];
 const stop=selectAudio(list,'de','en',(...args)=>changes.push(args),options[2].track);
 assert.equal(tracks[2].enabled,true);
 list.dispatchEvent(new Event('change'));
 tracks[2].enabled=false;tracks[0].enabled=true;
 list.dispatchEvent(new Event('change'));
 list.dispatchEvent(new Event('change'));
 stop();
 assert.deepEqual(changes,[['en',{number:1,count:2}]]);
});

test('phone subtitles restore the second English PGS track and fall back after a layout change',()=>{
 const tracks=['en','en','es','es','en'].map(language=>({language,overlay:true}));
 const choice=trackNumber(tracks,tracks[1]);
 assert.deepEqual(choice,{number:2,count:3});
 assert.equal(preferredSubtitle(tracks,'en','id',choice),tracks[1]);
 assert.equal(preferredSubtitle(tracks.slice(0,2),'en','id',choice),tracks[0]);
 assert.equal(preferredSubtitle(tracks,'off','id',choice),null);
});

test('phone preparation copies compatible video and stereo audio with a fallback for HEVC',()=>{
 const video={codec_type:'video',width:1920,height:1080,codec_name:'h264',pix_fmt:'yuv420p',level:41};
 const audio={codec_type:'audio',codec_name:'aac',profile:'LC',channels:2};
 assert.deepEqual(videoOptions([video,audio],false).args,['-c:v','copy','-c:a','copy']);
 const hevc={...video,codec_name:'hevc',pix_fmt:'yuv420p10le'};
 const fast=videoOptions([{...video,disposition:{attached_pic:1}},hevc,{...audio,channels:6}],true);
 assert.equal(fast.copyHEVC,true);
 assert.ok(fast.args.includes('hvc1'));
 assert.ok(fast.args.includes('aac'));
 assert.ok(videoOptions([hevc],false).args.includes('libx264'));
 assert.ok(videoOptions([],true).args.includes('libx264'));
});

test('embedded text and Blu-ray PGS tracks have distinct labels and file-specific IDs',async()=>{
 const track={codec_type:'subtitle',codec_name:'subrip',tags:{language:'eng'}};
 const streams=[{codec_type:'video'},{...track,index:1},{...track,index:2},
  {...track,index:3,codec_name:'ass',disposition:{forced:1}},
  {...track,index:4,codec_name:'hdmv_pgs_subtitle'}];
 const source={streams,key:'fixture'};
 const file=path.join(os.tmpdir(),'unused-folder','file.mkv');
 const {tracks,hasImages}=await subtitleTracks(file,source,'ffmpeg');
 assert.equal(hasImages,false);
 assert.deepEqual(tracks.map(t=>t.label),['English','English (2)','English · Forced','English · PGS']);
 assert.equal(new Set(tracks.map(t=>t.id)).size,4);
 assert.equal(tracks[3].overlay,true);
 assert.equal(overlayIndex(source,tracks[3].id),4);
 assert.equal(overlayIndex(source),undefined);
 for(const invalid of [4,'4','0:4',tracks[0].id,'-vf']){
  assert.throws(()=>overlayIndex(source,invalid),/Image subtitle track unavailable/);
 }
 assert.throws(()=>overlayIndex({...source,key:'changed'},tracks[3].id),/Image subtitle track unavailable/);
 const dvd={key:'dvd',streams:[{...track,index:5,codec_name:'dvd_subtitle'}]};
 const other=await subtitleTracks(file,dvd,'ffmpeg');
 assert.equal(other.hasImages,false);
 assert.equal(other.tracks[0].label,'English · VobSub');
 assert.equal(other.tracks[0].overlay,true);
 assert.equal(overlayIndex(dvd,other.tracks[0].id),5);
 assert.throws(()=>overlayIndex(source,other.tracks[0].id),/unavailable/);
 assert.deepEqual(await subtitleTracks(file,dvd,null),{tracks:[],hasImages:true});
});

test('PGS overlays require encoding even for compatible H.264 and HEVC streams',()=>{
 for(const codec_name of ['h264','hevc']){
  const stream={codec_type:'video',codec_name,width:1280,height:720,pix_fmt:'yuv420p',level:41};
  const {args,copyHEVC}=videoOptions([stream],true,4);
  assert.equal(copyHEVC,false);
  assert.ok(args.includes('libx264'));
  assert.match(args[args.indexOf('-filter_complex')+1],/\[0:4\].*overlay=.*\[captioned\]/);
 }
});

test('prepared phone copies obey quality caps, even for compatible video and PGS',()=>{
 const video={codec_type:'video',width:3840,height:2160,codec_name:'hevc',pix_fmt:'yuv420p10le'};
 assert.equal(videoOptions([video],true,null,'original').copyHEVC,true);
 for(const [quality,width] of [['480',854],['720',1280],['1080',1920],['auto',1920]]){
  const {args,copyHEVC}=videoOptions([video],true,null,quality);
  assert.equal(copyHEVC,false);
  assert.ok(args[args.indexOf('-vf')+1].includes('min('+width+',iw)'));
 }
 const overlay=videoOptions([video],true,2,'original');
 assert.equal(overlay.copyHEVC,false);
 assert.ok(overlay.args[overlay.args.indexOf('-filter_complex')+1].includes('min(3840,iw)'));
});

test('a preferred language selects full text before PGS, then forced tracks',()=>{
 const forced={language:'en',label:'English · Forced'};
 const overlay={language:'en',label:'English · PGS',overlay:true};
 const text={language:'en',label:'English'};
 const tracks=[forced,overlay,text];
 assert.equal(preferredSubtitle(tracks,''),null);
 assert.equal(preferredSubtitle(tracks,'off'),null);
 assert.equal(preferredSubtitle(tracks,'de'),null);
 assert.equal(preferredSubtitle(tracks,'en'),text);
 assert.equal(preferredSubtitle([forced,overlay],'en'),overlay);
 assert.equal(preferredSubtitle([forced],'en'),forced);
});

test('automatic phone subtitles follow the spoken language and respect saved choices',()=>{
 const full={language:'en',label:'English'},italian={language:'it',label:'Italian'};
 const tracks=[italian,{language:'en',label:'English · Forced'},full];
 for(const spoken of ['kor','it','ja-JP','es'])assert.equal(preferredSubtitle(tracks,'auto',spoken),full);
 for(const spoken of ['en','eng','en-US','de','deu','ger','de-AT','und',null])
  assert.equal(preferredSubtitle(tracks,'auto',spoken),null);
 assert.equal(preferredSubtitle([italian],'auto','ko'),null);
 assert.equal(preferredSubtitle(tracks,'off','ko'),null);
 assert.equal(preferredSubtitle(tracks,'','ko'),null);
 assert.equal(preferredSubtitle(tracks,'it','ko'),italian);
 assert.equal(preferredSubtitle(tracks,'en','de'),full);
 const prefs=subtitlePreferences(),file={groupId:'show'};
 const state={show:{subtitleLanguage:'off'}};
 assert.equal(preferredSubtitle(tracks,prefs.language('main',file,state,'auto'),'ko'),null);
});

test('phone subtitle choices override defaults immediately and downloads keep a local choice per viewer',async t=>{
 const storage=new Map([['lunaflix-phone-profile','guest']]);
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),
 }});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage;});
 const prefs=subtitlePreferences(),first={id:'1',groupId:'show'},next={...first,id:'2'};
 const state={show:{subtitleLanguage:'en'}};
 assert.equal(prefs.language('guest',first,{},'de'),'de');
 assert.equal(prefs.language('guest',first,state,'de'),'en');
 const saving=Promise.resolve();
 prefs.choose('guest',first,'off',saving);
 assert.equal(prefs.language('guest',next,state,'de'),'off');
 assert.equal(prefs.language('main',next,{},'de'),'de');
 await saving;
 const local={...next,offline:true};
 assert.equal(subtitlePreferences().language('',local,{},'de'),'off');
 prefs.choose('guest',local,'it');
 assert.equal(subtitlePreferences().language('guest',local,{},'de'),'it');
 assert.equal(prefs.language('guest',next,state,'de'),'en');
 assert.equal(prefs.language('main',local,{},'de'),'de');
 const track={number:2,count:3};
 prefs.choose('guest',first,'en',saving,track);
 assert.deepEqual(prefs.track('guest',first,state,'en'),track);
 assert.equal(prefs.track('guest',next,state,'en'),undefined);
 await saving;
 assert.deepEqual(subtitlePreferences().track('guest',{...first,offline:true},{},'en'),track);
 assert.equal(prefs.track('main',{...first,offline:true},{},'en'),undefined);
});

test('mobile artwork, profile photos and subtitles require login and stay scoped to the library',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-phone-assets-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const file={id:'a'.repeat(24),groupId:'film',kind:'movie',title:'Movie',path:path.join(data,'Film.mp4')};
 await writeFile(file.path,'fixture');
 await writeFile(path.join(data,'Film.en.srt'),'\uFEFF1\r\n00:00:02,500 --> 00:00:03,000\r\nHello\r\n');
 await writeFile(path.join(data,'Film.de.vtt'),'WEBVTT\n\n00:02.000 --> 00:03.000\nHallo\n');
 await writeFile(path.join(data,'Film 2.en.srt'),'Different film');
 await mkdir(path.join(data,'artwork'));
 await writeFile(path.join(data,'artwork','movie-12-poster.jpg'),'poster');
 await writeFile(path.join(data,'artwork','movie-12-backdrop.jpg'),'movie backdrop');
 await writeFile(path.join(data,'artwork','tv-14-backdrop.jpg'),'backdrop');
 const profiles=new Profiles((_,fallback)=>fallback,()=>{},[file]);
 profiles.add('Guest');
 const pictures=new ProfilePictures((_,fallback)=>fallback,()=>{});
 const photo=Buffer.from('test image');
 pictures.save('main',{type:'photo',revision:'b'.repeat(24),data:photo.toString('base64')});
 const viewers=()=>profiles.list().map((p,i)=>pictures.describe(p,i));
 const url=viewers()[0].avatar.url;
 const password='phone test access code';
 const movieBackdrop='/artwork/movie-12-backdrop.jpg',movie='/api/movie/'+file.id;
 const director={name:'Director',key:'person:1',shelf:'Private label'};
 const server=createPhoneServer({host:'127.0.0.1',password,data,items:()=>[file],profiles,pictures,viewers,
  catalogue:()=>Array(40).fill({...file,duration:9123,edition:'My cut',formatLabel:'4K · HDR10'}),
  artwork:()=>({film:{backdrop:movieBackdrop,overview:'A story.',releaseDate:'1999-01-01',originalLanguage:'ko'}}),
  movieDirectors:()=>({film:[director],second:[director],third:[{...director,key:'person:2'}]}),
  readRecommendations:async item=>[{title:item.title+' 2',tmdbId:300}],
  publicDir:fileURLToPath(new URL('../app/public/',import.meta.url))});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const subs='/subtitles/'+file.id,poster='/artwork/movie-12-poster.jpg';
 const backdrop='/artwork/tv-14-backdrop.jpg',preview='/episode-preview/'+file.id;
 const related='/api/recommendations/'+file.id;
 assert.equal((await fetch(base+related)).status,401);
 for(const route of [subs,subs+'/offline',poster,url,'/api/profiles','/api/updates',backdrop,preview,movieBackdrop,movie])assert.equal((await fetch(base+route)).status,401);
 assert.match(await (await fetch(base+'/')).text(),/id="install-phone"/);
 const manifest=await (await fetch(base+'/manifest.webmanifest')).json();
 assert.equal(manifest.display,'standalone');
 assert.equal(manifest.start_url,'/');
 for(const icon of manifest.icons)assert.equal((await fetch(base+icon.src)).headers.get('content-type'),'image/png');
 for(const script of ['/phone-worker.js','/phone-offline.js','/phone-subtitles.js','/updates.js','/movie-versions.js'])assert.match((await fetch(base+script)).headers.get('content-type'),/javascript/);
 const shell=await (await fetch(base+'/phone-worker.js')).text();
 const background=await (await fetch(base+'/phone-background.js')).text();
 assert.ok(background.startsWith('// Lunaflix '+appVersion+'\n'));
 assert.ok(shell.includes('lunaflix-shell-'+appVersion));
 assert.match(shell,/\/phone-downloads\.css/);
 assert.match(shell,/\/phone-formats\.js/);
 assert.match(shell,/\/phone-offline\.js/);
 assert.match(shell,/\/phone-sync\.js/);
 const login=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base},body:JSON.stringify({password})});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const get=(route,headers={})=>fetch(base+route,{headers:{cookie,...headers}});
 const catalogue=await get('/api/catalogue',{'Accept-Encoding':'gzip'});
 assert.equal(catalogue.headers.get('content-encoding'),'gzip');
 const catalog=await catalogue.json();
 assert.deepEqual(catalog.profiles,viewers());
 assert.equal(catalog.items[0].duration,9123);
 assert.equal(catalog.items[0].originalLanguage,'ko');
 assert.equal(catalog.items[0].formatLabel,'4K · HDR10');
 assert.equal(catalog.items[0].edition,'My cut');
 assert.equal(catalog.items[0].backdrop,movieBackdrop);
 assert.equal(catalog.items[0].overview,undefined);
 assert.deepEqual(await (await get(movie)).json(),{overview:'A story.',year:'1999',duration:9123,
  directors:['Director'],more:{name:'Director',ids:['second']}});
 assert.equal((await get('/api/movie/'+'d'.repeat(24))).status,404);
 assert.deepEqual(await (await get(related)).json(),[{title:'Movie 2',tmdbId:300}]);
 assert.equal((await get('/api/recommendations/'+'d'.repeat(24))).status,404);
 assert.deepEqual((await (await get('/api/profiles')).json()).profiles,viewers());
 assert.equal((await get('/api/catalogue',{'Accept-Encoding':'gzip;q=0'})).headers.get('content-encoding'),null);
 assert.deepEqual(Buffer.from(await (await get(url)).arrayBuffer()),photo);
 assert.equal((await get(url.slice(0,-1)+'a')).status,404);
 const image=await get(poster);
 assert.equal(await (await get(backdrop)).text(),'backdrop');
 assert.equal(await (await get(movieBackdrop)).text(),'movie backdrop');
 assert.equal((await get('/artwork/movie-12-backdrop-extra.jpg')).status,404);
 assert.equal((await get(preview)).status,404);
 assert.equal(await image.text(),'poster');
 assert.equal((await get(poster,{'If-None-Match':image.headers.get('etag')})).status,304);
 const {tracks}=await (await get(subs)).json();
 assert.deepEqual(tracks.map(t=>t.language).sort(),['de','en']);
 for(const track of tracks){
  assert.deepEqual(Object.keys(track).sort(),['id','label','language']);
  const route=subs+'/'+track.id+'.vtt';
  assert.equal((await fetch(base+route)).status,401);
  const response=await get(route);
  assert.match(response.headers.get('content-type'),/^text\/vtt/);
  const text=await response.text();
  assert.match(text,/^WEBVTT/);
  assert.match(text,track.language==='en'?/00:00:02\.500 --> 00:00:03\.000\nHello/:/Hallo/);
 }
 const offline=await get(subs+'/offline');
 assert.equal(offline.headers.get('content-type'),'application/octet-stream');
 assert.equal(offline.headers.get('x-subtitle-count'),'2');
 assert.equal(offline.headers.get('cache-control'),'no-store');
 const bytes=Buffer.from(await offline.arrayBuffer());
 assert.equal(bytes.length,Number(offline.headers.get('content-length')));
 const end=4+bytes.readUInt32BE(0);
 const entries=JSON.parse(bytes.subarray(4,end));
 assert.deepEqual(entries.map(({size,...track})=>track),tracks);
 assert.equal(bytes.length-end,entries.reduce((total,track)=>total+track.size,0));
 assert.match(bytes.subarray(end).toString(),/Hello/);
 assert.match(bytes.subarray(end).toString(),/Hallo/);
 assert.ok(!bytes.includes('Different film'));
 const headers={'If-None-Match':offline.headers.get('etag')};
 assert.equal((await get(subs+'/offline',headers)).status,304);
 await writeFile(path.join(data,'Film.en.srt'),'1\n00:00:01,000 --> 00:00:02,000\nA changed line');
 const changed=await get(subs+'/offline',headers);
 assert.equal(changed.status,200);
 assert.match(await changed.text(),/A changed line/);
 assert.equal((await get('/subtitles/'+'e'.repeat(24)+'/offline')).status,404);
 assert.equal((await get(subs+'/'+'e'.repeat(24)+'.vtt')).status,404);
 assert.equal((await get('/subtitles/'+'e'.repeat(24))).status,404);
 profiles.remove('main');
 assert.equal((await get(url)).status,404);
});

test('a shorter phone code requires an explicit local opt-in',()=>{
 assert.equal(validPhoneCode('x'.repeat(20)),true);
 assert.equal(validPhoneCode('x'.repeat(19)),false);
 assert.equal(validPhoneCode('x'.repeat(7),'true'),false);
 assert.equal(validPhoneCode('x'.repeat(7),true),true);
 assert.equal(validPhoneCode('x'.repeat(6),true),false);
 assert.equal(validPhoneCode(undefined,true),false);
});

test('phone login throttles repeated failures and resets on success or timeout',async t=>{
 const password='fixture';
 const server=createPhoneServer({host:'127.0.0.1',password,data:os.tmpdir()});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const login=async code=>{
  const response=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password:code})});
  await response.json();
  return response.status;
 };
 t.mock.timers.enable({apis:['setTimeout']});
 assert.equal(await login('wrong'),401);
 assert.equal(await login(password),200);
 for(let i=0;i<5;i++)assert.equal(await login('wrong'),401);
 assert.equal(await login(password),429);
 t.mock.timers.tick(60000);
 assert.equal(await login(password),200);
});

test('authenticated original downloads serve the indexed container and source bytes, even with FFmpeg',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-original-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const id='1'.repeat(24),password='original download tests';
 const item={id,kind:'movie',groupId:'film',title:'Movie'};
 const server=createPhoneServer({host:'127.0.0.1',password,data,items:()=>[item],viewers:()=>[],ffmpeg:'unused'});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const url=base+'/video/'+id+'?original=1';
 assert.equal((await fetch(url)).status,401);
 const login=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base},body:JSON.stringify({password})});
 const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
 const bytes=Buffer.from([0,255,128,64,32,16,8,4,2,1]);
 for(const ext of ['mkv','mov','mp4','m4v','avi','wmv','webm']){
  item.path=path.join(data,'title.'+ext);
  await writeFile(item.path,bytes);
  const catalogue=await (await fetch(base+'/api/catalogue',{headers})).json();
  assert.equal(catalogue.items[0].container,ext);
  const head=await fetch(url,{method:'HEAD',headers});
  assert.equal(head.headers.get('content-length'),String(bytes.length));
  const first=await fetch(url+'&part=0-2-0',{headers});
  const tail=await fetch(url,{headers:{...headers,Range:'bytes=5-','If-Range':head.headers.get('etag')}});
  assert.equal(tail.status,206);
  assert.deepEqual(Buffer.concat([Buffer.from(await first.arrayBuffer()),Buffer.from(await tail.arrayBuffer())]),bytes);
 }
 const download='d'.repeat(32),transfer=url+'&download='+download;
 const status=base+'/api/downloads/'+download;
 assert.equal((await fetch(status)).status,401);
 const response=await fetch(transfer,{headers});
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 const [job]=server.downloads.list();
 assert.equal(job.id,download);
 assert.equal(job.title,'Movie');
 assert.equal(job.bytes,bytes.length);
 assert.equal(job.total,bytes.length);
 assert.equal(job.quality,'original');
 assert.equal((await fetch(status,{headers,method:'POST',body:'{"action":"cancel"}'})).status,403);
 assert.equal(server.downloads.cancel(download),true);
 assert.equal((await fetch(transfer,{headers})).status,410);
 assert.equal((await (await fetch(status,{headers})).json()).state,'cancelled');
 assert.deepEqual(server.downloads.list(),[]);
 assert.equal((await fetch(url,{headers})).status,200);
 item.path=path.join(data,'not-a-video.json');
 await writeFile(item.path,'{}');
 assert.equal((await fetch(url,{headers})).status,404);
});

test('phone access protects the library, supports video seeking and shares viewer history',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-phone-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const item={id:'0123456789abcdef01234567',groupId:'film',kind:'movie',title:'Film',path:path.join(data,'film.mp4')};
 const episode={...item,id:'1123456789abcdef01234567',groupId:'show',kind:'series',season:1,episode:1};
 const nextEpisode={...episode,id:'2123456789abcdef01234567',episode:2};
 const files=[item,episode,nextEpisode];
 await writeFile(item.path,'0123456789');
 const profiles=new Profiles((_,fallback)=>fallback,()=>{},files);
 const guest=profiles.add('Guest');
 const password='phone fixture access code';
 let updates=0;
 const server=createPhoneServer({
  host:'127.0.0.1',password,publicDir:fileURLToPath(new URL('../app/public/',import.meta.url)),data,
  items:()=>files,artwork:()=>({}),profiles,cache:()=>({}),ready:async()=>{},onProgress:()=>updates++,
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(route,body,headers={})=>fetch(base+route,{method:'POST',headers:{Origin:base,...headers},body:JSON.stringify(body)});
 assert.equal((await fetch(base)).status,200);
 assert.equal((await fetch(base+'/continue.js')).status,200);
 assert.equal((await fetch(base+'/api/catalogue')).status,401);
 assert.equal((await post('/api/login',{password},{Origin:'http://example.com'})).status,403);
 assert.equal((await post('/api/login',{password:'wrong'})).status,401);
 const login=await post('/api/login',{password});
 assert.equal(login.status,200);
 const headers={Cookie:login.headers.get('set-cookie').split(';')[0],'X-Lunaflix-Profile':guest.id};
 assert.equal((await post('/api/history',{action:'audio',id:episode.id,language:'ita'},headers)).status,200);
 assert.equal(profiles.get(guest.id).states.show.audioLanguage,'it');
 assert.equal(profiles.get().states.show,undefined);
 assert.equal((await post('/api/history',{action:'audio',id:item.id,language:'deu'},headers)).status,200);
 assert.equal((await post('/api/history',{action:'audio',id:'missing',language:'fr'},headers)).status,400);
 assert.equal((await post('/api/history',{action:'audio',id:item.id,language:'invalid'},headers)).status,400);
 assert.equal((await post('/api/history',{action:'subtitle',id:episode.id,language:'eng'},headers)).status,200);
 assert.equal((await post('/api/history',{action:'subtitle',id:item.id,language:'off'},headers)).status,200);
 assert.equal((await post('/api/history',{action:'subtitle',id:item.id,language:'und'},headers)).status,400);
 assert.equal((await post('/api/history',{action:'subtitle',id:'missing',language:'off'},headers)).status,400);
 assert.equal(profiles.get(guest.id).states.show.subtitleLanguage,'en');
 assert.equal(profiles.get(guest.id).states.film.subtitleLanguage,'off');
 assert.equal(profiles.get().states.show,undefined);
 assert.equal(profiles.get(guest.id).states.film.audioLanguage,'de');
 assert.equal(profiles.get(guest.id).states.show.audioLanguage,'it');
 const track={number:2,count:3};
 const selection={action:'subtitle',id:episode.id,language:'en',track};
 assert.equal((await post('/api/history',{...selection,track:{number:4,count:3}},headers)).status,400);
 const result=await (await post('/api/history',selection,headers)).json();
 assert.deepEqual(savedTrack(result.states,episode,'subtitle'),{...track,language:'en'});
 assert.equal(savedTrack(result.states,nextEpisode,'subtitle'),undefined);
 const {items}=await (await fetch(base+'/api/catalogue',{headers})).json();
 assert.equal(items[0].path,undefined);
 assert.equal((await fetch(base+'/api/movie/'+episode.id,{headers})).status,404);
 assert.deepEqual(await (await fetch(base+'/api/movie/'+item.id,{headers})).json(),{directors:[]});
 assert.equal((await fetch(base+'/api/session',{headers})).status,404);
 const range=await fetch(base+'/video/'+item.id,{headers:{...headers,Range:'bytes=2-5'}});
 assert.equal(range.status,206);
 assert.equal(range.headers.get('content-range'),'bytes 2-5/10');
 assert.equal(await range.text(),'2345');
 assert.equal((await fetch(base+'/video/'+item.id,{headers:{...headers,Range:'bytes=10-'}})).status,416);
 const video=base+'/video/'+item.id,etag=range.headers.get('etag');
 assert.match(etag,/^"[a-f0-9]{64}"$/);
 const resume=await fetch(video,{headers:{...headers,Range:'bytes=6-','If-Range':etag}});
 assert.equal(resume.status,206);
 assert.equal(await resume.text(),'6789');
 assert.equal((await fetch(video+'?part=1-2-0')).status,401);
 for(const invalid of ['2-2-0','0-0-0','0-257-0','0-2--1'])
  assert.equal((await fetch(video+'?part='+invalid,{headers})).status,400);
 const parts=await Promise.all([0,1,2].map(i=>fetch(video+'?part='+i+'-3-2',{headers:{...headers,'If-Match':etag}})));
 assert.deepEqual(parts.map(r=>r.headers.get('x-video-offset')),['2','4','7']);
 assert.ok(parts.every(r=>r.headers.get('etag')===etag&&r.headers.get('x-video-size')==='10'));
 assert.equal((await Promise.all(parts.map(r=>r.text()))).join(''),'23456789');
 const within=await fetch(video+'?part=1-2-0',{headers:{...headers,Range:'bytes=2-'}});
 assert.equal(within.headers.get('content-range'),'bytes 2-4/5');
 assert.equal(await within.text(),'789');
 await writeFile(item.path,'replacement');
 const fresh=await fetch(video,{headers:{...headers,Range:'bytes=6-','If-Range':etag}});
 assert.equal(fresh.status,200);
 assert.notEqual(fresh.headers.get('etag'),etag);
 assert.equal(await fresh.text(),'replacement');
 assert.equal((await fetch(video+'?part=0-2-0',{headers:{...headers,'If-Match':etag}})).status,412);
 assert.deepEqual(await (await post('/api/history',{id:item.id,position:300,duration:2000,heartbeat:true},headers)).json(),{ok:true});
 assert.equal(profiles.startTime(profiles.get(guest.id),item.id,{}),300);
 assert.equal(profiles.startTime(profiles.get(),item.id,{}),0);
 const completion={id:item.id,position:2000,duration:2000,ended:true};
 await post('/api/history',completion,headers);
 const {confirmations}=await (await post('/api/history',completion,headers)).json();
 assert.equal(confirmations.length,1);
 const {states}=await (await post('/api/history',{key:confirmations[0].key,watched:true},headers)).json();
 assert.equal(states.film.watched,true);
 assert.equal(states.film.audioLanguage,'de');
 assert.equal(states.film.subtitleLanguage,'off');
 assert.equal(profiles.get().states.film,undefined);
 const watchedEpisode=await post('/api/history',{id:episode.id,position:90,duration:90,ended:true},headers);
 const {positions}=await watchedEpisode.json();
 const next=continueFor({kind:'series',files:[episode,nextEpisode]},positions);
 assert.equal(next?.file.id,nextEpisode.id);
 assert.equal(next.nextUp,true);
 const route='/api/history/offline',at=Date.now()-10000;
 const play={id:nextEpisode.id,position:451.4,duration:1800,at,ended:false,stopped:true};
 const body={changes:[play]},before=updates;
 assert.equal((await post(route,body)).status,401);
 assert.equal((await post(route,body,{...headers,Origin:'http://example.com'})).status,403);
 assert.equal((await post(route,body,{Cookie:headers.Cookie})).status,400);
 assert.equal((await post(route,body,{...headers,'X-Lunaflix-Profile':'removed'})).status,410);
 for(const changes of [[],[play,{...play,duration:300}],[{...play,at:'now'}],[{...play,id:'bad'}],
   [{...play,timing:{run:1,days:{'2027-02-31':12}}}],[{...play,timing:{run:1,days:{'2027-01-01':-10}}}],
   [{...play,ended:true}],[{...play,watched:true}],Array(17).fill(play),[play,{...play,at:at-1}]]){
  assert.equal((await post(route,{changes},headers)).status,400);
 }
 assert.equal(updates,before);
 assert.equal(profiles.get(guest.id).positions[nextEpisode.id],undefined);
 assert.deepEqual(await (await post(route,body,headers)).json(),{results:['saved']});
 assert.deepEqual(await (await post(route,body,headers)).json(),{results:['duplicate']});
 assert.equal(updates,before+1);
 assert.equal(profiles.startTime(profiles.get(guest.id),nextEpisode.id,{}),451);
 assert.equal(profiles.startTime(profiles.get(),nextEpisode.id,{}),0);
 const pull='/api/history/downloads',selected={ids:[nextEpisode.id,item.id]};
 assert.equal((await post(pull,selected)).status,401);
 assert.equal((await post(pull,selected,{...headers,Origin:'http://example.com'})).status,403);
 assert.equal((await post(pull,selected,{Cookie:headers.Cookie})).status,400);
 assert.equal((await post(pull,selected,{...headers,'X-Lunaflix-Profile':'removed'})).status,400);
 for(const ids of [null,[],['bad'],Array(129).fill(item.id)])assert.equal((await post(pull,{ids},headers)).status,400);
 const response=await post(pull,selected,headers);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const saved=await response.json();
 assert.equal(saved.viewer,guest.id);
 assert.deepEqual(Object.keys(saved.history).sort(),selected.ids.sort());
 assert.equal(saved.history[nextEpisode.id].updated,at);
 assert.equal(saved.history[nextEpisode.id].position,451);
 assert.equal(saved.history[item.id].completed,true);
 assert.equal(saved.history[item.id].watched,true);
 assert.equal(saved.history[item.id].audioLanguage,undefined);
 assert.equal(saved.history[item.id].path,undefined);
 const other=await post(pull,selected,{...headers,'X-Lunaflix-Profile':'main'});
 assert.deepEqual((await other.json()).history,{});
 assert.equal(updates,before+1);
});
