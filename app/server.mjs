import {DualTV,dualHost,localRtxFlag,signInFlag} from './dual-tv.mjs';
import {PlayerExitMonitor} from './player-exit.mjs';
import {Profiles} from './profiles.mjs';
import {favoriteCatalog,updateFavorites} from './public/favorites.js';
import {groupLibrary,directorCounts} from './public/director-links.js';
import {titleSearchSites} from './public/director-filmography.js';
import {ProfilePictures} from './profile-pictures.mjs';
import {ProfilePlayback} from './profile-playback.mjs';
import {readBrowseDefaults,updateBrowseDefaults,collectionDiscoveryDefaults} from './public/browse-defaults.js';
import {playerRunning} from './watch-confirmations.mjs';
import {moveMovies} from './moves.mjs';
import {DirectorReview,DirectorShelfError} from './director-review.mjs';
import {DirectorFilmography} from './director-filmography.mjs';
import {DirectorFamilies} from './director-families.mjs';
import {CollectionSources,CollectionInputError,sourcesForSave} from './collection-sources.mjs';
import {hasCollectionTMDB} from './public/collection-links.js';
import {HiddenCollectionTitles} from './hidden-titles.mjs';
import http from 'node:http';
import {startPhoneServer} from './phone.mjs';
import {episodePreviews} from './phone-media.mjs';
import {episodeGuide} from './episode-guide.mjs';
import {recommendations} from './recommendations.mjs';
import {homeCategories} from './home-categories.mjs';
import {titleLogos} from './title-logos.mjs';
import {Downloads} from './downloads.mjs';
import {Inbox} from './inbox.mjs';
import {automaticMovieImport} from './auto-import.mjs';
import {ImportJobs,planImport,copyImportFile,suggestMovieVersion} from './import-jobs.mjs';
import {id as mediaId} from './library.mjs';
const downloads=new Downloads(process.env.REELROOM_DATA?process.env.REELROOM_DOWNLOADS:null);
import {PlaybackProgress} from './progress.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchPlayer,episodeHandoffs} from './player.mjs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {MovieFormats,automaticEdition,movieLabel} from './movie-formats.mjs';
import {isVideo} from './public/subtitles.js';
import {numberRange,scanRoot,assignMovieDates,assignSeriesPart,applyMovieVersionLinks,applyEpisodeAssignments} from './library.mjs';
import {Artwork,libraryTitle} from './tmdb.mjs';
import {folders,suggest,suggestMovieMatch,destination,receive} from './importer.mjs';
import {Backups} from './backup.mjs';
import {episodeCatalogue,insights,watchTitles} from './library-insights.mjs';
import {filmInfo} from './film-info.mjs';
import {markerService} from './episode-markers.mjs';
import {finished} from './public/continue.js';
import {experience,preferences,viewingLog} from './viewing.mjs';
import {diaryKey} from './letterboxd-diary.mjs';
import {providers} from './providers.mjs';
import {appVersion,updateChecker} from './updates.mjs';
const base=path.dirname(fileURLToPath(import.meta.url));
const install=fs.existsSync(path.join(base,'install-settings.json'))?JSON.parse(fs.readFileSync(path.join(base,'install-settings.json'),'utf8')):{};
const data=process.env.REELROOM_DATA||install.dataDirectory||path.join(base,'data'); fs.mkdirSync(data,{recursive:true});
const db=new DatabaseSync(path.join(data,'library.sqlite'));
db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY,value TEXT NOT NULL)');
const get=(k,def)=>{const r=db.prepare('SELECT value FROM kv WHERE key=?').get(k);return r?JSON.parse(r.value):def;};
const put=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(k,JSON.stringify(v));
let settings=get('settings',{movies:'E:\\Filme',series:'E:\\Serien',player:'C:\\Program Files\\MPC-BE\\mpc-be64.exe',fullscreen:true});
let playerOverlay=get('playerOverlay',true);
let items=get('items',[]), scanInfo=get('scanInfo',{}), scanning=false;
// Startup and browsing use only the saved catalogue, even when it is empty.
let catalogueChanged=false;
if(applyMovieVersionLinks(items,get('movieVersionLinks',{}))){
 assignMovieDates(items);
 catalogueChanged=true;
}
for(const item of items)if(assignSeriesPart(item))catalogueChanged=true;
if(catalogueChanged)put('items',items);
for(const item of items)numberRange(item);
const episodeAssignments=get('episodeAssignments',{});
applyEpisodeAssignments(items,episodeAssignments);
const formats=new MovieFormats(get,put,install.phone?.ffmpeg,(file,details)=>{
 info.saveTechnical(file,details);
 playback.rememberDuration(file,details.duration);
});
// Apply display names to copies so scans, version links and playback IDs stay stable.
function withLibraryTitle(file){
  const title=libraryTitle(file,art.metadata[file.groupId]);
  if(title===file.title)return file;
  return {...file,title,collection:file.kind==='series'?title:file.collection};
}
function itemsWithEditionLabels() {
  const labels = get('movieEditionLabels', {});
  return items.map(item => {
    const file=withLibraryTitle(item);
    if(file.kind!=='movie')return file;
    const saved=labels[file.id],duration=movieDuration(file);
    const detected=formats.current(file)?.label;
    const edition=saved?.size===file.size?saved.label:automaticEdition(file.edition,detected);
    // Until the probe finishes, use the same filename hints as the background scan.
    const formatLabel=detected??movieLabel({},[path.basename(file.path)]);
    return {...file,edition,formatLabel,...(duration?{duration}:{})};
  });
}
const playback=new PlaybackProgress(get,put);
const provider=providers(get,put);
const art=new Artwork(data,get,put,()=>items,(url,opts)=>provider.send(new URL(url).hostname==='image.tmdb.org'?'images':'tmdb',url,opts));
const profiles=new Profiles(get,put,items,art.metadata);
profiles.sample=viewingLog(()=>profiles.save());
const pictures=new ProfilePictures(get,put);
const windowStartup=()=>({desktop:true,tv:true,...get('windowStartup',{})});
const browseDefaultsKey=profile=>'browseDefaults.'+profile.id;
const browseDefaults=profile=>readBrowseDefaults(get(browseDefaultsKey(profile),null));
const favoritesKey=p=>'shelfFavorites.'+p.id;
const favoritesFor=p=>get(favoritesKey(p),[]);
function saveFavorite(profile,change){
 const saved=favoritesFor(profile);
 let catalog;
 if(change?.starred===true){
  const records=get('customCollections',[]);
  if(change.type==='director'||change.type==='title'){
   const credits=directorReview.catalogue(items,true),groups=groupLibrary(items,directorReview.links(true),credits);
   catalog=favoriteCatalog(directorCounts(groups,art.metadata).keys(),credits,records,groups);
  }else catalog=favoriteCatalog([],{},records);
 }
 const next=updateFavorites(saved,change,catalog);
 if(next.length!==saved.length)put(favoritesKey(profile),next);
 return next;
}
const viewers=()=>profiles.list().map((p,i)=>pictures.describe(p,i));
const checkUpdates=updateChecker(appVersion,(url,opts)=>provider.send('github',url,opts));
art.cacheHit=()=>provider.hit('tmdb');
const readEpisodes=episodeGuide(art,get,put);
const markers=markerService({get,put,provider,ffmpeg:install.phone?.ffmpeg||'ffmpeg',art,items:()=>items,guide:readEpisodes});
const readRecommendations=recommendations(art,get,put);
const readHomeCategories=homeCategories(art,get,put);
const logos=titleLogos(art,get,put);
const preview=install.phone?.ffmpeg?episodePreviews(install.phone.ffmpeg):null;
const directorReview=new DirectorReview(get,put,art);
const families=new DirectorFamilies(get,put,art,()=>directorReview.revision++,(url,opts)=>provider.send('wikidata',url,opts));
families.cacheHit=()=>provider.hit('wikidata');
function directorData(){
 const movieDirectors=directorReview.catalogue(items,true);
 return {movieDirectors,...families.read(movieDirectors)};
}
const filmographies=new DirectorFilmography(get,put,art,directorReview);
const hiddenTitles=new HiddenCollectionTitles(db);
const collectionSources=new CollectionSources(get,put,art,filmographies);
const info=filmInfo({art,provider,get,put,probe:formats.probe});
function movieDuration(file){
 return playback.durationFor(file)||info.cachedTechnical(file)?.duration||null;
}
function cachePlaybackDetails(file){
 preview?.capture(file);
 info.technical(file).then(details=>{
  if(details?.duration)playback.rememberDuration(file,details.duration);
  else return playback.warm([file]);
 }).catch(console.error);
}
const tools=insights({art,provider,info,get,logos,profiles,filmographies,diaryYear:2026,
 homeMovies:function*(){
  for(const row of db.prepare("SELECT value FROM kv WHERE key GLOB 'home.[0-9]*'").iterate())yield JSON.parse(row.value);
 },
 items:()=>items,guide:readEpisodes,collections:collectionSources,
 groups:()=>groupLibrary(itemsWithEditionLabels(),directorReview.links(true),directorReview.catalogue(items,true))});
art.syncDirectors=async(...args)=>{
 await directorReview.syncCatalogue(...args);
 directorData();
};
const backups=new Backups(db,data,process.env.REELROOM_DATA?null:install.backupDirectory);
await backups.init();
const playbackClients=new Set();
const handoffs=episodeHandoffs();
const notifyDownloads=files=>phoneService?.current?.notifyDownloads?.(files);
const dual=new DualTV({
 signIn:signInFlag(base),localRtx:localRtxFlag(base),probe:formats.probe,
 profiles,cache:()=>playback.cache,running:playerRunning,
 settings:()=>({player:settings.player,appearance:get('appearance',null),ffmpeg:install.phone?.ffmpeg}),
 host:(receive,closed)=>dualHost(base,receive,closed),
 notify:(room,id,error,fileId)=>{
  notifyDownloads([{profileId:id,id:fileId}]);
  const event=JSON.stringify({room,id,error});
  for(const client of playbackClients)client.write('event: dual-closed\ndata: '+event+'\n\n');
 }
});
const exitMonitor=new PlayerExitMonitor(playerRunning,async()=>{await sessions.closed();for(const client of playbackClients)client.write('event: player-closed\ndata: {}\n\n');});
const sessions=new ProfilePlayback(profiles,playback,{items:()=>items,settings:()=>({...settings,playerOverlay,dualActive:dual.state!=='off'}),isRunning:playerRunning,launch:launchPlayer,onStart:()=>exitMonitor.started(),
 onSaved:notifyDownloads});
if(profiles.data.sessions.length||profiles.data.legacyBaseline)exitMonitor.started();
setInterval(()=>{if(profiles.data.sessions.length||profiles.data.legacyBaseline){if(!exitMonitor.running)exitMonitor.started();exitMonitor.poll().catch(()=>{});}},2000).unref();
// Resolve a request only for the originating window. Let the native player
// finish saving and release its own room before offering the next file.
function playbackEvents(profile,file,request,roomKey){
 const key=request.playKey;
 if(typeof key!=='string'||!/^[a-f0-9-]{36}$/.test(key))return {};
 const room=roomKey?'remote':'local',started=Date.now();
 return {markers,
  async advance(target,countdown,covered){
   for(let n=0;n<60;n++){
    await new Promise(resolve=>setTimeout(resolve,200));
    if(dual.state!=='off'){
     if(dual.state!=='on'||roomKey&&dual.key!==roomKey)return;
     if(dual.slots.has(room))continue;
    }else{
     if(roomKey)return;
     await sessions.closed();
     if(profiles.data.sessions.length)continue;
    }
    if(!profiles.data.people.includes(profile)||!items.some(f=>f.id===target.id&&f.groupId===file.groupId)||!fs.existsSync(target.path))return;
    const prior=profile.positions[file.id];
    if(!prior?.completed&&!(prior?.updated>=started&&finished(prior))){
     const duration=prior?.duration||playback.durationFor(file)||0;
     profiles.recordBrowserPlayback(profile,{...file,sample:true},duration,duration,true,true);
    }
    if(!playbackClients.size)return;
    const event=JSON.stringify({key,profile:profile.id,id:target.id,countdown,covered});
    const shown=covered&&handoffs.wait(key,profile.id,roomKey);
    for(const client of playbackClients)client.write('event: next-episode\ndata: '+event+'\n\n');
    return shown;
   }
  }};
}
const token=randomBytes(32).toString('hex'); const port=Number(process.env.REELROOM_PORT||47831); const origin=`http://127.0.0.1:${port}`;
const writingFiles = new Set();
const importJobs = new ImportJobs(transferFile, scan);
let scanWork, pendingScan;
const inbox=new Inbox({downloads,settings:()=>settings,get,put,
 reserved:file=>importJobs.reserved(file),
 autoImport:automaticMovieImport({art,directorReview,downloads,jobs:importJobs,items:()=>items,root:()=>settings.movies,waitForScan:()=>scanWork}),
 quietMs:process.env.REELROOM_DATA&&downloads.override?Number(process.env.REELROOM_DOWNLOAD_QUIET_MS||60000):60000});
function scan({manual=false}={}) {
 pendingScan={manual:manual||!!pendingScan?.manual};
 if (!scanWork) {
  scanning = true;
  scanWork = (async () => {
   try {
    while(pendingScan){
     const next=pendingScan;
     pendingScan=null;
     await scanOnce(next);
    }
   }
   finally { scanning = false; scanWork = null; }
  })();
 }
 return scanWork;
}
async function driveSpace(root){
 try{
  const st=await fsp.statfs(root),total=st.blocks*st.bsize,free=st.bfree*st.bsize;
  if(Number.isFinite(total)&&total>0)return {root,total,free,used:Math.max(0,total-free),online:true};
 }catch{}
 return {root,online:false};
}
async function scanOnce({manual}) {
  const errors=[],online={},scannedFiles=[];
  for(const [kind,root] of [['movie',settings.movies],['series',settings.series]]) {
   online[kind]=fs.existsSync(root);
   if(!online[kind]) {errors.push(`${root} was unavailable at the last scan. Kept the saved catalogue.`);continue;}
   const skipped=new Set(writingFiles);
   const skip=file=>{const key=file.toLowerCase();if(writingFiles.has(key))skipped.add(key);return skipped.has(key);};
   const result=await scanRoot(root,kind,skip);
   // Never replace a cached catalogue with an incomplete traversal.
   if(result.errors.length) errors.push(...result.errors);
   else {
    const scanned=result.items.filter(i=>!skip(i.path));
    if(kind==='movie'){
     applyMovieVersionLinks(scanned,get('movieVersionLinks',{}));
     assignMovieDates(scanned,items);
    }else{
     applyEpisodeAssignments(scanned,episodeAssignments);
     const prior=new Map(items.filter(f=>f.kind==='series').map(f=>[f.id,f]));
     for(const file of scanned)file.addedAt=prior.has(file.id)?prior.get(file.id).addedAt:Date.now();
    }
    scannedFiles.push(...scanned);
    items=[...items.filter(i=>i.kind!==kind||skip(i.path)),...scanned];
   }
  }
  const roots=new Set([settings.movies,settings.series].map(folder=>path.parse(folder).root));
  const drives=await Promise.all([...roots].map(driveSpace));
  scanInfo={date:new Date().toISOString(),errors,online,drives};
  put('items',items);put('scanInfo',scanInfo);
  await sessions.ready();
  // Imports already inspect the arriving movie. Only a manual rescan should
  // open unrelated files to fill gaps left by older catalogue versions.
  if(manual){
   await formats.backfill(scannedFiles);
   await sessions.warmLibrary(scannedFiles);
  }
  const artwork=art.status();
  if(artwork.configured){
   if(artwork.running)art.ready.then(()=>{if(art.status().configured)art.start();}).catch(()=>{});
   else art.start();
  }
}
function saveImportedVersion(file){
 // Use the path under the configured library root, as the scanner does.
 const links=get('movieVersionLinks',{}),next=mediaId(file.target),old=file.replacedId;
 const previous=old&&links[old];
 if(!file.versionLink&&!previous&&!links[next])return;
 if(old)delete links[old];
 if(file.versionLink)links[next]=file.versionLink;
 else if(previous&&previous.size===file.replaceSnapshot.size)links[next]={...previous,size:file.source.st.size};
 else delete links[next];
 put('movieVersionLinks',links);
}
function checkImportMatch({importMatch}){
 if(!importMatch)return;
 const {groupId,record}=importMatch,known=art.metadata[groupId]?.tmdbId;
 if(known&&known!==record.tmdbId&&items.some(f=>f.groupId===groupId))
  throw Error('This filename belongs to a different TMDB film in your library. Edit the filename or choose another match.');
}
async function transferFile(file, onProgress) {
 checkImportMatch(file);
 const keys=[file.target,file.replace].filter(Boolean).map(p=>p.toLowerCase());
 keys.forEach(key=>writingFiles.add(key));
 try {
  const previous=downloads.completed.get(file.sourceId);
  const alreadyCopied=previous?.action===file.action && previous.target.toLowerCase()===file.target.toLowerCase() && fs.existsSync(previous.target);
  const result=alreadyCopied?previous:await copyImportFile(file,onProgress);
  downloads.completed.set(file.sourceId,result);
  const movie=file.kind==='movie'&&isVideo(result.target);
  if(movie&&(!alreadyCopied||file.versionLink))saveImportedVersion(file);
  if(!alreadyCopied)inbox.imported(file.sourceId);
  if(file.importMatch&&!alreadyCopied){
   try{
    checkImportMatch(file);
    art.saveMatch(file.importMatch.groupId,file.importMatch.record);
   }catch(e){result.warning=[result.warning,'Film imported. TMDB match was not saved. '+e.message].filter(Boolean).join(' ');}
  }
  if(!alreadyCopied&&movie)await formats.inspect(result.target,file.source.path).catch(console.error);
  if(file.directorLinks){
   try{directorReview.saveImport(file.directorLinks.groupId,file.directorLinks.record);}
   catch(e){result.warning=[result.warning,'Film imported. Director links were not saved. '+e.message].filter(Boolean).join(' ');}
  }
  if(file.replacedId && file.replacedId!==mediaId(result.target))profiles.move(file.replacedId,mediaId(result.target),result.target);
  return result;
 } finally {keys.forEach(key=>writingFiles.delete(key));}
}
function isTitleSearch(link){
 if(link.hostname==='thepiratebay.org')return link.pathname==='/search.php'&&!!link.searchParams.get('q')?.trim();
 if(link.hash)return false;
 let term;
 if(link.hostname==='1337x.to'&&!link.search)term=link.pathname.match(/^\/search\/([^/]+)\/1\/$/)?.[1];
 if(link.hostname==='ext.to'&&link.pathname==='/browse/')term=link.search.match(/^\?q=([^&]+)$/)?.[1];
 if(!term)return false;
 try{return !!decodeURIComponent(term.replaceAll('+',' ')).trim();}catch{return false;}
}
function supportedExternalLink(link){
 if(link?.protocol!=='https:'||link.username||link.password||link.port)return false;
 return ['boxd.it','letterboxd.com','www.letterboxd.com','themoviedb.org','www.themoviedb.org'].includes(link.hostname)||isTitleSearch(link);
}
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
const server=http.createServer(async(req,res)=>{
 try {
  if(req.headers.host!==`127.0.0.1:${port}`) return json(res,403,{error:'Invalid host'});
  const url=new URL(req.url,origin);
  const viewer=()=>profiles.get(req.headers['x-lunaflix-profile']);
  if(req.method==='GET' && url.pathname==='/api/version') return json(res,200,{version:appVersion});
  if(req.method==='GET' && url.pathname==='/api/updates') return json(res,200,await checkUpdates());
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://image.tmdb.org/t/p/; frame-src 'none'; frame-ancestors 'none'");
  if(req.method==='GET' && url.pathname==='/api/playback-events'){
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});res.write(': connected\n\n');playbackClients.add(res);res.on('close',()=>playbackClients.delete(res));return;
  }
  if(req.method==='GET' && url.pathname==='/api/dual-tv')return json(res,200,dual.status());
  if(req.method==='GET' && url.pathname==='/api/window-startup')return json(res,200,windowStartup());
  if(req.method==='GET' && url.pathname==='/api/phone-access'){
   const phoneServer=phoneService?.current;
   if(!phoneServer?.listening)return json(res,200,{enabled:false});
   res.setHeader('Cache-Control','no-store');
   const access=phoneServer.directAccess?{direct:true}:{code:install.phone.password};
   return json(res,200,{enabled:true,url:`http://${install.phone.host}:47832`,...phoneServer.phoneAccess,...access});
  }
  if(req.method==='GET' && url.pathname==='/api/profiles')return json(res,200,{profiles:viewers()});
  if(req.method==='GET' && url.pathname.startsWith('/api/profiles/')){
   const match=/^\/api\/profiles\/(main|[a-f0-9-]{36})\/photo\/([a-f0-9]{24})$/.exec(url.pathname);
   const image=match&&profiles.list().some(p=>p.id===match[1])&&pictures.bytes(match[1],match[2]);
   if(!image)return json(res,404,{error:'Profile picture not found.'});
   res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'private, no-cache','Content-Length':image.length});res.end(image);return;
  }
  if(req.method==='GET' && url.pathname==='/api/progress'){
   await sessions.ready();const profile=viewer();
   const watchlistKeys=(profile.watchlist||[]).map(entry=>entry.key);
   return json(res,200,{...profiles.view(profile,playback.cache),states:profile.states,watchlistKeys});
  }
  if(req.method==='GET' && url.pathname==='/api/library'){await sessions.ready();const p=viewer();return json(res,200,{items:episodeCatalogue(itemsWithEditionLabels(),art.metadata,get),experience:{...experience(p),watchlist:watchTitles(p,get,logos)},onlineSegments:get('onlineSegments',true),episodePreviews:!!preview,letterboxdProfile:typeof install.letterboxdProfile==='string'&&/^[a-z0-9_-]{1,40}$/i.test(install.letterboxdProfile)?install.letterboxdProfile:null,states:p.states,favorites:favoritesFor(p),hiddenCollectionTitles:hiddenTitles.forProfile(p.id),browseDefaults:browseDefaults(p),profile:{id:p.id,name:p.name},profiles:viewers(),settings,playerOverlay,autoMarkEpisodes:p.autoMarkEpisodes===true,windowStartup:windowStartup(),appearance:get('appearance',null),libraryLook:get('libraryLook','cinema'),scanInfo,scanning,playback:profiles.view(p,playback.cache),directorIgnored:get('directorIgnored',[]),directorLinks:directorReview.links(true),...directorData(),formatRevision:formats.revision,directorRevision:directorReview.revision,collectionTVRevision:collectionSources.tvRevision,customCollections:collectionSources.describeAll(get('customCollections',[]),items),artwork:art.metadata,artworkStatus:art.status(),online:scanInfo.online||{movie:null,series:null},playerFound:fs.existsSync(settings.player)});}
  if(req.method==='GET' && url.pathname==='/api/artwork') return json(res,200,{scanDate:scanInfo.date,artwork:art.metadata,status:art.status(),formatRevision:formats.revision,directorRevision:directorReview.revision,collectionTVRevision:collectionSources.tvRevision});
  if(req.method==='GET' && /^\/artwork\/(movie|tv)-\d+-(poster|backdrop)\.(jpg|png)$/.test(url.pathname)) {
   const file=path.join(data,'artwork',path.basename(url.pathname));if(!fs.existsSync(file))return json(res,404,{error:'Artwork not cached'});
   res.writeHead(200,{'Content-Type':file.endsWith('.png')?'image/png':'image/jpeg','Cache-Control':'public, max-age=86400'});return fs.createReadStream(file).pipe(res);
  }
  if(req.method==='GET' && url.pathname==='/api/storage') {
   return json(res,200,{drives:scanInfo.drives||[],date:scanInfo.date});
  }
  if(req.method==='GET' && url.pathname==='/api/session') return json(res,200,{token});
  if(req.method==='GET' && url.pathname==='/api/backups')return json(res,200,backups.status());
  if(req.method==='GET' && url.pathname==='/api/import/jobs')return json(res,200,{
   jobs:importJobs.list(),inbox:inbox.status(),mobile:phoneService?.current?.downloads.list()??[],
   usb:phoneService?.current?.usb?.status()
  });
  if(req.method==='PUT' && url.pathname==='/api/import/file') {
   if(req.headers.origin!==origin || req.headers['x-reelroom-token']!==token)return json(res,403,{error:'Invalid session'});
   if(importJobs.busy || downloads.busy)return json(res,409,{error:'A transfer is running. Try again shortly.'});
   const kind=url.searchParams.get('kind'),root=kind==='movie'?settings.movies:kind==='series'?settings.series:null;
   if(!root)throw Error('Choose Film or Series.');
   downloads.busy=true;
   try{
    const target=await destination(root,kind,url.searchParams.get('folder'),url.searchParams.get('name'),url.searchParams.get('media'));
    await receive(req,target,Number(req.headers['content-length']));
    if(kind==='movie'&&isVideo(target))await formats.inspect(target).catch(console.error);
    await scan();
   }finally{downloads.busy=false;}
   return json(res,200,{ok:true});
  }
  if(req.method==='POST') {
   if(req.headers.origin!==origin || req.headers['x-reelroom-token']!==token) return json(res,403,{error:'Invalid session'});
   const limit=['/api/import/jobs','/api/import/inbox-cleanup','/api/collections/save'].includes(url.pathname)?512*1024:['/api/profiles/create','/api/profiles/edit'].includes(url.pathname)?144*1024:16384;
   const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>limit)return json(res,413,{error:'Request too large'});chunks.push(chunk);}
   const arg=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
   const roomKey=req.headers['x-lunaflix-room'];
   if(url.pathname.startsWith('/api/insights/'))return json(res,200,await tools(url.pathname.slice('/api/insights/'.length),arg,viewer()));
   if(url.pathname==='/api/experience')return json(res,200,preferences(profiles,viewer(),{...arg,durations:playback.cache},items));
   if(url.pathname==='/api/segments'&&typeof arg.enabled==='boolean'){put('onlineSegments',arg.enabled);return json(res,200,{ok:true});}
   if(url.pathname==='/api/providers')return json(res,200,{rows:provider.status()});
   if(url.pathname==='/api/dual-tv'){
    if(roomKey||port!==47831||process.env.REELROOM_DATA)
     return json(res,403,{error:'Start Dual TV from the installed desktop app.'});
    if(typeof arg?.calibrating==='boolean'&&arg.enabled===undefined){
     try{await dual.setCalibration(arg.calibrating);return json(res,200,dual.status());}
     catch(e){return json(res,409,{error:e.message});}
    }
    if(typeof arg?.preferLocalRtx==='boolean'&&arg.enabled===undefined){
     try{dual.localRtx.set(arg.preferLocalRtx);return json(res,200,dual.status());}
     catch{return json(res,409,{error:'Could not save RTX priority. Check the Dual TV installation.'});}
    }
    if(typeof arg?.enabled!=='boolean')return json(res,400,{error:'Choose whether to start Dual TV.'});
    try{
     if(arg.enabled&&arg.atSignIn===true)await sessions.serial(()=>dual.resume(()=>sessions.collectIfIdle()));
     else if(arg.enabled)await sessions.serial(async()=>{
      if(!await sessions.collectIfIdle())throw Error('Finish playback in MPC-BE first.');
      await dual.enable();
     });
     else dual.disable();
     return json(res,200,dual.status());
    }catch(error){return json(res,409,{error:error.message});}
   }
   if(roomKey&&(dual.state!=='on'||roomKey!==dual.key||['/api/open-external','/api/black-screen'].includes(url.pathname)))
    return json(res,409,{error:'This action is unavailable in Moonlight.'});
   if(url.pathname==='/api/phone-downloads/usb'){
    const usb=phoneService?.current?.usb;
    if(roomKey||!usb)return json(res,409,{error:'Enable Phone access and use Lunaflix on your PC.'});
    try{
     if(arg.action==='devices')return json(res,200,{devices:await usb.devices()});
     if(arg.action==='titles'){
      const q=String(arg.search||'').toLowerCase().trim().slice(0,120);
      const results=itemsWithEditionLabels().map(({id,title,year,kind,season,episode,episodeTitle,edition,size})=>({
       id,size,name:[title,year,kind==='series'?'S'+season+' E'+episode:null,episodeTitle,edition].filter(Boolean).join(' · ')
      })).filter(item=>q.split(/\s+/).every(word=>item.name.toLowerCase().includes(word)));
      return json(res,200,{matches:results.slice(0,150),total:results.length});
     }
     if(arg.action==='options')return json(res,200,await usb.capabilities(arg.id,viewer().id,arg.audio));
     if(arg.action==='send')return json(res,200,await usb.start(arg,viewer().id));
     return json(res,400,{error:'Unknown transfer action.'});
    }catch(e){return json(res,409,{error:e.code?'Could not reach the Android USB tools. Check your cable.':e.message});}
   }
   if(url.pathname==='/api/phone-downloads/cancel'){
    if(!phoneService?.current?.downloads.cancel(arg?.id))return json(res,409,{error:'This download is no longer running.'});
    return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/favorites'){
    try{return json(res,200,{favorites:saveFavorite(viewer(),arg)});}
    catch(e){return json(res,e instanceof RangeError?404:400,{error:e.message});}
   }
   if(url.pathname==='/api/series/episodes'||url.pathname==='/api/series/frame'){
    const file=items.find(f=>f.kind==='series'&&f.id===arg?.id);
    if(!file)return json(res,404,{error:'Episode unavailable.'});
    if(url.pathname==='/api/series/episodes')return json(res,200,await readEpisodes(file));
    const frame=preview?.cached(file);
    return json(res,200,{duration:frame?.duration||playback.durationFor(file),image:frame?.image.length?'data:image/jpeg;base64,'+frame.image.toString('base64'):null});
   }
   if(url.pathname==='/api/movie-durations'){
    if(!Array.isArray(arg?.ids)||arg.ids.length>100||!arg.ids.every(id=>typeof id==='string'))return json(res,400,{error:'Choose up to 100 movie files.'});
    const ids=new Set(arg.ids),files=items.filter(f=>f.kind==='movie'&&ids.has(f.id));
    return json(res,200,Object.fromEntries(files.map(f=>[f.id,movieDuration(f)])));
   }
   if(url.pathname==='/api/browse-defaults'){
    const key=browseDefaultsKey(viewer());let defaults;
    try{defaults=updateBrowseDefaults(get(key,null),arg);}catch(e){return json(res,400,{error:e.message});}
    put(key,defaults);return json(res,200,readBrowseDefaults(defaults));
   }
   if(url.pathname==='/api/black-screen'){
    const helper=spawn(path.join(base,'Lunaflix-AirRemote.exe'),['--black-screen'],{windowsHide:true,stdio:'ignore'});
    await new Promise((resolve,reject)=>{helper.once('spawn',resolve);helper.once('error',reject);});
    helper.unref();
    return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/player-overlay'){
    if(typeof arg?.enabled!=='boolean')return json(res,400,{error:'Choose whether to use Lunaflix controls.'});
    put('playerOverlay',arg.enabled);playerOverlay=arg.enabled;
    return json(res,200,{enabled:playerOverlay});
   }
   if(url.pathname==='/api/window-startup'){
    if(!['desktop','tv'].includes(arg.launcher)||typeof arg.fullscreen!=='boolean')return json(res,400,{error:'Choose a launcher and its fullscreen setting.'});
    const next={...windowStartup(),[arg.launcher]:arg.fullscreen};put('windowStartup',next);return json(res,200,next);
   }
   if(url.pathname==='/api/profiles/delete'){
    return await sessions.serial(()=>{
     const previous=profiles.data,existing=viewers(),id=arg?.id;
     if(dual.uses(id))return json(res,409,{error:'This profile is playing a video on Dual TV.'});
     db.exec('BEGIN IMMEDIATE');
     try{
      profiles.remove(id);
      db.prepare('DELETE FROM kv WHERE key IN (?,?,?,?)').run('profilePicture.'+id,favoritesKey(arg),browseDefaultsKey(arg),diaryKey(id));
      db.prepare('DELETE FROM hidden_collection_titles WHERE profile_id=?').run(id);
      // Preserve default avatars when removing a viewer shifts the list.
      for(const p of existing)if(p.id!==id&&!pictures.stored(p.id))pictures.save(p.id,p.avatar);
      db.exec('COMMIT');
     }catch(e){
      db.exec('ROLLBACK');profiles.data=previous;pictures.cached.clear();
      if(e instanceof RangeError)return json(res,400,{error:e.message});
      throw e;
     }
     pictures.cached.delete(id);
     return json(res,200,{profiles:viewers()});
    });
   }
   if(['/api/profiles/create','/api/profiles/edit'].includes(url.pathname)){
    const create=url.pathname.endsWith('/create');let chosen,record,name;
    try{
     record=pictures.prepare(arg.avatar);
     if(!create){if(typeof arg.id!=='string')throw Error('Choose a profile to edit.');chosen=profiles.get(arg.id);}
     name=profiles.name(arg.name,chosen?.id);
    }catch(e){return json(res,400,{error:e.message});}
    const existingName=chosen?.name,previousCount=profiles.data.people.length;db.exec('BEGIN IMMEDIATE');
    try{
     if(create)chosen=profiles.add(name);else if(name!==existingName)profiles.rename(chosen,name);
     pictures.save(chosen.id,record);db.exec('COMMIT');
    }catch(e){
     db.exec('ROLLBACK');
     if(create)profiles.data.people.length=previousCount;
     else if(chosen)chosen.name=existingName;
     if(chosen)pictures.cached.delete(chosen.id);
     throw e;
    }
    return json(res,create?201:200,{profile:viewers().find(p=>p.id===chosen.id)});
   }
   if(url.pathname==='/api/profiles/rename'){profiles.rename(viewer(),arg.name);return json(res,200,{ok:true});}
   if(url.pathname==='/api/progress/auto-mark-episodes'){
    if(typeof arg?.enabled!=='boolean')return json(res,400,{error:'Choose whether to mark finished episodes as watched.'});
    profiles.setAutoMarkEpisodes(viewer(),arg.enabled);
    return json(res,200,{enabled:arg.enabled});
   }
   if(url.pathname==='/api/progress/confirm-watched'){profiles.acknowledge(viewer(),arg.key,arg.watched,items);return json(res,200,{ok:true});}
   if(url.pathname==='/api/progress/reset'){const item=items.find(i=>i.id===arg.id);if(!item)return json(res,404,{error:'Movie or episode not found.'});const p=viewer();
    if(dual.uses(p.id,item.id))return json(res,409,{error:'Close this video on Dual TV before resetting its position.'});
    await sessions.reset(p,item);return json(res,200,{ok:true,playback:profiles.view(p,playback.cache)});}
   if(url.pathname==='/api/movies/director-review'){
    const lookup=arg.lookup===undefined?[]:arg.lookup;
    if(!Array.isArray(lookup)||lookup.length>4||lookup.some(id=>typeof id!=='string'))return json(res,400,{error:'Choose up to four library titles to check.'});
    return json(res,200,await directorReview.preview(()=>items.map(withLibraryTitle),lookup));
   }
   if(url.pathname==='/api/movies/director-restore'){
    put('directorIgnored',[]);return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/directors/filmography'){
    const {scope='all',refresh=false,releasedOnly=false,highlights=false}=arg||{};
    if(!['all','features'].includes(scope)||![refresh,releasedOnly,highlights].every(v=>typeof v==='boolean'))return json(res,400,{error:'Choose a valid filmography filter and refresh option.'});
    try{return json(res,200,logos.rememberShelf(await filmographies.shelf(arg?.shelf,()=>items,{scope,refresh,releasedOnly,highlights})));}
    catch(e){return json(res,e instanceof DirectorShelfError?400:502,{error:e.message});}
   }
   if (url.pathname === '/api/movies/edition-labels') {
     if (!Array.isArray(arg?.labels)) return json(res,400,{error:'Provide a list of movie version labels.'});
     const labels = get('movieEditionLabels', {});
     for (const change of arg.labels) {
       const file = items.find(item => item.id === change?.id && item.kind === 'movie');
       if (!file || typeof change.label !== 'string') return json(res,400,{error:'Choose a movie file and a text label.'});
       const label = change.label.trim();
       if (label) labels[file.id] = { label, size: file.size };
       else delete labels[file.id];
     }
     put('movieEditionLabels', labels);
     return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/movies/director-choices')return json(res,200,await directorReview.choices(arg.id,items));
   if(url.pathname==='/api/movies/director-links'){
    const record=await directorReview.prepare(arg.id,arg.directors,items);
    directorReview.save(arg.id,record);return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/movies/director'){
    const item=items.find(i=>i.groupId===arg.id&&i.kind==='movie');if(!item)throw Error('Movie not found.');
    if(arg.ignore){put('directorIgnored',[...new Set([...get('directorIgnored',[]),arg.id])]);return json(res,200,{ok:true});}
    const meta=art.metadata[arg.id];if(!meta?.tmdbId)return json(res,200,{directors:[],message:'Fix the cover match first to identify this movie.'});
    const names=get('directorCache',{})[meta.tmdbId]??(await directorReview.lookup(meta.tmdbId)).map(p=>p.name);
    return json(res,200,{directors:names});
   }
   if(url.pathname==='/api/movies/move'){
    if(downloads.busy||importJobs.busy||scanning)throw Error('A transfer or scan is running. Try again shortly.');
    const files=items.filter(i=>i.kind==='movie'&&i.groupId===arg.id&&(!arg.unsortedOnly||path.dirname(i.path).toLowerCase()===settings.movies.toLowerCase()));
    if(!files.length)throw Error('Movie not found in the selected source folder.');
    if(typeof arg.folder!=='string')throw Error('Choose a destination.');
    downloads.busy=true;
    try{
     const record=arg.directors===undefined?null:await directorReview.prepare(arg.id,arg.directors,items);
     const result=await moveMovies(settings.movies,files,arg.folder),aliases=get('movedPaths',{});
     const labels = get('movieEditionLabels', {}),versionLinks=get('movieVersionLinks',{});
     for (const f of result.files) {
       const old = mediaId(f.from), next = mediaId(f.to);
       if (old === next) continue;
       profiles.move(old,next,f.to);
       formats.move(old,next);
       if (playback.cache[old]) playback.cache[next] = playback.cache[old];
       if (labels[old]) labels[next] = labels[old];
       else delete labels[next];
       delete labels[old];
       if(versionLinks[old])versionLinks[next]=versionLinks[old];
       else delete versionLinks[next];
       delete versionLinks[old];
       for (const key of Object.keys(aliases)) if (aliases[key] === f.from) aliases[key] = f.to;
       aliases[f.from] = f.to;
     }
     put('movieEditionLabels', labels);
     put('movieVersionLinks',versionLinks);
     put('mediaDurations',playback.cache);put('movedPaths',aliases);playback.aliases=aliases;playback.last=0;
     let warning='';
     if(record){try{directorReview.save(arg.id,record);}catch(e){warning='Movie moved. Director listings were not saved. '+e.message;}}
     await scan();return json(res,200,{ok:true,count:result.files.length,...(warning?{warning}:{})});
    }finally{downloads.busy=false;}
   }
   if(url.pathname==='/api/import/inbox-cleanup'){
    if(arg?.action==='review')return json(res,200,await inbox.reviewCleanup());
    if(downloads.busy||importJobs.busy)return json(res,409,{error:'A transfer is running. Try again shortly.'});
    downloads.busy=true;
    try{return json(res,200,await inbox.cleanup(arg?.action,arg?.keys,arg?.confirmOnly));}
    catch(error){
     if(error instanceof RangeError)return json(res,409,{error:error.message});
     throw error;
    }finally{downloads.busy=false;}
   }
   if(url.pathname==='/api/import/downloads'){
    if(!arg.listOnly)void inbox.check({refresh:arg.refresh===true});
    return json(res,200,inbox.list(items));
   }
   if(url.pathname==='/api/import/jobs'){
    if(typeof arg.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(arg.requestId))throw Error('Reopen the import review and try again.');
    const existing=importJobs.jobs.get(arg.requestId);
    if(existing)return json(res,200,importJobs.summary(existing));
    if(downloads.busy)return json(res,409,{error:'A file operation is finishing. Try again shortly.'});
    const root=arg.kind==='movie'?settings.movies:settings.series;
    const files=planImport(arg,root,downloads,items);
    files.forEach(checkImportMatch);
    return json(res,202,importJobs.add(arg.requestId,files));
   }
   if(url.pathname==='/api/import/jobs/retry'){
    if(downloads.busy)return json(res,409,{error:'A file operation is finishing. Try again shortly.'});
    return json(res,202,importJobs.retry(arg.id));
   }
   if(url.pathname==='/api/import/downloads-transfer'){
    if(downloads.busy||importJobs.busy)throw Error('Another transfer is running. Please wait.');
    const source=downloads.entries.get(arg.sourceId);if(!source)throw Error('Scan Downloads again before importing.');
    const done=downloads.completed.get(arg.sourceId);if(done&&fs.existsSync(done.target))return json(res,200,done);
    const kind=arg.kind,root=kind==='movie'?settings.movies:kind==='series'?settings.series:null;if(!root)throw Error('Choose Film or Series.');
    downloads.busy=true;
    try{
     const [file]=planImport({kind,folder:arg.folder,files:[arg]},root,downloads,items,true);
     const response=await transferFile(file);
     await scan();return json(res,200,response);
    }finally{downloads.busy=false;}
   }
   if(url.pathname==='/api/open-external') {
    // A multi-tab launch takes one title. Only Lunaflix chooses the destinations.
    const query=arg?.searchAll;
    const links=typeof query==='string'&&query.trim()&&query.isWellFormed()&&arg.url===undefined
     ?titleSearchSites(query).map(site=>URL.parse(site.href))
     :[query===undefined&&typeof arg?.url==='string'?URL.parse(arg.url):null];
    if(!links.every(supportedExternalLink))return json(res,400,{error:'This external link is not supported.'});
    const args=['-Url',links[0].href];
    if(links.length===3)args.push('-SecondUrl',links[1].href,'-ThirdUrl',links[2].href);
    const candidates=[path.join(process.env.ProgramFiles||'C:\\Program Files','BraveSoftware','Brave-Browser','Application','brave.exe'),path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','BraveSoftware','Brave-Browser','Application','brave.exe'),path.join(process.env.LOCALAPPDATA||'','BraveSoftware','Brave-Browser','Application','brave.exe')];
    const brave=candidates.find(p=>fs.existsSync(p));if(!brave)throw Error('Brave was not found. Install Brave to open external links.');
    await new Promise((resolve,reject)=>{
     const child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(base,'Open-Brave.ps1'),'-Browser',brave,...args],{windowsHide:true,stdio:'ignore'});
     child.once('error',()=>reject(Error('Could not start the Brave window helper.')));
     child.once('close',code=>code===0?resolve():reject(Error('Brave could not be brought forward. Reopen Lunaflix from the Start menu and try again.')));
    });
    return json(res,200,{ok:true});
   }

   if(url.pathname==='/api/backups/run'){backups.start();return json(res,200,backups.status());}
   if(url.pathname==='/api/movies/credit-directors'){
    try{return json(res,200,{directors:await collectionSources.movieDirectors(arg?.tmdbId)});}
    catch(e){return json(res,e instanceof CollectionInputError?400:502,{error:e.message});}
   }
   if(url.pathname==='/api/collections/hidden'){
    const {id,media,tmdbId,hidden}=arg;
    const record=get('customCollections',[]).find(c=>c.id===id);
    if(!record)return json(res,404,{error:'Collection no longer exists.'});
    if(!hasCollectionTMDB(record)&&!(media==='tv'&&collectionSources.seasonIds(record,items).has(tmdbId)))return json(res,400,{error:'This collection has no matching TMDB title.'});
    try{hiddenTitles.set(viewer().id,id,media,tmdbId,hidden);}
    catch(e){if(e instanceof TypeError)return json(res,400,{error:e.message});throw e;}
    return json(res,200,{id,media,tmdbId,hidden});
   }
   if(url.pathname==='/api/collections/tv-filter')return json(res,410,{error:'Reload Lunaflix to use the shared Collections filters.'});
   if(['/api/collections/sources','/api/collections/movie-search','/api/collections/tv-search','/api/collections/filmography','/api/collections/seasons','/api/series/seasons'].includes(url.pathname)){
    try{
     if(url.pathname.endsWith('/movie-search'))return json(res,200,await collectionSources.searchMovies(arg.query,arg.page,arg.year));
     if(url.pathname.endsWith('/tv-search'))return json(res,200,await collectionSources.searchShows(arg.query,arg.page,arg.year));
     if(url.pathname.endsWith('/sources'))return json(res,200,await collectionSources.search(arg.type,arg.query,arg.page));
     const librarySeries=url.pathname==='/api/series/seasons';
     const record=librarySeries?null:get('customCollections',[]).find(c=>c.id===arg.id);
     if(!librarySeries&&!record)return json(res,404,{error:'Collection no longer exists.'});
     if(arg.showHidden!==undefined&&typeof arg.showHidden!=='boolean')throw new CollectionInputError('Choose a valid Show hidden filter.');
     const p=viewer(),defaults=collectionDiscoveryDefaults(browseDefaults(p).collectionDiscovery);
     if(res.destroyed)return;
     const controller=new AbortController(),cancel=()=>controller.abort();
     res.once('close',cancel);
     try{
      if(url.pathname.endsWith('/seasons')){
       const result=await collectionSources.seasonDates(record,items,arg.tmdbIds,controller.signal);
       if(!res.destroyed)return json(res,200,result);return;
      }
      const result=await collectionSources.shelf(record,()=>items,{showMissing:defaults.showMissing,releasedOnly:defaults.hideUnreleased,scope:defaults.scope,tvFilter:defaults.tv,...arg,excluded:arg.showHidden===true?undefined:hiddenTitles.exclusions(p.id,record.id)},controller.signal);
      if(!res.destroyed)return json(res,200,logos.rememberShelf(result));
     }finally{res.off('close',cancel);}
    }catch(e){
     if(res.destroyed)return;
     if(e.retryAt){const retryAfterMs=Math.max(1000,e.retryAt-Date.now());res.setHeader('Retry-After',Math.ceil(retryAfterMs/1000));return json(res,429,{error:e.message,retryAfterMs});}
     return json(res,e instanceof CollectionInputError?400:502,{error:e.message});
    }
   }
   if(url.pathname==='/api/collections/save') {
    const saved=get('customCollections',[]);
    if(typeof arg.name!=='string'||!arg.name.trim()||arg.name.trim().length>100)return json(res,400,{error:'Enter a collection name of up to 100 characters.'});
    const existing=arg.id?saved.find(c=>c.id===arg.id):null;
    if(arg.id&&!existing)return json(res,404,{error:'Collection no longer exists.'});
    const valid=new Set(items.filter(i=>i.kind==='movie'||i.kind==='series').map(i=>i.groupId));
    // A title can be temporarily absent from a scan. Keep its existing membership when editing the collection.
    for(const id of existing?.members||[])valid.add(id);
    if(!Array.isArray(arg.members)||arg.members.some(id=>typeof id!=='string'||!valid.has(id)))return json(res,400,{error:'Choose movies or whole TV shows from your library.'});
    if(saved.some(c=>c.id!==arg.id&&c.name.toLowerCase()===arg.name.trim().toLowerCase()))return json(res,409,{error:'That collection name already exists.'});
    let sources,tmdbMovies,tmdbShows;
    if(arg.previousTmdbMovieIds!==undefined&&JSON.stringify(arg.previousTmdbMovieIds)!==JSON.stringify((existing?.tmdbMovies||[]).map(f=>f.tmdbId)))return json(res,409,{error:'This collection’s TMDB movies changed. Reopen the editor and try again.'});
    if(arg.previousTmdbShowIds!==undefined&&JSON.stringify(arg.previousTmdbShowIds)!==JSON.stringify((existing?.tmdbShows||[]).map(f=>f.tmdbId)))return json(res,409,{error:'This collection’s TMDB shows changed. Reopen the editor and try again.'});
    try{
     sources=sourcesForSave(arg,existing);tmdbMovies=await collectionSources.picksForSave(arg.tmdbMovieIds,existing);
     tmdbShows=await collectionSources.picksForSave(arg.tmdbShowIds,existing,'tv');
     if(sources.length)await collectionSources.prepare(sources,existing,items);
    }
    catch(e){return json(res,e instanceof CollectionInputError?400:502,{error:e.message});}
    const latest=get('customCollections',[]);
    if(existing&&JSON.stringify(existing)!==JSON.stringify(latest.find(c=>c.id===existing.id)))return json(res,409,{error:'This collection changed while you were editing. Reopen it and try again.'});
    if(latest.some(c=>c.id!==arg.id&&c.name.toLowerCase()===arg.name.trim().toLowerCase()))return json(res,409,{error:'That collection name already exists.'});
    const entry={id:arg.id||randomBytes(16).toString('hex'),name:arg.name.trim(),members:[...new Set(arg.members)],
     ...(tmdbMovies.length?{tmdbMovies}:{}),...(tmdbShows.length?{tmdbShows}:{}),...(sources.length?{source:sources[0]}:{}),...(sources.length>1?{sources}:{})};
    put('customCollections',[...latest.filter(c=>c.id!==entry.id),entry]);
    return json(res,200,{collection:collectionSources.describe(entry,items)});
   }
   if(url.pathname==='/api/collections/delete') {
    put('customCollections',get('customCollections',[]).filter(c=>c.id!==arg.id));
    if(typeof arg.id==='string')hiddenTitles.removeCollection(arg.id);
    for(const p of profiles.list()){
     const saved=favoritesFor(p),remaining=saved.filter(f=>f.type!=='collection'||f.id!==arg.id);
     if(remaining.length!==saved.length)put(favoritesKey(p),remaining);
    }
    return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/import/folders') {
    const root=arg.kind==='movie'?settings.movies:arg.kind==='series'?settings.series:null;
    if(!root)throw Error('Choose Film or Series.');
    return json(res,200,{folders:await folders(root,arg.kind)});
   }
   if(url.pathname==='/api/import/suggest'||url.pathname==='/api/import/search') {
    if(!['movie','series'].includes(arg.kind)||typeof arg.name!=='string'||arg.name.length>255)return json(res,400,{error:'Invalid file selection.'});
    const source=downloads.entries.get(arg.sourceId);
    if(arg.sourceId&&(!source||path.basename(source.path)!==arg.name))return json(res,409,{error:'Scan Downloads again before reviewing this file.'});
    const readDirectors=async id=>(await directorReview.creditOptions(id)).directors;
    if(url.pathname==='/api/import/search'||arg.tmdbId!==undefined){
     if(!source||!isVideo(source.path)||arg.kind!=='movie'||arg.action!=='add')return json(res,400,{error:'Choose a new film in the import review.'});
     if(url.pathname==='/api/import/search')return json(res,200,{results:await art.searchTitles('movie',arg.query)});
     return json(res,200,await suggestMovieMatch(source,arg.tmdbId,art,readDirectors));
    }
    const suggestion=arg.kind==='movie'&&arg.action==='second'
     ?await suggestMovieVersion(source,items.map(withLibraryTitle),arg.replaceId,settings.movies,directorReview)
     :await suggest(arg.name,arg.kind,art,readDirectors,source?path.relative(source.root,source.path):undefined);
    if(source&&arg.kind==='movie')source.filmMatch=suggestion.tmdbId&&suggestion.directors.length>1?{tmdbId:suggestion.tmdbId,directors:suggestion.directors}:null;
    return json(res,200,suggestion);
   }
   if(url.pathname==='/api/home/categories')return json(res,200,readHomeCategories({rotate:arg?.rotate}));
   if(url.pathname==='/api/shelf-votes'){
    if(!Array.isArray(arg?.ids)||arg.ids.length>8||arg.ids.some(id=>typeof id!=='string'))return json(res,400,{error:'Choose up to eight titles.'});
    return json(res,200,await info.shelfVotes(arg.ids,true));
   }
   if(url.pathname==='/api/card-logos'){
    if(!Array.isArray(arg?.ids)||arg.ids.length>8)return json(res,400,{error:'Choose up to eight titles.'});
    return json(res,200,await logos.cards(arg.ids,true));
   }
   if(url.pathname==='/api/tmdb/recommendations'||url.pathname==='/api/tmdb/recommendation-logos'){
    const file=items.find(f=>f.groupId===arg?.groupId);
    if(!file)return json(res,404,{error:'Title not found in your library.'});
    const results=await readRecommendations(file);
    if(url.pathname==='/api/tmdb/recommendations')return json(res,200,{results});
    if(!Array.isArray(arg.tmdbIds)||arg.tmdbIds.length>8)return json(res,400,{error:'Choose a page of recommendations.'});
    return json(res,200,{logos:await logos.recommendations(file,results,arg.tmdbIds)});
   }
   if(url.pathname==='/api/tmdb/search')return json(res,200,{results:await art.search(arg.groupId,arg.query)});
   if(url.pathname==='/api/tmdb/select'){
    const artwork=await art.select(arg.groupId,arg.tmdbId);
    if(artwork.media==='movie')directorReview.lookup(artwork.tmdbId).catch(error=>{art.job.error=error.message;});
    return json(res,200,{artwork});
   }
   if(url.pathname==='/api/tmdb/token'){if(typeof arg.token!=='string')return json(res,400,{error:'Enter your Read Access Token.'});await art.saveToken(arg.token);art.start(true);return json(res,200,{ok:true});}
   if(url.pathname==='/api/tmdb/remove'){await art.removeToken();return json(res,200,{ok:true});}
   if(url.pathname==='/api/tmdb/sync'){if(!art.status().configured)return json(res,400,{error:'Add your Read Access Token first.'});art.start(true);return json(res,200,{ok:true});}
   if(url.pathname==='/api/scan') {await scan({manual:true});return json(res,200,{ok:true});}
   if(url.pathname==='/api/state/season'){
    let episodeIds;
    try{episodeIds=profiles.setSeasonWatched(viewer(),arg?.groupId,arg?.season,arg?.watched,items);}
    catch(error){if(error instanceof TypeError)return json(res,400,{error:error.message});throw error;}
    return episodeIds.length?json(res,200,{episodeIds}):json(res,404,{error:'This season is no longer in the library.'});
   }
   if(url.pathname==='/api/state') {
    if(!items.some(i=>i.id===arg.id || i.groupId===arg.id)) return json(res,404,{error:'Unknown item'});
    profiles.setWatched(viewer(),arg.id,arg.watched,items);return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/library-look'){
    if(!['cinema','classic'].includes(arg.look))return json(res,400,{error:'Choose Cinema or Classic.'});
    put('libraryLook',arg.look);
    return json(res,200,{look:arg.look});
   }
   if(url.pathname==='/api/appearance') {
    if(!['navy','abyss','cobalt','steel','arctic','indigo','obsidian','burgundy','copper','teal','forest','charcoal','midnight','amber','plum','paper','custom'].includes(arg.preset)||!['bg','panel','accent'].every(k=>typeof arg[k]==='string'&&/^#[0-9a-f]{6}$/i.test(arg[k])))return json(res,400,{error:'Choose valid theme colors.'});
    put('appearance',{preset:arg.preset,bg:arg.bg,panel:arg.panel,accent:arg.accent});return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/settings') {
    if(inbox.cleaning)return json(res,409,{error:'Inbox cleanup is in progress. Try again shortly.'});
    for(const key of ['movies','series','player']) if(typeof arg[key]!=='string' || !path.isAbsolute(arg[key])) return json(res,400,{error:'Please enter absolute Windows paths.'});
    if(!/mpc-be(?:64)?\.exe$/i.test(path.basename(arg.player))) return json(res,400,{error:'Select mpc-be.exe or mpc-be64.exe.'});
    settings={movies:arg.movies,series:arg.series,player:arg.player,fullscreen:!!arg.fullscreen};put('settings',settings);return json(res,200,{ok:true});
   }
   if(url.pathname==='/api/episode-ready'){
    return json(res,200,{released:handoffs.release(arg.playKey,viewer().id,roomKey)});
   }
   if(url.pathname==='/api/play') {
    if(arg.previousPlayKey)handoffs.release(arg.previousPlayKey,viewer().id,roomKey,res);
    const item=items.find(i=>i.id===arg.id);if(!item) return json(res,404,{error:'Movie or episode not found.'});
    if(!fs.existsSync(item.path)) return json(res,409,{error:'This file is unavailable. Connect the HDD or rescan the library.'});
    const matched=art.metadata[item.groupId];
    if(matched)info.facts(matched.media,matched.tmdbId).catch(()=>{});
    const video={...withLibraryTitle(item),...playbackEvents(viewer(),item,arg,roomKey),originalLanguage:art.metadata[item.groupId]?.originalLanguage};
    if(dual.state!=='off'||roomKey||arg.launcher==='moonlight'){
     try{
      const result=await dual.play(viewer(),video,{...arg,roomKey});
      cachePlaybackDetails(item);
      return json(res,200,result);
     }
     catch(e){return json(res,409,{error:e.message});}
    }
    if(!fs.existsSync(settings.player)) return json(res,409,{error:'MPC-BE was not found. Check Settings.'});
    const {playerWindow,playbackRank}=await sessions.start(viewer(),video,{
     fullscreen:arg.fullscreen===true,fromStart:arg.fromStart===true,launcher:arg.launcher,appearance:get('appearance',null),tvText:arg.tvText
    });
    cachePlaybackDetails(item);
    return json(res,200,{ok:true,playerWindow,playbackRank});
   }
   return json(res,404,{error:'Not found'});
  }
  const assets={'/directors.js':'directors.js','/collections.js':'collections.js','/browse.js':'browse.js','/icons.svg':'icons.svg','/avatars.svg':'avatars.svg','/avatar-presets.js':'avatar-presets.js','/viewers.js':'viewers.js','/tv.js':'tv.js','/tv.css':'tv.css','/lunaflix-logo.png':'lunaflix-logo.png','/jaydy-avatar.png':'jaydy-avatar.png','/':'index.html','/app.js':'app.js','/import-jobs.js':'import-jobs.js','/continue.js':'continue.js','/theme.js':'theme.js','/subtitles.js':'subtitles.js','/style.css':'style.css','/tmdb-logo.svg':'tmdb-logo.svg','/favicon.svg':'favicon.svg','/favicon.ico':'favicon.ico','/icon-192.png':'icon-192.png','/icon-512.png':'icon-512.png','/manifest.webmanifest':'manifest.webmanifest'};

  for(const name of ['library-tools.js','library-tools.css','discovery.js','actor-shelf.js','insights.js','statistics.js','statistics.css','diary.js','title-info.js','library-pages.js'])assets['/'+name]=name;
  assets['/director-links.js']='director-links.js';
  assets['/phone-formats.js']='phone-formats.js';
  assets['/director-names.js']='director-names.js';
  assets['/inbox-cleanup.js']='inbox-cleanup.js';
  assets['/inbox-review.js']='inbox-review.js';
  assets['/pointers.svg']='pointers.svg';
  assets['/updates.js']='updates.js';
  assets['/favorites.js']='favorites.js';
  assets['/cinema.js']='cinema.js';
  assets['/home-categories.js']='home-categories.js';
  assets['/search.js']='search.js';
  assets['/home-categories.css']='home-categories.css';
  assets['/cinema.css']='cinema.css';
  assets['/dialogs.css']='dialogs.css';
  assets['/profile-transition.js']='profile-transition.js';
  assets['/settings.js']='settings.js';
  assets['/dual-tv.js']='dual-tv.js';
  assets['/remote-keyboard.js']='remote-keyboard.js';
  assets['/director-filmography.js']='director-filmography.js';
  assets['/collection-links.js']='collection-links.js';
  assets['/collection-picks.js']='collection-picks.js';
  assets['/collection-seasons.js']='collection-seasons.js';
  assets['/series-detail-seasons.js']='series-detail-seasons.js';
  assets['/episodes.js']='episodes.js';
  assets['/film-destination.js']='film-destination.js';
  assets['/movie-versions.js']='movie-versions.js';
  assets['/release-dates.js']='release-dates.js';
  assets['/movie-years.js']='movie-years.js';
  assets['/browse-defaults.js']='browse-defaults.js';
  if(req.method==='GET' && Object.hasOwn(assets,url.pathname)) {
   const ext=path.extname(assets[url.pathname]);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon','.png':'image/png','.webmanifest':'application/manifest+json'})[ext]});
   return res.end(await fsp.readFile(path.join(base,'public',assets[url.pathname])));
  }
  json(res,404,{error:'Not found'});
 } catch(e) {json(res,500,{error:e.message});}
});
// Local movie copies can take longer than Node's default five-minute request limit.
server.requestTimeout=0;
server.listen(port,'127.0.0.1',()=>{
 fs.writeFileSync(path.join(data,'server.pid'),String(process.pid));
 console.log(`Lunaflix: ${origin}`);
 if(!process.env.REELROOM_DATA||downloads.override)inbox.start();
 if(items.length&&art.status().configured)art.start();
});
server.on('error',e=>{console.error(e.message);process.exit(1);});
const phoneService=startPhoneServer({
 updates:checkUpdates,
 preview,readHomeCategories,readRecommendations,readCardLogos:logos.cards,readShelfVotes:info.shelfVotes,
 host:install.phone?.host,port:47832,password:install.phone?.password,ffmpeg:install.phone?.ffmpeg,
 tlsDirectory:install.phone?.tlsDirectory,accessMode:install.phone?.accessMode,
 allowShortCode:install.phone?.allowShortCode,
 publicDir:path.join(base,'public'),data,items:()=>items,catalogue:itemsWithEditionLabels,artwork:()=>art.metadata,
 movieDirectors:()=>directorReview.catalogue(items,true),pictures,viewers,
 readDirectorFamilies:credits=>families.read(credits),
 directorLinks:()=>directorReview.links(true),collections:()=>collectionSources.describeAll(get('customCollections',[]),items),
 favoritesFor,saveFavorite,readEpisodes,
 onPreferences:p=>{for(const client of playbackClients)client.write('event: phone-preferences\ndata: '+JSON.stringify(p.id)+'\n\n');},
 profiles,cache:()=>playback.cache,ready:()=>sessions.ready(),
 onProgress:()=>{for(const client of playbackClients)client.write('event: history-changed\ndata: {}\n\n');},
});
backups.start();
// Retry after an outage even if the same library window stays open.
setInterval(()=>{if(art.status().configured)directorData();},15*60_000).unref();
setInterval(()=>backups.start(),60*60*1000).unref();
sessions.ready().catch(console.error);
