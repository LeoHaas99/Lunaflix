import http from 'node:http';
import https from 'node:https';
import {startPhoneHttps} from './phone-https.mjs';
import {phonePush} from './phone-push.mjs';
import {phoneName} from './phone-name.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {open, readFile, rm, stat} from 'node:fs/promises';
import {writeFileSync} from 'node:fs';
import {isIPv4} from 'node:net';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
import {episodePreviews,mediaProbe,audioIndex,videoOptions,downloadSizes,preparationProgress,rememberPrepared,preparedCopy,
 overlayIndex,subtitleTracks,sendSubtitle,phoneQuality,renditions,fits} from './phone-media.mjs';
import {phoneStreams} from './phone-stream.mjs';
import {phoneTransfers,downloadParts,sendDownloadPart} from './phone-transfers.mjs';
import {phoneUsb} from './phone-usb.mjs';
import {hdrSource,hdrSize,hdrAudio,dolbyAudio,hdrOptions,verifyHdr} from './phone-hdr.mjs';
import {installedRtx,rtxSize,rtxRate,startRtx} from './phone-rtx.mjs';
import {sendOfflineSubtitles,usbSubtitles} from './phone-subtitles.mjs';
import {appVersion,checkUpdates} from './updates.mjs';
import {groupLibrary,directorCounts} from './public/director-links.js';
import {favoriteCatalog} from './public/favorites.js';
import {collectionLinkTypes} from './public/collection-links.js';
import {languageCode,savedTrack} from './public/audio.js';
import {mediaTypes,hdrQuality,rtxQuality} from './public/phone-formats.js';

const privateIP = address => isIPv4(address) &&
 /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
const digest = value => createHash('sha256').update(value).digest();
const defaultCodeLength=20, shortCodeLength=7;
const compress=promisify(gzip);
const videoTypes = {'.mp4':'video/mp4', '.m4v':'video/mp4', '.webm':'video/webm', '.mov':'video/quicktime', '.mkv':'video/x-matroska'};
const artworkPath = /^\/artwork\/(?:movie|tv)-\d+-(?:poster|backdrop)\.(jpg|png)$/;
const assets = {
 '/':['phone.html','text/html; charset=utf-8'],
 '/android-install.css':['android-install.css','text/css; charset=utf-8'],
 '/phone.js':['phone.js','text/javascript; charset=utf-8'],
 '/phone-browse.js':['phone-browse.js','text/javascript; charset=utf-8'],
 '/home-categories.js':['home-categories.js','text/javascript; charset=utf-8'],
 '/search.js':['search.js','text/javascript; charset=utf-8'],
 '/home-categories.css':['home-categories.css','text/css; charset=utf-8'],
 '/director-filmography.js':['director-filmography.js','text/javascript; charset=utf-8'],
 '/phone-library.js':['phone-library.js','text/javascript; charset=utf-8'],
 '/release-dates.js':['release-dates.js','text/javascript; charset=utf-8'],
 '/director-names.js':['director-names.js','text/javascript; charset=utf-8'],
 '/theme.js':['theme.js','text/javascript; charset=utf-8'],
 '/profile-transition.js':['profile-transition.js','text/javascript; charset=utf-8'],
 '/phone-stream.js':['phone-stream.js','text/javascript; charset=utf-8'],
 '/audio.js':['audio.js','text/javascript; charset=utf-8'],
 '/phone-settings.js':['phone-settings.js','text/javascript; charset=utf-8'],
 '/phone-episodes.js':['phone-episodes.js','text/javascript; charset=utf-8'],
 '/phone-movies.js':['phone-movies.js','text/javascript; charset=utf-8'],
 '/movie-versions.js':['movie-versions.js','text/javascript; charset=utf-8'],
 '/phone-row.js':['phone-row.js','text/javascript; charset=utf-8'],
 '/phone-player.js':['phone-player.js','text/javascript; charset=utf-8'],
 '/phone-player.css':['phone-player.css','text/css; charset=utf-8'],
 '/phone-player.svg':['phone-player.svg','image/svg+xml'],
 '/icons.svg':['icons.svg','image/svg+xml'],
 '/phone.css':['phone.css','text/css; charset=utf-8'],
 '/phone-layout.css':['phone-layout.css','text/css; charset=utf-8'],
 '/continue.js':['continue.js','text/javascript; charset=utf-8'],
 '/playback-time.js':['playback-time.js','text/javascript; charset=utf-8'],
 '/avatar-presets.js':['avatar-presets.js','text/javascript; charset=utf-8'],
 '/avatars.svg':['avatars.svg','image/svg+xml'],
 '/lunaflix-logo.png':['icon-192.png','image/png'],
 '/jaydy-avatar.png':['jaydy-avatar.png','image/png'],
 '/icon-192.png':['icon-192.png','image/png'],
 '/icon-512.png':['icon-512.png','image/png'],
 '/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],
 '/phone-worker.js':['phone-worker.js','text/javascript; charset=utf-8'],
 '/phone-background.js':['phone-background.js','text/javascript; charset=utf-8'],
 '/phone-transfer.js':['phone-transfer.js','text/javascript; charset=utf-8'],
 '/phone-parts.js':['phone-parts.js','text/javascript; charset=utf-8'],
 '/phone-downloads.js':['phone-downloads.js','text/javascript; charset=utf-8'],
 '/phone-offline.js':['phone-offline.js','text/javascript; charset=utf-8'],
 '/phone-downloads.css':['phone-downloads.css','text/css; charset=utf-8'],
 '/phone-subtitles.js':['phone-subtitles.js','text/javascript; charset=utf-8'],
 '/phone-storage.js':['phone-storage.js','text/javascript; charset=utf-8'],
 '/phone-formats.js':['phone-formats.js','text/javascript; charset=utf-8'],
 '/phone-sync.js':['phone-sync.js','text/javascript; charset=utf-8'],
 '/phone-refresh.js':['phone-refresh.js','text/javascript; charset=utf-8'],
 '/phone-writer.js':['phone-writer.js','text/javascript; charset=utf-8'],
 '/updates.js':['updates.js','text/javascript; charset=utf-8'],
};

async function json(res,status,value){
 let body=JSON.stringify(value);
 const encodings=res.req.headers['accept-encoding']||'';
 if(body.length>2048&&encodings.split(',').some(type=>type.trim().toLowerCase()==='gzip')){
  body=await compress(body,{level:1});
  res.setHeader('Content-Encoding','gzip');
 }
 res.writeHead(status,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'Vary':'Accept-Encoding'});
 res.end(body);
}

async function poster(req,res,file){
 const info=await stat(file).catch(()=>null);
 if(!info)return json(res,404,{error:'Poster unavailable.'});
 const etag=`W/"${info.size}-${info.mtimeMs}"`;
 res.setHeader('Cache-Control','private, no-cache');
 res.setHeader('ETag',etag);
 if(req.headers['if-none-match']===etag)return res.writeHead(304).end();
 const contents=await readFile(file);
 res.writeHead(200,{'Content-Type':file.endsWith('.png')?'image/png':'image/jpeg'}).end(contents);
}

async function readJSON(req,limit=4096){
 let body='';
 for await(const chunk of req){
  body+=chunk;
  if(body.length>limit)throw Error('Request too large.');
 }
 return JSON.parse(body);
}

function validOfflineChange(change){
 if(!change||typeof change.id!=='string'||!/^[a-f0-9]{24}$/.test(change.id)||
    !Number.isSafeInteger(change.at)||change.at<=0)return false;
 const {position,duration,ended,stopped,watched,timing}=change;
 if(timing!==undefined){
  if(!Number.isSafeInteger(timing?.run)||timing.run<=0||watched!==undefined||
     !timing.days||typeof timing.days!=='object'||Array.isArray(timing.days))return false;
  for(const [date,seconds] of Object.entries(timing.days)){
   if(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date||!Number.isSafeInteger(seconds)||seconds<0||seconds>90000)return false;
  }
 }
 if(watched!==undefined)return typeof watched==='boolean'&&position===undefined&&duration===undefined&&ended===undefined&&stopped===undefined;
 return Number.isFinite(position)&&Number.isFinite(duration)&&duration>0&&position>=0&&position<=duration&&
  typeof ended==='boolean'&&typeof stopped==='boolean'&&(!ended||position===duration);
}

function mediaHeaders(req,res,type,size,etag){
 let start=0,end=size-1;
 const requested=req.headers.range;
 const partial=requested&&(!req.headers['if-range']||req.headers['if-range']===etag);
 if(partial){
  const range=/^bytes=(\d*)-(\d*)$/.exec(requested);
  if(range?.[1]) {
   start=Number(range[1]);
   if(range[2])end=Math.min(end,Number(range[2]));
  }else if(range?.[2]){
   start=Math.max(0,size-Number(range[2]));
  }
  if(!range||(!range[1]&&!range[2])||start>end){
   res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();
   return;
  }
  res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`);
 }
 res.writeHead(partial?206:200,{'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':end-start+1});
 return {start,end};
}

async function streamVideo(req,res,file,type,part,job){
 const handle=await open(file,'r').catch(()=>null);
 if(!handle)return json(res,404,{error:'This video is unavailable. Check the media drive.'});
 try{
  const {size,mtimeMs,ctimeMs,ino}=await handle.stat();
  if(job)job.total=size;
  const etag='"'+digest(JSON.stringify([file,ino,size,mtimeMs,ctimeMs])).toString('hex')+'"';
  res.setHeader('ETag',etag);
  if(req.headers['if-match']&&req.headers['if-match']!==etag)return res.writeHead(412).end();
  let offset=0,length=size;
  if(part){
   // Each browser-managed request is independently resumable, even when
   // the final MP4 size wasn't known when the phone scheduled the work.
   const [index,count,from]=part;
   if(from>=size||count>size-from)return res.writeHead(416).end();
   offset=from+Math.floor((size-from)*index/count);
   length=from+Math.floor((size-from)*(index+1)/count)-offset;
   res.setHeader('X-Video-Offset',offset);
   res.setHeader('X-Video-Size',size);
  }
  const range=mediaHeaders(req,res,type,length,etag);
  if(!range)return;
  const {start,end}=range;
  if(req.method==='HEAD'||size===0)return res.end();
  const reader=handle.createReadStream({start:start+offset,end:end+offset,autoClose:false});
  if(job)reader.on('data',chunk=>{job.bytes+=chunk.length;});
  await pipeline(reader,res);
 }finally{await handle.close();}
}

// Reuse the desktop's director matching and favorite identities without sending
// file paths, scan records, linked people and companies or PC settings to a phone.
export function phoneBrowse(files,art,credits,links,collections){
 const groups=groupLibrary(files,links,credits);
 const counts=directorCounts(groups,art);
 const targets=favoriteCatalog(counts.keys(),credits);
 const directors=new Map(),dates={},votes={},names={},ids=new Set();
 for(const group of groups){
  ids.add(group.id);
  if(art[group.id]?.releaseDate)dates[group.id]=art[group.id].releaseDate;
  if(art[group.id]?.voteCount!=null)votes[group.id]=art[group.id].voteCount;
  if(group.kind!=='movie')continue;
  names[group.id]=group.directors;
  for(const name of group.collections){
   if(!directors.has(name))directors.set(name,{...targets.director(name),count:counts.get(name),members:[]});
   directors.get(name).members.push(group.id);
  }
 }
 const shelves=collections.map(c=>({
  type:'collection',id:c.id,name:c.name,members:[...new Set(c.members.filter(member=>ids.has(member)))],
  linkTypes:collectionLinkTypes(c)
 }));
 return {dates,votes,names,shelves:[...directors.values(),...shelves]};
}

export function createPhoneServer({updates=checkUpdates,host,password,accessMode='Code',publicDir,data,items,catalogue=items,artwork=()=>({}),readHomeCategories,readCardLogos,readShelfVotes,movieDirectors=()=>({}),
 directorLinks=()=>({}),readDirectorFamilies,collections=()=>[],favoritesFor=()=>[],saveFavorite,readEpisodes=()=>({}),readRecommendations,onPreferences=()=>{},
 profiles,pictures,viewers=()=>profiles.list(),cache,ready,onProgress,ffmpeg,rtx=installedRtx(),tls,preview=episodePreviews(ffmpeg)}){
 const direct=accessMode==='HomeNetwork';
 if(direct&&!tls)throw Error('Direct home access requires HTTPS.');
 const secret=direct?null:digest(password);
 const session=direct?null:randomBytes(32).toString('hex');
 const failedLogins=!direct&&password.length<defaultCodeLength?new Map():null;
 const preparedFile=path.join(data,'phone-prepared.mp4');
 const probe=mediaProbe(ffmpeg);
 const streams=phoneStreams(ffmpeg,rtx);
 const transfers=phoneTransfers();
 const rtxTarget=(source,quality)=>rtx&&ffmpeg?rtxSize(source.streams,quality):undefined;
 const rtxTargets=source=>({rtx:rtxTarget(source,'rtx'),rtx1080:rtxTarget(source,'rtx-1080')});
 let preparation, preparedReaders=0, subtitleReaders=0;

 async function playbackSource(item,viewer,requested){
  const source=await probe(item.path);
  const language=artwork()[item.groupId]?.originalLanguage;
  const profile=viewer&&profiles?.list().some(p=>p.id===viewer)?profiles.get(viewer):null;
  const preferred=languageCode(requested)||profile?.states[item.groupId]?.audioLanguage;
  const track=savedTrack(profile?.states,item,'audio');
  const index=audioIndex(source.streams,language,preferred,track?.language===preferred?track:undefined);
  const audio=source.streams.filter(s=>s.codec_type==='audio');
  const languages=audio.map(s=>languageCode(s.tags?.language));
  // Only advertise a language if the usual track selection can play it.
  const audioLanguages=[...new Set(languages)].filter(code=>code&&languages[audioIndex(source.streams,language,code)]===code);
  const audioTracks=audio.map((s,i)=>({language:languages[i],label:s.tags?.title?.trim().slice(0,100)}));
  return {...source,audioIndex:index,audioLanguage:languages[index],audioCount:audio.length,audioLanguages,audioTracks};
 }
 // Existing prepared copies used the first audio track. Reuse them only if it still wins.
 const preparationKey=(source,copyHEVC,subtitle,quality)=>source.key+'|'+copyHEVC+'|'+(subtitle??'')+'|'+quality+
  (source.audioIndex?'|audio='+source.audioIndex:'');
 async function prepare(item,retry,hevc,subtitle,quality,viewer,audio,supportedAudio,job,early){
  const source=await playbackSource(item,viewer,audio);
  if(job&&!transfers.active(job))return {state:'cancelled'};
  const overlay=overlayIndex(source,subtitle);
  const hdr=hdrQuality(quality),enhance=rtxQuality(quality);
  const mode=enhance?'rtx':hdr&&hdrSource(source.streams);
  const size=enhance?rtxTarget(source,quality):mode&&hdrSize(source.streams,quality);
  if(hdr&&!size)return {state:'failed'};
  const sound=hdr?hdrAudio(source,supportedAudio):null;
  const normal=hdr?null:videoOptions(source.streams,hevc,overlay,quality,source.audioIndex);
  const copyHEVC=hdr?!enhance&&mode!=='dv5'&&!size.scaled&&overlay==null:normal.copyHEVC;
  const baseKey=preparationKey(source,copyHEVC,subtitle,quality)+(sound?.fallback?'|aac-first':'');
  const key=baseKey+(early?'|parts':'');
  if(preparation?.key===key&&!preparation.cancelled&&!(retry&&preparation.state==='failed')){
   if(job)job.preparation=preparation;
   else preparation.playback=true;
   return preparation;
  }
  if(preparation?.state==='pending'||preparedReaders||transfers.using(preparation)&&preparation.state==='ready')
   return {state:'busy',percent:preparation?.percent,minutes:preparation?.minutes};
  const current=preparation={key,id:item.id,state:'pending',copyHEVC,subtitle:subtitle??null,quality,audioLanguage:source.audioLanguage};
  if(job)job.preparation=current;
  else current.playback=true;
  if(early)current.parts=downloadParts(source.duration);
  let encoder;
  current.cancel=()=>{current.cancelled=true;encoder?.kill();};
  const cached=preparedCopy(preparedFile);
  current.finished=(async()=>{
   try{
    const copy=await cached;
    if(copy&&(copy.matches(key)||early&&copy.matches(baseKey))){
     if(early)current.parts.complete(copy.size);
     current.state='ready';
     return;
    }
    if(current.cancelled)return;
    await rm(preparedFile,{force:true});
    if(current.cancelled)throw Error('Cancelled.');
    const flags=early?'+write_colr':'+faststart+write_colr';
    if(enhance){
     encoder=startRtx(ffmpeg,rtx,item.path,{size,rate:rtxRate(source.streams),overlay,quality},
      [...sound.args,'-movflags',flags,preparedFile]);
    }else{
     const {input=[],args}=hdr?await hdrOptions(ffmpeg,item.path,mode,sound,size,overlay,flags):{
      args:['-map',overlay==null?'0:V:0':'[captioned]','-map','0:a:'+source.audioIndex+'?',...normal.args,'-movflags',early?flags:'+faststart']
     };
     if(current.cancelled)throw Error('Cancelled.');
     encoder=spawn(ffmpeg,[
      '-nostdin','-nostats','-progress','pipe:1','-y','-protocol_whitelist','file',...input,'-i',item.path,...args,preparedFile,
     ],{windowsHide:true,stdio:['ignore','pipe','ignore']});
    }
    // A long 4K source can take over an hour. Time out a stalled encoder
    // without cutting off a healthy conversion.
    const started=Date.now();
    const stalled=setTimeout(()=>encoder.kill(),10*60*1000);
    try{
     createInterface({input:encoder.stdout}).on('line',line=>{
      const progress=preparationProgress(line,source.duration);
      current.parts?.progress(line,progress?.seconds);
      if(!progress||progress.seconds<=(current.seconds??-1))return;
      stalled.refresh();
      Object.assign(current,progress);
      const elapsed=(Date.now()-started)/1000;
      if(elapsed>=15&&progress.seconds>0&&source.duration>0){
       const left=elapsed*(source.duration/progress.seconds-1);
       current.minutes=left>60?Math.ceil(left/60):undefined;
      }
     });
     const code=enhance?await encoder.done:(await once(encoder,'close'))[0];
     if(code!==0||current.cancelled)throw Error('Video preparation failed.');
    }finally{clearTimeout(stalled);}
    if(hdr)await verifyHdr(ffmpeg,preparedFile,size,mode);
    if(current.cancelled)throw Error('Cancelled.');
    if(early)current.parts.complete((await stat(preparedFile)).size);
    await rememberPrepared(preparedFile,key).catch(()=>{});
    current.state='ready';
   }catch{
    await rm(preparedFile,{force:true}).catch(()=>{});
    current.state='failed';
   }
   finally{encoder=undefined;if(current.cancelled)current.state='failed';}
  })();
  // A ready file has a known size. Let the phone check free space before
  // it schedules a second, temporary copy with Background Fetch.
  if(early)await cached;
  return current;
 }

 async function capabilities(id,viewer,audio,usb=false){
  const item=items().find(f=>f.id===id);
  if(!item)throw Error('Choose a title.');
  if(!ffmpeg)return {estimates:{},original:item.size};
  const source=await playbackSource(item,viewer,audio);
  const estimates=downloadSizes(source);
  const copy=await preparedCopy(preparedFile);
  const hdr=hdrSource(source.streams);
  if(hdr&&hdr!=='dv5'){
   estimates.hdr10=source.size;
   if(!hdrSize(source.streams,'hdr10-1080').scaled)estimates['hdr10-1080']=source.size;
  }
  const targets=rtxTargets(source);
  const options=[...Object.keys(estimates),...(hdr?['hdr10','hdr10-1080']:[]),
   ...(targets.rtx?['rtx']:[]),...(targets.rtx1080?['rtx-1080']:[])];
  const ready=copy&&options.find(q=>{
   const videoCopy=hdrQuality(q)&&!rtxQuality(q)&&hdr!=='dv5'&&!hdrSize(source.streams,q).scaled;
   const key=preparationKey(source,videoCopy,null,q);
   // The USB sender prepares a stereo-first copy when the device's audio
   // capabilities are unknown. Only offer Ready for a copy it can reuse.
   if(usb){
    const target=key+(hdrQuality(q)&&hdrAudio(source,[]).fallback?'|aac-first':'');
    return copy.matches(target)||copy.matches(target+'|parts');
   }
   return ['','|parts','|aac-first','|aac-first|parts'].some(extra=>copy.matches(key+extra));
  });
  if(ready)estimates[ready]=copy.size;
  return {estimates,ready,hdr,...targets,dolby:dolbyAudio(source),audioLanguage:source.audioLanguage,
   audioLanguages:source.audioLanguages};
 }
 const cookieName=tls?'__Host-lunaflix_phone':'lunaflix_phone';
 const server=tls?https.createServer({pfx:tls.pfx,minVersion:'TLSv1.2'}):http.createServer();
 server.directAccess=direct;
 server.downloads={list:transfers.list,cancel:transfers.cancel};
 server.usb=phoneUsb({items:catalogue,transfers,prepare,preparedFile,
  captions:async(item,signal)=>{
   const {tracks}=await subtitleTracks(item.path,await probe(item.path),ffmpeg);
   return usbSubtitles(tracks,ffmpeg,signal);
  },
  capabilities:(id,viewer,audio)=>capabilities(id,viewer,audio,true)});
 let push;
 if(tls&&data){
  try{push=phonePush(data);}
  catch{console.error('Phone notification settings could not be loaded.');}
  server.notifyDownloads=sessions=>push?.notify(sessions);
 }
 server.on('request',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; img-src 'self' blob: https://image.tmdb.org/t/p/; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
   const suffix=tls&&req.socket.localPort===443?'':':'+req.socket.localPort;
   const authority=req.headers.host?.toLowerCase();
   const managed=tls?.domain&&req.socket.servername===tls.domain&&authority===tls.domain+suffix;
   const allowed=authority===host+suffix||(tls&&authority===phoneName+suffix)||managed;
   const local=tls?tls.onNetwork(req.socket.remoteAddress):privateIP(req.socket.remoteAddress)||req.socket.remoteAddress==='127.0.0.1';
   if(!allowed||!local)
    return json(res,403,{error:'Use the home Wi-Fi address.'});
   const origin=(tls?'https://':'http://')+authority;
   const url=new URL(req.url,origin);
   const route=url.pathname;
   // Other sites must not be able to embed the library or drive the player.
   const site=req.headers['sec-fetch-site'];
   const outside=(site&&site!=='same-origin'&&site!=='none')||(req.headers.origin&&req.headers.origin!==origin);
   // Existing Android builds hand /api/android/apk to the default browser.
   // For an external navigation, serve only a landing page. Its download
   // link starts a new, same-origin request after an explicit tap.
   const mode=req.headers['sec-fetch-mode'],dest=req.headers['sec-fetch-dest'];
   const navigation=mode==='navigate'?(!dest||dest==='document'):!mode&&!dest&&/\btext\/html\b/i.test(req.headers.accept||'');
   const installPage=tls&&req.method==='GET'&&(route==='/android'||(route==='/api/android/apk'&&outside&&navigation));
   if(direct&&route!=='/'&&outside&&!installPage)return json(res,403,{error:'Open Lunaflix directly.'});
   if(req.method==='GET'&&Object.hasOwn(assets,route)){
    const [name,type]=assets[route];
    if(type.startsWith('image/'))res.setHeader('Cache-Control','private, max-age=86400');
    let contents=await readFile(path.join(publicDir,name));
    if(route==='/phone-worker.js'){
     const shell={name:'lunaflix-shell-'+appVersion,paths:Object.keys(assets).filter(p=>p!==route)};
     contents='self.phoneShell='+JSON.stringify(shell)+';\n'+contents;
    }else if(route==='/phone-background.js'){
     // Also change the module worker's entry script so browsers pick up the new offline shell.
     contents='// Lunaflix '+appVersion+'\n'+contents;
    }
    res.writeHead(200,{'Content-Type':type}).end(contents);
    return;
   }
   if(req.method==='POST'&&req.headers.origin!==origin)return json(res,403,{error:'Invalid request origin.'});
   if(!direct&&req.method==='POST'&&route==='/api/login'){
    const {password}=await readJSON(req);
    const address=req.socket.remoteAddress;
    let failures=failedLogins?.get(address);
    if(failures?.count>=5){
     res.setHeader('Retry-After','60');
     return json(res,429,{error:'Too many attempts. Try again in a minute.'});
    }
    if(typeof password!=='string'||!timingSafeEqual(secret,digest(password))){
     if(failedLogins&&!failures){
      failures={count:0,timer:setTimeout(()=>failedLogins.delete(address),60000).unref()};
      failedLogins.set(address,failures);
     }
     if(failures)failures.count++;
     return json(res,401,{error:'Incorrect phone access code.'});
    }
    if(failures){
     clearTimeout(failures.timer);
     failedLogins.delete(address);
    }
    res.setHeader('Set-Cookie',`${cookieName}=${session}; Path=/; HttpOnly; SameSite=Strict${tls?'; Secure':''}`);
    return json(res,200,{ok:true});
   }
   if(!direct&&!req.headers.cookie?.split(';').some(value=>value.trim()===`${cookieName}=${session}`))
    return json(res,401,{error:'Enter the phone access code.'});
   if(req.method==='GET'&&tls&&(installPage||route==='/api/android'||route==='/api/android/apk')){
    const folder=path.join(data,'android');
    const info=JSON.parse(await readFile(path.join(folder,'release.json'),'utf8').catch(()=>'null'));
    if(!info||!Number.isSafeInteger(info.code))return json(res,404,{error:'Android build unavailable.'});
    if(route==='/api/android')return json(res,200,{code:info.code,version:info.version});
    if(installPage){
     const html=await readFile(path.join(publicDir,'android-install.html'),'utf8');
     const version=/^\d+(?:\.\d+){1,3}$/.test(info.version)?info.version:'';
     return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html.replace('{{version}}',version));
    }
    const file=await open(path.join(folder,'Lunaflix.apk'),'r');
    try{
     res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive',
      'Content-Disposition':'attachment; filename="Lunaflix.apk"','Content-Length':(await file.stat()).size});
     return await pipeline(file.createReadStream({autoClose:false}),res);
    }finally{await file.close();}
   }
   if(req.method==='GET'&&route==='/api/updates')return json(res,200,await updates());
   if(req.method==='GET'&&route==='/api/home/categories'&&readHomeCategories)return json(res,200,readHomeCategories());
   if(req.method==='POST'&&route==='/api/home/categories'&&readHomeCategories){
    if((await readJSON(req))?.rotate!==true)return json(res,400,{error:'Choose Rotate categories.'});
    return json(res,200,readHomeCategories({rotate:true}));
   }
   if(req.method==='POST'&&route==='/api/shelf-votes'&&readShelfVotes){
    const {ids}=await readJSON(req)||{};
    if(!Array.isArray(ids)||ids.length>8||ids.some(id=>typeof id!=='string'))return json(res,400,{error:'Choose up to eight titles.'});
    return json(res,200,await readShelfVotes(ids));
   }
   if(req.method==='POST'&&route==='/api/card-logos'&&readCardLogos){
    const {ids}=await readJSON(req)||{};
    if(!Array.isArray(ids)||ids.length>8)return json(res,400,{error:'Choose up to eight titles.'});
    return json(res,200,await readCardLogos(ids));
   }
   if(req.method==='GET'&&route==='/api/director-families'&&readDirectorFamilies)
    return json(res,200,readDirectorFamilies(movieDirectors()));
   if(req.method==='GET'&&route==='/api/catalogue'){
    const art=artwork(),files=catalogue(),credits=movieDirectors();
    const browse=phoneBrowse(files,art,credits,directorLinks(),collections());
    if(readDirectorFamilies)Object.assign(browse,readDirectorFamilies(credits));
    const catalog=files.map(({id,groupId,kind,title,year,season,episode,episodeEnd,episodeTitle,edition,formatLabel,duration,addedAt,size,path:file})=>({
     id,groupId,kind,title,year,season,episode,episodeEnd,episodeTitle:kind==='series'?episodeTitle:undefined,edition,formatLabel,poster:art[groupId]?.poster,
     backdrop:art[groupId]?.backdrop,duration:kind==='movie'?duration:undefined,addedAt,sourceBytes:size,
     seriesYear:kind==='series'?art[groupId]?.releaseDate?.slice(0,4):undefined,originalLanguage:art[groupId]?.originalLanguage,
     playable:Object.hasOwn(videoTypes,path.extname(file).toLowerCase()),
     container:path.extname(file).slice(1).toLowerCase(),
     prepareFirst:!['.mp4','.m4v','.webm'].includes(path.extname(file).toLowerCase()),
    }));
    return json(res,200,{items:catalog,browse,profiles:viewers(),conversion:!!ffmpeg,rtx:!!(ffmpeg&&rtx),serverTime:Date.now()});
   }
   const sizes=/^\/api\/download-sizes\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&sizes&&ffmpeg){
    const item=items().find(f=>f.id===sizes[1]);
    if(!item)return json(res,404,{error:'Title unavailable.'});
    return json(res,200,await capabilities(item.id,req.headers['x-lunaflix-profile'],url.searchParams.get('audio')));
   }
   const related=/^\/api\/recommendations\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&related&&readRecommendations){
    const file=items().find(f=>f.id===related[1]);
    if(!file)return json(res,404,{error:'Title unavailable.'});
    return json(res,200,await readRecommendations(file));
   }
   const season=/^\/api\/season\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&season){
    const file=items().find(f=>f.kind==='series'&&f.id===season[1]);
    if(!file)return json(res,404,{error:'Season unavailable.'});
    return json(res,200,{overview:artwork()[file.groupId]?.overview,episodes:await readEpisodes(file)});
   }
   const movie=/^\/api\/movie\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&movie){
    const file=catalogue().find(f=>f.kind==='movie'&&f.id===movie[1]);
    if(!file)return json(res,404,{error:'Movie unavailable.'});
    const art=artwork()[file.groupId],credits=movieDirectors(),directors=credits[file.groupId]||[];
    let more;
    for(const {name,key} of directors){
     if(!key)continue;
     const ids=Object.keys(credits).filter(id=>id!==file.groupId&&credits[id].some(d=>d.key===key));
     if(ids.length){more={name,ids};break;}
    }
    return json(res,200,{overview:art?.overview,year:art?.releaseDate?.slice(0,4),duration:file.duration,
     directors:directors.map(d=>d.name),more});
   }
   if(req.method==='GET'&&route==='/api/profiles')return json(res,200,{profiles:viewers()});
   const photo=/^\/api\/profiles\/(main|[a-f0-9-]{36})\/photo\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&photo){
    const image=profiles.list().some(p=>p.id===photo[1])&&pictures?.bytes(photo[1],photo[2]);
    if(!image)return json(res,404,{error:'Profile picture not found.'});
    return res.writeHead(200,{'Content-Type':'image/webp'}).end(image);
   }
   if(req.method==='GET'&&artworkPath.test(route)){
    return await poster(req,res,path.join(data,'artwork',path.basename(route)));
   }
   const frame=/^\/episode-preview\/([a-f0-9]{24})$/.exec(route);
   if(req.method==='GET'&&frame&&ffmpeg){
    const item=items().find(f=>f.kind==='series'&&f.id===frame[1]);
    if(!item)return json(res,404,{error:'Episode unavailable.'});
    const result=preview.cached(item);
    if(result?.duration)res.setHeader('X-Duration-Seconds',result.duration);
    if(!result?.image.length)return res.writeHead(204).end();
    return res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':result.image.length}).end(result.image);
   }
   const subtitles=/^\/subtitles\/([a-f0-9]{24})(?:\/(offline|[a-f0-9]{24}\.vtt))?$/.exec(route);
   if(req.method==='GET'&&subtitles){
    const item=items().find(file=>file.id===subtitles[1]);
    if(!item)return json(res,404,{error:'Title unavailable.'});
    const source=subtitles[2]?await probe(item.path):await playbackSource(item,req.headers['x-lunaflix-profile']);
    const {tracks,hasImages}=await subtitleTracks(item.path,source,ffmpeg);
    // Already-open clients use the old pgs flag for server-rendered subtitles.
    if(!subtitles[2])return json(res,200,{audioLanguage:source.audioLanguage,audioCount:source.audioCount,audioLanguages:source.audioLanguages,
     audioTracks:source.audioTracks,audioIndex:source.audioIndex,hdr:hdrSource(source.streams),...rtxTargets(source),
     tracks:tracks.map(({id,label,language,overlay})=>({id,label,language,overlay,pgs:overlay})),hasImages});
    if(subtitles[2]==='offline'){
     if(res.destroyed)return;
     if(subtitleReaders>=3||(ffmpeg&&!source.streams.length&&!tracks.length))return json(res,503,{error:'Retry subtitles later.'});
     subtitleReaders++;
     const keepAlive=setInterval(()=>{if(!res.destroyed&&!res.headersSent)res.writeProcessing();},15000);
     try{
      // A background download can arrive while the PC is still preparing
      // the same title. Avoid a second competing read of the library drive.
      if(preparation?.id===item.id&&preparation.state==='pending')await preparation.finished;
      if(!res.destroyed)await sendOfflineSubtitles(res,url.searchParams.get('text')==='1'?tracks.filter(t=>!t.overlay):tracks,ffmpeg);
     }finally{clearInterval(keepAlive);subtitleReaders--;}
     return;
    }
    const track=tracks.find(t=>!t.overlay&&t.id+'.vtt'===subtitles[2]);
    if(!track)return json(res,404,{error:'Subtitle unavailable.'});
    if(res.destroyed)return;
    if(subtitleReaders>=3)return json(res,429,{error:'Other subtitles are loading. Try again shortly.'});
    subtitleReaders++;
    try{return await sendSubtitle(res,track,ffmpeg);}
    finally{subtitleReaders--;}
   }
   const startStream=/^\/stream\/([a-f0-9]{24})$/.exec(route);
   if(ffmpeg&&startStream&&req.method==='POST'){
    const item=items().find(file=>file.id===startStream[1]);
    if(!item)return json(res,404,{error:'Title unavailable.'});
    const {resume,subtitle,quality,uhd,direct,supportedAudio}=await readJSON(req);
    if(!hdrQuality(quality))phoneQuality(quality);
    const source=await playbackSource(item,req.headers['x-lunaflix-profile']);
    preview.capture(item);
    if(direct===true&&!hdrQuality(quality)&&subtitle==null&&!source.audioIndex){
     const video=source.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
     if(!video||fits(video,renditions(video,quality).at(-1)))return json(res,200,{direct:true});
    }
    return json(res,200,{stream:streams.open(item,source,resume,subtitle,quality,uhd!==false,supportedAudio)});
   }
   const part=/^\/stream\/([a-f0-9]{32})\/((?:\d{3,4}\/)?(?:index\.m3u8|init\.mp4|\d{1,6}\.m4s)|stop)$/.exec(route);
   if(part&&part[2]==='stop'&&req.method==='POST'){
    streams.close(part[1]);
    return json(res,200,{ok:true});
   }
   if(part&&['GET','HEAD'].includes(req.method)){
    const segment=await streams.read(part[1],part[2],items());
    if(!segment)return json(res,404,{error:'Stream unavailable.'});
    const {type,body}=segment;
    const range=mediaHeaders(req,res,type,body.length);
    if(!range)return;
    return res.end(req.method==='HEAD'?undefined:body.subarray(range.start,range.end+1));
   }
   const control=/^\/api\/downloads\/([a-f0-9]{32})$/.exec(route);
   if(control&&req.method==='GET')return json(res,200,transfers.state(control[1]));
   if(control&&req.method==='POST'){
    const {action}=await readJSON(req);
    if(action==='cancel')transfers.cancel(control[1]);
    else if(action==='finish')transfers.finish(control[1]);
    else return json(res,400,{error:'Invalid download action.'});
    return json(res,200,{ok:true});
   }
   const match=/^\/video\/([a-f0-9]{24})$/.exec(route);
   if(match&&req.method==='POST'&&ffmpeg){
    const item=items().find(file=>file.id===match[1]);
    if(!item)return json(res,404,{error:'Title unavailable.'});
    const {retry,hevc,subtitle,quality,audio,supportedAudio,download,progressive}=await readJSON(req);
    const target=hdrQuality(quality)?quality:phoneQuality(quality);
    const job=download&&transfers.start(download,item,target);
    if(download&&!job)return json(res,410,{state:'cancelled'});
    const early=!!job&&progressive===true&&subtitle==null;
    const {state,copyHEVC,percent,seconds,minutes,audioLanguage,parts}=await prepare(item,retry===true,hevc===true,subtitle,target,req.headers['x-lunaflix-profile'],audio,supportedAudio,job,early);
    preview.capture(item);
    return json(res,200,{state,copyHEVC,percent:state==='ready'?100:percent,seconds,minutes,audioLanguage,layout:parts?.layout});
   }
   if(match&&(req.method==='GET'||req.method==='HEAD')){
    const item=items().find(file=>file.id===match[1]);
    const download=url.searchParams.get('download');
    const original=url.searchParams.get('original')==='1';
    let job;
    if(download&&item){
     job=original?transfers.start(download,item,'original'):transfers.get(download);
     if(!job)return json(res,transfers.state(download).state==='cancelled'?410:409,{error:'Download unavailable.'});
     if(job.item!==item.id||job.quality!==(original?'original':url.searchParams.get('quality')))
      return json(res,409,{error:'Download changed.'});
     transfers.track(job,res);
    }
    let part;
    if(url.searchParams.has('part')){
     const value=url.searchParams.get('part');
     if(!/^\d{1,3}-\d{1,3}-\d{1,16}$/.test(value))return res.writeHead(400).end();
     part=value.split('-').map(Number);
     if(part[0]>=part[1]||part[1]>256||!Number.isSafeInteger(part[2]))return res.writeHead(400).end();
    }
    if(url.searchParams.has('prepared')){
     if(job&&job.preparation!==preparation)return json(res,409,{error:'Download changed.'});
     if(url.searchParams.has('piece')){
      const piece=url.searchParams.get('piece');
      if(!job?.preparation?.parts||!/^\d{1,3}$/.test(piece)||part)return res.writeHead(400).end();
      preparedReaders++;
      try{return await sendDownloadPart(req,res,preparedFile,job,Number(piece),mediaHeaders);}
      finally{preparedReaders--;}
     }
     // Only wait for a conversion already started by an authenticated POST.
     // Locking the screen can suspend the phone's normal preparation poll.
     if(part&&item&&preparation?.id===item.id&&preparation.state==='pending'&&
        preparation.subtitle===null&&preparation.quality===url.searchParams.get('quality')){
      const keepAlive=setInterval(()=>{if(!res.destroyed)res.writeProcessing();},15000);
      try{await preparation.finished;}finally{clearInterval(keepAlive);}
      if(res.destroyed)return;
     }
     if(!item||preparation?.id!==item.id||preparation.state!=='ready'||preparation.subtitle!==url.searchParams.get('subtitle')||
        preparation.quality!==(url.searchParams.get('quality')??'auto'))
      return json(res,404,{error:'The phone copy is unavailable.'});
     preparedReaders++;
     try{return await streamVideo(req,res,preparedFile,'video/mp4',part,job);}
     finally{preparedReaders--;}
    }
    const extension=item&&path.extname(item.path).toLowerCase();
    const container=extension?.slice(1);
    const type=url.searchParams.get('original')==='1'?
     Object.hasOwn(mediaTypes,container)&&mediaTypes[container]:videoTypes[extension];
    if(!type)return json(res,404,{error:'This video format is unavailable.'});
    if(ffmpeg)preview.capture(item);
    return await streamVideo(req,res,item.path,type,part,job);
   }
   if(push&&req.method==='POST'&&route==='/api/history/push-key')
    return json(res,200,{key:push.applicationKey()});
   if(push&&req.method==='POST'&&route==='/api/history/push'){
    const {endpoint,ids}=await readJSON(req,60*1024);
    const viewer=req.headers['x-lunaflix-profile'];
    if(ids?.length&&!profiles.list().some(p=>p.id===viewer))return json(res,400,{error:'Choose a viewer profile.'});
    if(!push.register(viewer,endpoint,ids))return json(res,400,{error:'Unsupported notification subscription.'});
    return json(res,200,{ok:true});
   }
   if(req.method==='POST'&&route==='/api/history/downloads'){
    const {ids}=await readJSON(req);
    if(!Array.isArray(ids)||!ids.length||ids.length>128||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id)))
     return json(res,400,{error:'Choose downloaded files.'});
    await ready();
    const viewer=req.headers['x-lunaflix-profile'];
    if(!profiles.list().some(p=>p.id===viewer))return json(res,400,{error:'Choose a viewer profile.'});
    const requested=new Set(ids),files=items().filter(f=>requested.has(f.id));
    return json(res,200,{viewer,...profiles.downloadHistory(profiles.get(viewer),files,cache())});
   }
   if(req.method==='POST'&&route==='/api/history/offline'){
    const {changes}=await readJSON(req);
    if(!Array.isArray(changes)||!changes.length||changes.length>16||!changes.every(validOfflineChange)||
       changes.some((change,i)=>i&&change.at<changes[i-1].at))return json(res,400,{error:'Invalid offline history.'});
    await ready();
    const viewer=req.headers['x-lunaflix-profile'];
    if(!viewer)return json(res,400,{error:'Choose a viewer profile.'});
    if(!profiles.list().some(p=>p.id===viewer))return json(res,410,{error:'Profile removed.'});
    const results=profiles.syncOffline(profiles.get(viewer),changes,items());
    if(results.includes('saved'))onProgress();
    return json(res,200,{results});
   }
   const favoriteChange=route==='/api/favorites'&&req.method==='POST'&&saveFavorite;
   if((route==='/api/history'&&['GET','POST'].includes(req.method))||favoriteChange){
    await ready();
    const profileId=req.headers['x-lunaflix-profile'];
    if(!profiles.list().some(profile=>profile.id===profileId))return json(res,400,{error:'Choose a viewer profile.'});
    const profile=profiles.get(profileId);
    if(favoriteChange){
     const change=await readJSON(req);
     try{saveFavorite(profile,change);}
     catch(error){
      if(error instanceof RangeError||error instanceof TypeError)return json(res,400,{error:'Choose a favorite from this library.'});
      throw error;
     }
     onPreferences(profile);
    }else if(req.method==='POST'){
     const library=items();
     const {action,id,position,duration,ended,stopped,key,watched,heartbeat,season,enabled,language,track}=await readJSON(req);
     if(action==='audio'||action==='subtitle'){
      const item=library.find(f=>f.id===id);
      if(!item||typeof language!=='string'||!/^[a-z]{2,3}$/.test(language)||!profiles.setTrackLanguage(profile,item,action,language,track))
       return json(res,400,{error:'Choose a valid track for a movie or episode.'});
     }else if(action==='watched'){
      if(typeof id!=='string'||typeof watched!=='boolean'||!library.some(f=>f.id===id||f.groupId===id))return json(res,400,{error:'Choose a title and watched status.'});
      profiles.setWatched(profile,id,watched,library);
     }else if(action==='season'){
      if(!profiles.setSeasonWatched(profile,id,season,watched,library).length)return json(res,404,{error:'Season unavailable.'});
     }else if(action==='autoMarkEpisodes'){
      if(typeof enabled!=='boolean')return json(res,400,{error:'Choose whether to mark finished episodes watched.'});
      profiles.setAutoMarkEpisodes(profile,enabled);
      onPreferences(profile);
     }else if(action!==undefined)return json(res,400,{error:'Unknown history action.'});
     else if(typeof key==='string'){
      profiles.acknowledge(profile,key,watched,library);
     }else{
      const item=library.find(file=>file.id===id);
      if(!item||!Number.isFinite(position)||!Number.isFinite(duration)||duration<=0||position<0||position>duration)
       return json(res,400,{error:'Invalid playback position.'});
      profiles.recordBrowserPlayback(profile,item,Math.floor(position),Math.ceil(duration),ended===true,stopped===true);
     }
     onProgress();
     if(!action&&heartbeat===true&&!ended&&!stopped&&typeof key!=='string')return json(res,200,{ok:true});
    }
    return json(res,200,{states:profile.states,...profiles.view(profile,cache()),
     favorites:favoritesFor(profile),autoMarkEpisodes:profile.autoMarkEpisodes===true});
   }
   return json(res,404,{error:'Page not found.'});
  }catch{
   if(!res.headersSent&&!res.destroyed)return json(res,400,{error:'The request could not be completed.'});
   res.destroy();
  }
 });
 server.on('close',()=>{streams.shutdown();transfers.close();if(preparation?.state==='pending')preparation.cancel();});
 return server;
}

export function validPhoneCode(password,allowShortCode){
 return typeof password==='string'&&(password.length>=defaultCodeLength||allowShortCode===true&&password.trim().length>=shortCodeLength);
}

export function startPhoneServer(options){
 const {host,port,password}=options;
 if(!host)return;
 const direct=options.accessMode==='HomeNetwork';
 const validAccess=direct?!!options.tlsDirectory:validPhoneCode(password,options.allowShortCode);
 if(!privateIP(host)||!Number.isInteger(port)||port<1024||port>65535||!validAccess){
  console.error('Phone access needs a private IPv4 address, a valid port and either a valid code or direct home HTTPS.');
  return;
 }
 return supervisePhone(()=>{
  if(options.tlsDirectory)return startPhoneHttps(options,createPhoneServer);
  const server=createPhoneServer(options);
  server.listen(port,host,()=>console.log(`Lunaflix on home Wi-Fi: http://${host}:${port}`));
  return server;
 },options.data);
}

// Connect to the bound address directly. Keep certificate and host checks
// intact without depending on the router's DNS or multicast discovery.
export function checkPhone(server,timeout=5000){
 return new Promise((resolve,reject)=>{
  const address=server.address();
  if(!address)return reject(Error('Phone listener stopped'));
  const secure=server instanceof https.Server;
  const domain=server.phoneAccess?.managed&&new URL(server.phoneAccess.url).hostname;
  const options={host:address.address,port:address.port,agent:false,signal:AbortSignal.timeout(timeout)};
  if(domain)Object.assign(options,{servername:domain,headers:{host:domain}});
  else if(secure)options.ca=server.phoneCA;
  const client=secure?https:http;
  client.get(options,res=>{
   res.once('error',reject);
   res.once('end',()=>{
    if(res.statusCode===200&&res.headers['content-type']?.startsWith('text/html'))resolve();
    else reject(Error('Unexpected phone page response: '+res.statusCode));
   });
   res.resume();
  }).once('error',reject);
 });
}

// Rebuild the listener on each retry so the adapter, subnet and TLS files
// are rechecked. Only one probe or retry can be pending at a time.
export function supervisePhone(start,data,{interval=20000,recheck=5000,probe=checkPhone}={}){
 let current,timer,failures=0,lastFailure;
 function record(){
  try{writeFileSync(path.join(data,'phone-startup.json'),JSON.stringify(lastFailure,null,2));}
  catch(error){console.error('Cannot record phone startup status:',error.code);}
 }
 function retry(error){
  const delay=Math.min(60000,1000*2**Math.min(failures++,6));
  console.error('Phone service failed:',error.message);
  lastFailure={time:new Date().toISOString(),attempt:failures,code:error.code,reason:error.message,retryMs:delay};
  record();
  timer=setTimeout(connect,delay).unref();
 }
 function connect(){
  let server;
  try{server=start();}
  catch(error){retry(error);return;}
  current=server;
  let misses=0,checking=false;
  function restart(error,closed=false){
   if(server!==current)return;
   current=undefined;
   clearTimeout(timer);
   if(!closed){
    server.close();
    server.closeAllConnections();
   }
   retry(error);
  }
  async function check(){
   if(server!==current||checking)return;
   checking=true;
   try{
    await probe(server);
    misses=0;
   }catch(error){
    if(++misses>=3)return restart(error);
   }finally{checking=false;}
   if(server===current)timer=setTimeout(check,misses?recheck:interval).unref();
  }
  server.once('close',()=>restart(Error('Phone listener closed unexpectedly'),true));
  server.on('error',error=>{
   if(server!==current)return;
   if(!server.listening)return restart(error);
   clearTimeout(timer);
   check();
  });
  server.once('listening',()=>{
   if(server!==current)return;
   failures=0;
   timer=setTimeout(check,interval).unref();
   if(lastFailure){
    lastFailure.recovered=new Date().toISOString();
    record();
   }
  });
 }
 connect();
 return {
  get current(){return current;},
  close(){clearTimeout(timer);const server=current;current=undefined;server?.close();}
 };
}
