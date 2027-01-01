import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { filmSearchURL } from '../app/public/director-filmography.js';
import { importNames } from '../app/public/film-destination.js';
import { parseFile } from '../app/library.mjs';

test('clean startup serves the UI and keeps the catalogue local', async t => {
  const temp = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(temp, 'lunaflix-server-'));
  const at = name => path.join(dir,name);
  let child, done;
  try {
    for (const d of ['movies','series','downloads','player','data']) await fs.mkdir(at(d));
    await fs.writeFile(at('player/mpc-be64.ini'),'');
    const db = new DatabaseSync(at('data/library.sqlite'));
    db.exec('CREATE TABLE kv(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    const matchedMovie=at('movies/Studio/(2001) NORTH SOUTH Extended.mp4');
    const scanned=parseFile(matchedMovie,at('movies'),'movie',8);
    db.prepare('INSERT INTO kv VALUES(?,?)').run('artwork',JSON.stringify({
      [scanned.groupId]:{status:'matched',media:'movie',tmdbId:42,title:'NORTH SOUTH'}
    }));
    db.prepare('INSERT INTO kv VALUES(?,?)').run('settings',JSON.stringify({movies:at('movies'),series:at('series'),player:at('player/mpc-be64.exe'),fullscreen:false}));
    db.prepare('INSERT INTO kv VALUES(?,?)').run('collectionFilmography.studio.123',JSON.stringify({saved:Date.now(),films:[{tmdbId:901,title:'Fixture movie',releaseDate:'2001-02-03'}]}));
    db.prepare('INSERT INTO kv VALUES(?,?)').run('collectionFilmography.actor.123',JSON.stringify({saved:Date.now(),films:[{tmdbId:901,title:'Fixture movie',releaseDate:'2001-02-03'},{tmdbId:902,title:'Actor only',releaseDate:'2000-01-01'}]}));
    for(const [kind,ids] of [['studio',[901,910]],['actor',[901,911]]])db.prepare('INSERT INTO kv VALUES(?,?)').run('collectionTV.'+kind+'.123',JSON.stringify({saved:Date.now(),shows:ids.map(tmdbId=>({media:'tv',tmdbId,title:'Show '+tmdbId,releaseDate:'2005-02-03'}))}));
    for(const [id,type] of [[901,'Miniseries'],[910,'Talk Show'],[911,'Reality']])db.prepare('INSERT INTO kv VALUES(?,?)').run('collectionTVType.'+id,JSON.stringify({saved:Date.now(),type,talk:type==='Talk Show'}));
    db.prepare('INSERT INTO kv VALUES(?,?)').run('collectionMovieDirectors.901',JSON.stringify({saved:Date.now(),names:['Fixture director']}));
    db.close();
    const socket = createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
    const port = socket.address().port;await new Promise(resolve=>socket.close(resolve));
    const base = 'http://127.0.0.1:'+port;
    const source=path.dirname(fileURLToPath(new URL('../app/server.mjs',import.meta.url)));
    async function start(app=source){
      const env={...process.env,REELROOM_PORT:String(port),REELROOM_DATA:at('data'),REELROOM_DOWNLOADS:at('downloads'),REELROOM_DOWNLOAD_QUIET_MS:'0',APPDATA:dir,LOCALAPPDATA:dir};
      // These fixtures contain text. Exercise the filename fallback without a system
      // ffprobe locking them during a move or replacement on Windows.
      if(process.platform==='win32'){
        const system=path.join(process.env.SystemRoot,'System32');
        env.PATH=[system,path.join(system,'WindowsPowerShell','v1.0')].join(path.delimiter);
      }
      child=spawn(process.execPath,[path.join(app,'server.mjs')],{windowsHide:true,stdio:'ignore',env});
      done=once(child,'exit');let ready=false;
      for(let i=0;i<120&&!ready;i++){ready=await fetch(base+'/api/version').then(r=>r.ok,()=>false);if(!ready)await sleep(50);}
      assert.ok(ready,'temporary server started');
    }
    await start();
    for(const asset of ['/','/app.js','/cinema.js','/cinema.css','/settings.js','/dialogs.css','/profile-transition.js','/collection-links.js','/collection-picks.js','/collection-seasons.js','/series-detail-seasons.js','/episodes.js','/favorites.js','/browse-defaults.js','/release-dates.js','/movie-years.js','/director-links.js','/film-destination.js','/discovery.js','/actor-shelf.js','/lunaflix-logo.png','/favicon.ico'])assert.equal((await fetch(base+asset)).status,200,asset);
    assert.match((await fetch(base+'/director-names.js')).headers.get('content-type'),/javascript/);
    assert.match((await fetch(base+'/movie-versions.js')).headers.get('content-type'),/javascript/);
    const pointers=await fetch(base+'/pointers.svg');
    assert.equal(pointers.status,200);assert.equal(pointers.headers.get('content-type'),'image/svg+xml');
    const portrait=await fetch(base+'/jaydy-avatar.png');
    assert.equal(portrait.status,200);assert.equal(portrait.headers.get('content-type'),'image/png');
    const png=Buffer.from(await portrait.arrayBuffer());
    assert.ok(png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    assert.equal(png.readUInt32BE(16),512);assert.equal(png.readUInt32BE(20),512);assert.equal(png[25],6);
    const library=await(await fetch(base+'/api/library')).json();
    assert.deepEqual(library.items,[]);assert.equal(library.letterboxdProfile,null);
    assert.equal((await fetch(base+'/api/play',{method:'POST',body:'{}'})).status,403);
    let {token}=await(await fetch(base+'/api/session')).json();
    async function inboxVideo(post,name,contents){
      await fs.writeFile(at('downloads/'+name),contents);
      for(let i=0;i<50;i++){
        const {files}=await (await post('import/downloads')).json();
        const video=files.find(f=>f.name===name);
        if(video)return video;
        await sleep(50);
      }
      assert.fail('Test video did not reach the import inbox');
    }
    await t.test('inbox cleanup requires the desktop session and a fresh selection',async()=>{
      const route='import/inbox-cleanup';
      const post=(endpoint,body={})=>fetch(base+'/api/'+endpoint,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      assert.equal((await fetch(base+'/inbox-cleanup.js')).status,200);
      assert.equal((await fetch(base+'/api/'+route,{method:'POST',body:'{}'})).status,403);
      const video=await inboxVideo(post,'Advertisement.mp4','unwanted');
      const {files:[file]}=await (await post(route,{action:'review'})).json();
      assert.equal(file.name,video.name);
      assert.equal(file.state,'copy');
      assert.equal((await post(route,{action:'remove',keys:[file.key,'../movies']})).status,409);
      const remove=()=>post(route,{action:'remove',keys:[file.key]});
      assert.deepEqual(await (await remove()).json(),{removed:1,bytes:8,skipped:[]});
      assert.equal((await remove()).status,409);
      assert.deepEqual((await (await post('import/downloads',{listOnly:true})).json()).files,[]);
      assert.equal(await fs.readFile(at('downloads/'+video.name),'utf8'),'unwanted');
      const {ignored}=await (await post(route,{action:'review'})).json();
      assert.equal(ignored[0].key,video.sourceId);
      await fs.unlink(at('downloads/'+video.name));
    });
    await t.test('the library design is independent of the theme, playback overlay and media settings',async()=>{
      const save=look=>fetch(base+'/api/library-look',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify({look})});
      assert.equal(library.libraryLook,'cinema');
      assert.equal((await save('tv')).status,400);
      assert.deepEqual(await (await save('classic')).json(),{look:'classic'});
      const updated=await (await fetch(base+'/api/library')).json();
      assert.equal(updated.libraryLook,'classic');
      assert.deepEqual(updated.appearance,library.appearance);
      assert.equal(updated.playerOverlay,library.playerOverlay);
      assert.deepEqual(updated.settings,library.settings);
      assert.equal((await save('cinema')).status,200);
    });
    await t.test('fullscreen controls can be switched independently of the library paths',async()=>{
      assert.equal(library.playerOverlay,true);
      const save=enabled=>fetch(base+'/api/player-overlay',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify({enabled})});
      assert.equal((await save('false')).status,400);
      assert.deepEqual(await (await save(false)).json(),{enabled:false});
      const updated=await (await fetch(base+'/api/library')).json();
      assert.equal(updated.playerOverlay,false);
      assert.deepEqual(updated.settings,library.settings);
      assert.equal((await save(true)).status,200);
    });
    const r=await fetch(base+'/api/play',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify({id:'missing'})});
    assert.ok(!r.ok);
    await t.test('release labels survive scans and keep movie groups, file IDs and collection membership', async () => {
      const post = (route, body = {}) => fetch(base+'/api/'+route, {
        method:'POST', headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},
        body:JSON.stringify(body),
      });
      assert.equal((await post('movie-durations',{ids:Array(101).fill('test')})).status,400);
      assert.deepEqual(await (await post('movie-durations',{ids:['unknown']})).json(),{});
      const snapshot = async () => (await fetch(base+'/api/library')).json();
      const plain = at('movies/(2001) Edition fixture.mp4');
      const extended = at('movies/(2001) Edition fixture Extended 1080p.mkv');
      const added = at('movies/(2001) Other fixture Extended 1080p.mkv');
      await fs.writeFile(plain,'first');
      await fs.writeFile(extended,'second');
      await post('scan');
      const original = (await snapshot()).items;
      const first = original.find(f=>f.path === plain), second = original.find(f=>f.path === extended);
      assert.ok(first && second);
      assert.equal(first.groupId,second.groupId);
      assert.equal((await post('tmdb/recommendations',{tmdbId:1})).status,404);
      assert.deepEqual(await (await post('tmdb/recommendations',{groupId:first.groupId})).json(),{results:[]});
      assert.equal((await post('tmdb/recommendation-logos',{groupId:'absent',tmdbIds:[1]})).status,404);
      assert.equal((await post('tmdb/recommendation-logos',{groupId:first.groupId,tmdbIds:Array(9).fill(1)})).status,400);
      assert.deepEqual(await (await post('tmdb/recommendation-logos',{groupId:first.groupId,tmdbIds:[1]})).json(),{logos:{}});
      assert.deepEqual((await (await post('home/categories',{})).json()).rows,[]);
      for(const path of ['/home-categories.js','/home-categories.css'])assert.equal((await fetch(base+path)).status,200);
      const collection = await post('collections/save',{name:'Edition fixture',members:[first.groupId]});
      assert.equal(collection.status,200);
      const labels = [{id:first.id,label:'Original HD transfer'}, {id:second.id,label:'Remastered HD transfer'}];
      assert.equal((await post('movies/edition-labels',{labels})).status,200);
      assert.equal((await post('movies/edition-labels',{labels:[{id:first.id,label:'wrong'},{id:'absent',label:'wrong'}]})).status,400);
      await fs.writeFile(added,'second');
      await post('scan');
      const after = await snapshot();
      assert.equal(after.items.find(f=>f.path===added).edition,'Extended 1080p');
      for (const change of labels) {
        const file = after.items.find(f=>f.id === change.id);
        assert.deepEqual(file,{...original.find(f=>f.id === change.id),edition:change.label});
      }
      const shelf = after.customCollections.find(c=>c.name === 'Edition fixture');
      assert.deepEqual(shelf.members,[first.groupId]);
      await fs.writeFile(plain,'replacement with a different size');
      await post('scan');
      assert.equal((await snapshot()).items.find(f=>f.id===first.id).edition,'');
      assert.equal((await post('movies/edition-labels',{labels:[{id:second.id,label:''}]})).status,200);
      assert.equal((await snapshot()).items.find(f=>f.id===second.id).edition,'Extended 1080p');
      await post('collections/delete',{id:shelf.id});
      await fs.unlink(plain);
      await fs.unlink(extended);
      await fs.unlink(added);
      const baseMovie=at('movies/(2001) Fixture.mp4');
      await fs.writeFile(baseMovie,'original');
      await post('scan');
      const originalMovie=(await snapshot()).items.find(f=>f.path===baseMovie);
      const video=await inboxVideo(post,'Fixture.2001.1080p.WEB-DL.DDP5.1.mkv','test download');
      const name='(2001) Fixture [Version 2].mkv';
      const response=await post('import/downloads-transfer',{sourceId:video.sourceId,kind:'movie',folder:'',name,action:'second',replaceId:originalMovie.id});
      assert.equal(response.status,200,await response.text());
      const imported=(await snapshot()).items.find(f=>f.path===at('movies/'+name));
      assert.equal(imported.groupId,originalMovie.groupId);
      assert.equal(imported.edition,'1080p · WEB-DL · DD+ 5.1');
      for(const label of ['My preferred version','']){
        await post('movies/edition-labels',{labels:[{id:imported.id,label}]});
        await post('scan');
        const version=(await snapshot()).items.find(f=>f.id===imported.id);
        assert.equal(version.edition,label||imported.edition);
        assert.equal(version.formatLabel,'1080p · WEB-DL · DD+ 5.1');
      }
      await fs.unlink(imported.path);
      await fs.unlink(baseMovie);
      await post('scan');
    });
    await t.test('second versions follow the selected movie across edited filenames, moves, restarts and rescans',async()=>{
      const post=(route,body={})=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const read=async()=> (await (await fetch(base+'/api/library')).json()).items;
      const original=matchedMovie,similar=at('movies/(2001) North-South.mkv');
      const remake=at('movies/(1988) North South.mkv');
      await fs.mkdir(path.dirname(original));
      for(const file of [original,similar,remake])await fs.writeFile(file,'original');
      await post('scan');
      const before=await read(),selected=before.find(f=>f.path===original);
      assert.equal(selected.title,'North South','cached all-caps match is corrected without a new lookup');
      assert.equal(selected.groupId,scanned.groupId);
      assert.equal(selected.id,scanned.id);
      assert.equal(selected.edition,'Extended');
      const source='North.South.2001.mkv';
      const video=await inboxVideo(post,source,'new version');
      assert.equal(video.duplicates.length,2);
      const choice={sourceId:video.sourceId,action:'second',replaceId:selected.id};
      const suggestion=await (await post('import/suggest',{...choice,kind:'movie',name:source})).json();
      assert.equal(suggestion.folder,'Studio');
      assert.equal(importNames('movie',before)(suggestion.name,'second'),'(2001) North South [Version 2].mkv');
      const name='(2001) North, South [Version 2].mkv';
      const add=replaceId=>post('import/jobs',{requestId:crypto.randomUUID(),kind:'movie',files:[{...choice,replaceId,folder:'Other',name}]});
      for(const invalid of [undefined,before.find(f=>f.path===remake).id]){
        const denied=await add(invalid);
        assert.equal(denied.ok,false);
        assert.match((await denied.json()).error,/choose the existing movie/i);
      }
      assert.equal(await fs.readFile(at('downloads/'+source),'utf8'),'new version');
      const response=await add(selected.id);
      assert.equal(response.status,202,await response.text());
      for(let i=0;i<100;i++){
        const [job]=(await (await fetch(base+'/api/import/jobs')).json()).jobs;
        if(job.status==='completed')break;
        assert.notEqual(job.status,'failed',job.error);
        await sleep(50);
      }
      const check=async folder=>{
        const files=await read(),versions=files.filter(f=>f.groupId===selected.groupId);
        assert.equal(files.length,before.length+1);
        assert.equal(versions.length,2);
        assert.equal(new Set(versions.map(f=>f.id)).size,2);
        assert.ok(versions.every(f=>f.title===selected.title&&f.addedAt===selected.addedAt));
        assert.equal(await fs.readFile(at('movies/'+folder+'/'+name),'utf8'),'new version');
      };
      await check('Other');
      assert.equal(await fs.readFile(original,'utf8'),'original');
      const move=await post('movies/move',{id:selected.groupId,folder:'Together'});
      assert.equal(move.status,200,await move.text());
      await check('Together');
      child.kill();await done;await start();({token}=await(await fetch(base+'/api/session')).json());
      await check('Together');
      await post('scan');
      await check('Together');
      const replacement=await inboxVideo(post,'North.South.2001.mp4','upgraded version');
      const linked=replacement.duplicates.find(f=>f.name===name);
      const newName=name.replace('.mkv','.mp4');
      const replace=await post('import/downloads-transfer',{sourceId:replacement.sourceId,kind:'movie',name:newName,action:'replace',replaceId:linked.id});
      assert.equal(replace.status,200,await replace.text());
      const upgraded=at('movies/Together/'+newName);
      assert.equal((await read()).find(f=>f.path===upgraded).groupId,selected.groupId);
      assert.equal(await fs.readFile(upgraded,'utf8'),'upgraded version');
      for(const file of [similar,remake,upgraded,at('movies/Together/'+path.basename(original))])
        await fs.unlink(file);
      await post('scan');
    });
    await t.test('episode details and frames require a session and an indexed episode',async()=>{
      for(const endpoint of ['series/episodes','series/frame']){
        const url=base+'/api/'+endpoint,body=JSON.stringify({id:'absent',path:'untrusted'});
        assert.equal((await fetch(url,{method:'POST',body})).status,403);
        const headers={Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'};
        assert.equal((await fetch(url,{method:'POST',headers,body})).status,404);
      }
    });
    await t.test('TV Shows can request season dates only for shows in its own library',async()=>{
      const url=base+'/api/series/seasons',headers={Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'};
      const post=tmdbIds=>fetch(url,{method:'POST',headers,body:JSON.stringify({tmdbIds})});
      assert.equal((await fetch(url,{method:'POST',body:'{}'})).status,403);
      for(const bad of [[],[0],['901'],Array(9).fill(901)])assert.equal((await post(bad)).status,400);
      const result=await post([901,910]);assert.equal(result.status,200);assert.deepEqual(await result.json(),{rows:{}},'cached studio credits alone do not make a TV show local');
    });
    await t.test('only manually linked collections gain TMDB discovery and keep their identity on later edits',async()=>{
      const post=(route,body)=>fetch(base+'/api/collections/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const before=(await(await fetch(base+'/api/library')).json()).customCollections;assert.deepEqual(before,[]);
      const created=await(await post('save',{name:'My collection',members:[]})).json(),id=created.collection.id;
      assert.equal((await post('filmography',{id})).status,400);
      assert.equal((await post('save',{id,name:'Failed edit',source:{type:'actor',name:'Example'},members:[]})).status,400);
      const source={type:'studio',name:'Example studio',tmdbId:123};
      const linked=(await(await post('save',{id,name:'My collection',source,members:[]})).json()).collection;
      assert.deepEqual(linked.source,source);assert.equal(linked.id,id);
      assert.deepEqual((await(await post('filmography',{id})).json()).movies.map(m=>m.tmdbId),[901]);
      assert.deepEqual((await(await post('filmography',{id,showMissing:false})).json()).movies,[]);
      assert.equal((await post('filmography',{id,refresh:'yes'})).status,400);
      const legacy=(await(await post('save',{id,name:'New display name',members:[]})).json()).collection;assert.deepEqual(legacy.source,source);
      const actor={type:'actor',tmdbId:123,name:'Fixture actor'};
      const mixed=(await(await post('save',{id,name:'Mixed shelf',sources:[source,actor,source],members:[]})).json()).collection;
      assert.deepEqual(mixed.sources,[source,actor]);assert.deepEqual(mixed.source,source);
      assert.deepEqual((await(await fetch(base+'/api/library')).json()).customCollections.find(c=>c.id===id).sources,[source,actor]);
      assert.deepEqual((await(await post('filmography',{id})).json()).movies.map(m=>m.tmdbId),[901,902]);
      assert.equal((await post('save',{id,name:'Unaware client',source:null,members:[]})).status,400);
      assert.deepEqual((await(await post('save',{id,name:'Old client rename',source,members:[]})).json()).collection.sources,[source,actor]);
      const api=(route,profile,body)=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'X-Lunaflix-Profile':profile,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const tvViewer=(await(await api('profiles/create','main',{name:'TV filter viewer'})).json()).profile.id;
      const second=(await(await post('save',{name:'Studio shelf',sources:[source],members:[]})).json()).collection.id;
      const shelf=async(profile,collection,options={})=>{
        const r=await api('collections/filmography',profile,{id:collection,...options});assert.equal(r.status,200);return r.json();
      };
      const types=async(profile,collection,options)=>(await shelf(profile,collection,options)).shows?.map(s=>s.tmdbId).sort((a,b)=>a-b);
      const prefs=(tv,showMissing=true)=>api('browse-defaults',tvViewer,{views:{},collectionDiscovery:{showMissing,scope:'all',hideUnreleased:true,tv}});
      const oldDB=new DatabaseSync(at('data/library.sqlite')),oldValue=JSON.stringify({[id]:{enabled:true,scope:'all'},[second]:{enabled:false,scope:'scripted'}});
      oldDB.prepare('INSERT INTO kv VALUES(?,?)').run('collectionTVFilters.main',oldValue);oldDB.close();
      assert.equal((await post('save',{id,name:'Old TV save',sources:[{...source,includeTV:1}],members:[]})).status,400);
      const old=(await(await post('save',{id,name:'Existing mixed shelf',sources:[{...source,includeTV:true},actor],members:[]})).json()).collection;
      assert.deepEqual(old.sources,[source,actor]);assert.ok(!('tvFilter' in old));
      assert.equal(await types('main',id),undefined);assert.equal(await types('main',second),undefined);
      assert.equal((await post('tv-filter',{id,filter:{enabled:true,scope:'all'}})).status,410);
      assert.equal((await post('filmography',{id,tvFilter:{enabled:1,scope:'all'}})).status,400);
      assert.equal((await prefs({enabled:true,scope:'unknown'})).status,400);
      assert.equal((await prefs({enabled:true,scope:'noTalk'})).status,200);
      assert.deepEqual(await types(tvViewer,id),[901,911]);assert.deepEqual(await types(tvViewer,second),[901]);
      assert.deepEqual(await types(tvViewer,id,{tvFilter:{enabled:true,scope:'all'}}),[901,910,911]);
      assert.equal(await types(tvViewer,id,{tvFilter:{enabled:false,scope:'all'}}),undefined);
      assert.deepEqual(await types(tvViewer,id),[901,911]);assert.equal(await types('main',id),undefined);
      await prefs({enabled:true,scope:'all'},false);assert.deepEqual(await types(tvViewer,id),[]);assert.deepEqual((await shelf(tvViewer,id)).movies,[]);
      await prefs({enabled:true,scope:'all'});await post('save',{id,name:'Renamed',sources:[actor,source],members:[]});
      child.kill();await done;await start();({token}=await(await fetch(base+'/api/session')).json());
      const data=await(await fetch(base+'/api/library',{headers:{'X-Lunaflix-Profile':tvViewer}})).json();
      assert.deepEqual(data.browseDefaults.collectionDiscovery.tv,{enabled:true,scope:'all'});
      const saved=data.customCollections.find(c=>c.id===id);assert.deepEqual(saved.sources,[actor,source]);
      assert.ok(data.customCollections.every(c=>!('tvFilter' in c)&&!('tvFilterChanged' in c)));
      assert.deepEqual(await types(tvViewer,id),[901,910,911]);assert.deepEqual(await types(tvViewer,second),[901,910]);
      assert.equal(await types('main',id),undefined);
      const preserved=new DatabaseSync(at('data/library.sqlite'));assert.equal(preserved.prepare('SELECT value FROM kv WHERE key=?').get('collectionTVFilters.main').value,oldValue);preserved.close();
      assert.equal((await post('delete',{id:second})).status,200);
      const directors=tmdbId=>fetch(base+'/api/movies/credit-directors',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify({tmdbId})});
      assert.deepEqual(await(await directors(901)).json(),{directors:['Fixture director']});
      assert.equal((await directors(-1)).status,400);
      assert.equal((await post('save',{id,name:'Single again',sources:[source],members:[]})).status,200);
      const reverted=(await(await post('save',{id,name:'Manual again',members:[],source:null})).json()).collection;assert.equal(reverted.source,undefined);
      assert.equal((await post('delete',{id})).status,200);
    });
    await t.test('hidden suggestions survive restart and cache replacement, isolated by viewer, collection and media',async()=>{
      const api=(route,body,profile='main')=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'X-Lunaflix-Profile':profile,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const hidden=async(profile='main')=>(await(await fetch(base+'/api/library',{headers:{'X-Lunaflix-Profile':profile}})).json()).hiddenCollectionTitles;
      const source={type:'studio',tmdbId:123,name:'Example studio'};
      const create=async(name,sources)=>(await(await api('collections/save',{name,sources,members:[]})).json()).collection.id;
      const a=await create('Hidden fixture A',[source]),b=await create('Hidden fixture B',[source]),custom=await create('Manual fixture',[]);
      const friend=(await(await api('profiles/create',{name:'Hidden viewer'})).json()).profile.id;
      const change=(args={},profile)=>api('collections/hidden',{id:a,tmdbId:901,media:'movie',hidden:true,...args},profile);
      const results=async(id,profile='main',options={})=>{
        const r=await api('collections/filmography',{id,scope:'all',showMissing:true,tvFilter:{enabled:true,scope:'all'},...options},profile);assert.equal(r.status,200);
        const shelf=await r.json();return [shelf.movies,shelf.shows].map(list=>list.map(t=>t.tmdbId));
      };
      assert.equal((await fetch(base+'/api/collections/hidden',{method:'POST',body:'{}'})).status,403);
      for(const bad of [{media:'series'},{tmdbId:'901'},{tmdbId:0},{tmdbId:1.5},{hidden:'true'},{id:custom}])assert.equal((await change(bad)).status,400);
      assert.equal((await change({id:'deleted'})).status,404);
      assert.equal((await api('collections/filmography',{id:a,showHidden:'yes'})).status,400);
      assert.deepEqual(await results(a),[[901],[901,910]]);
      assert.equal((await change()).status,200);assert.equal((await change()).status,200);
      assert.deepEqual(await hidden(),{[a]:['movie:901']});assert.deepEqual(await hidden(friend),{});
      assert.deepEqual(await results(a),[[],[901,910]]);
      assert.deepEqual(await results(a,'main',{showHidden:true}),[[901],[901,910]]);
      for(const pair of [[b,'main'],[a,friend]])assert.deepEqual(await results(...pair),[[901],[901,910]]);
      await change({media:'tv'});await change({media:'tv'},friend);
      assert.deepEqual(await results(a),[[],[910]]);
      await api('collections/save',{id:a,name:'Renamed hidden fixture',members:[]});
      child.kill();await done;
      const cache=new DatabaseSync(at('data/library.sqlite'));
      const feeds=['collectionFilmography.studio.123','collectionTV.studio.123'];
      const prior=feeds.map(k=>JSON.parse(cache.prepare('SELECT value FROM kv WHERE key=?').get(k).value));
      for(const k of feeds)cache.prepare('DELETE FROM kv WHERE key=?').run(k);
      cache.close();await start();({token}=await(await fetch(base+'/api/session')).json());
      assert.deepEqual(await hidden(),{[a]:['movie:901','tv:901']});
      const rebuilt=new DatabaseSync(at('data/library.sqlite'));
      for(const [i,k] of feeds.entries()){
        const value=prior[i];value.saved=Date.now();(value.films||value.shows)[0].title='Renamed by TMDB';
        rebuilt.prepare('INSERT INTO kv VALUES(?,?)').run(k,JSON.stringify(value));
      }
      rebuilt.close();
      assert.deepEqual(await results(a),[[],[910]]);
      assert.deepEqual(await results(a,'main',{showHidden:true}),[[901],[901,910]]);
      assert.deepEqual(await results(a,friend),[[901],[910]]);
      await change({hidden:false});await change({hidden:false});
      assert.deepEqual(await results(a),[[901],[910]]);
      assert.deepEqual(await hidden(),{[a]:['tv:901']});
      await api('collections/delete',{id:a});assert.deepEqual(await hidden(),{});assert.deepEqual(await hidden(friend),{});
      for(const id of [b,custom])await api('collections/delete',{id});
    });
    await t.test('TMDB picks stay in custom collections across legacy saves and restarts; omitted picks are preserved and removals are explicit',async()=>{
      const api=(route,body)=>fetch(base+'/api/collections/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const name='TMDB pick fixture',id='pick-fixture',film={tmdbId:901,title:'Offline movie',originalTitle:'Offline movie',releaseDate:'2005-03-02',overview:'',poster:null,backdrop:null,feature:true,saved:Date.now()};
      const show={tmdbId:901,media:'tv',title:'Offline series',releaseDate:'2021-02-11',saved:Date.now()};
      const write=new DatabaseSync(at('data/library.sqlite')),q=write.prepare('SELECT value FROM kv WHERE key=?').get('customCollections');
      write.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run('customCollections',JSON.stringify([...(q?JSON.parse(q.value):[]),{id,name,members:[],tmdbMovies:[film],tmdbShows:[show]}]));write.close();
      assert.equal((await api('movie-search',{query:' '})).status,400);
      assert.equal((await api('tv-search',{query:' '})).status,400);
      const create=await(await api('save',{name:'Another pick',members:[],tmdbMovieIds:[901,901]})).json();assert.deepEqual(create.collection.tmdbMovies,[film]);
      const mixed=await(await api('save',{...create.collection,tmdbShowIds:[901,901],previousTmdbShowIds:[]})).json();
      assert.deepEqual(mixed.collection.tmdbShows,[show]);assert.deepEqual(mixed.collection.tmdbMovies,[film]);
      assert.equal((await api('save',{id,name,members:[],tmdbMovieIds:['invalid']})).status,400);
      assert.equal((await api('save',{id,name,members:[],tmdbShowIds:['901']})).status,400);
      const opts={id,showMissing:true,scope:'features'};assert.equal((await(await api('filmography',opts)).json()).movies[0].tmdbId,901);
      assert.equal((await api('hidden',{id,media:'movie',tmdbId:901,hidden:true})).status,200);
      assert.deepEqual((await(await api('filmography',opts)).json()).movies,[]);
      await api('save',{id,name:'Renamed picked movie collection',members:[]});
      child.kill();await done;await start();({token}=await(await fetch(base+'/api/session')).json());
      assert.deepEqual((await(await api('filmography',{...opts,showHidden:true})).json()).movies,[film]);
      assert.deepEqual((await(await api('filmography',opts)).json()).shows,[show]);
      assert.equal((await api('hidden',{id,media:'tv',tmdbId:901,hidden:true})).status,200);
      assert.deepEqual((await(await api('filmography',opts)).json()).shows,[]);
      assert.equal((await api('save',{id,name,members:[],tmdbShowIds:[],previousTmdbShowIds:[]})).status,409);
      assert.equal((await api('save',{id,name,members:[],tmdbMovieIds:[],previousTmdbMovieIds:[777]})).status,409);
      const removed=await(await api('save',{id,name,members:[],tmdbMovieIds:[],previousTmdbMovieIds:[901]})).json();assert.ok(!removed.collection.tmdbMovies);
      assert.deepEqual(removed.collection.tmdbShows,[show]);
      assert.deepEqual((await(await api('filmography',{...opts,showHidden:true})).json()).shows,[show]);
      const cleared=await(await api('save',{id,name,members:[],tmdbShowIds:[],previousTmdbShowIds:[901]})).json();
      assert.ok(!cleared.collection.tmdbShows);
      await api('delete',{id});await api('delete',{id:create.collection.id});
    });
    await t.test('shelf favorites persist per profile, honor collection renames and disappear on deletion',async()=>{
      const api=(route,id,body)=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'X-Lunaflix-Profile':id,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const read=async id=>(await(await fetch(base+'/api/library',{headers:{'X-Lunaflix-Profile':id}})).json()).favorites;
      const friend=(await(await api('profiles/create','main',{name:'Favorites viewer'})).json()).profile.id;
      const c=(await(await api('collections/save','main',{name:'Favorites fixture',members:[]})).json()).collection;
      const body={type:'collection',id:c.id,starred:true};
      assert.deepEqual(await read('main'),[]);assert.deepEqual(await read(friend),[]);
      assert.equal((await fetch(base+'/api/favorites',{method:'POST',body:JSON.stringify(body)})).status,403);
      assert.equal((await api('favorites','main',{...body,id:'never existed'})).status,404);
      assert.equal((await api('favorites','main',{...body,starred:1})).status,400);
      assert.equal((await api('favorites','main',body)).status,200);await api('favorites','main',body);
      assert.deepEqual(await read('main'),[{type:'collection',id:c.id,name:c.name}]);assert.deepEqual(await read(friend),[]);
      await api('favorites',friend,body);await api('favorites','main',{...body,starred:false});assert.equal((await read(friend)).length,1);assert.deepEqual(await read('main'),[]);
      await api('collections/save','main',{id:c.id,name:'Renamed favorites fixture',members:[]});
      child.kill();await done;await start();({token}=await(await fetch(base+'/api/session')).json());
      const library=await(await fetch(base+'/api/library',{headers:{'X-Lunaflix-Profile':friend}})).json();
      assert.equal(library.favorites[0].id,library.customCollections.find(x=>x.name==='Renamed favorites fixture').id);
      await api('favorites','main',body);await api('collections/delete','main',{id:c.id});
      assert.deepEqual(await read(friend),[]);assert.deepEqual(await read('main'),[]);
      await fs.mkdir(at('movies/Favorites director'));const film=at('movies/Favorites director/(2001) A film.mkv');await fs.writeFile(film,'fixture');
      await api('scan','main',{});
      const director={type:'director',id:'shelf:Favorites director',starred:true};
      const item=(await (await fetch(base+'/api/library')).json()).items.find(f=>f.collection==='Favorites director');
      const title={type:'title',id:item.groupId,starred:true};
      assert.equal((await api('favorites','main',{...title,id:item.id})).status,404);
      assert.equal((await api('favorites','main',title)).status,200);
      await api('favorites','main',title);
      assert.deepEqual(await read('main'),[{type:'title',id:item.groupId,name:item.title}]);
      assert.deepEqual(await read(friend),[]);
      await api('favorites','main',{...title,starred:false});
      assert.equal((await api('favorites','main',director)).status,200);
      assert.deepEqual(await read('main'),[{type:'director',id:director.id,name:'Favorites director'}]);assert.deepEqual(await read(friend),[]);
      await fs.unlink(film);await api('scan','main',{});
      assert.equal((await api('favorites',friend,director)).status,404);
      await api('favorites','main',{...director,starred:false});assert.deepEqual(await read('main'),[]);
    });
    await t.test('playback refresh and the library both drop a movie marked watched',async()=>{
      const post=(route,body={})=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const read=async route=>(await fetch(base+'/api/'+route)).json();
      const file=at('movies/(1999) Watchlist fixture.mkv');
      await fs.writeFile(file,'fixture');
      await post('scan');
      const {groupId:id}=(await read('library')).items.find(f=>f.path===file);
      const [entry]=await (await post('insights/watchlist',{id})).json();
      assert.deepEqual((await read('progress')).watchlistKeys,[entry.key]);
      assert.equal((await post('state',{id,watched:true})).status,200);
      assert.deepEqual((await read('progress')).watchlistKeys,[]);
      assert.deepEqual((await read('library')).experience.watchlist,[]);
      await fs.unlink(file);
      await post('scan');
    });
    await t.test('automatic episode marking is opt-in, per profile and persistent',async()=>{
      const headers=id=>({Origin:base,'X-Reelroom-Token':token,'X-Lunaflix-Profile':id,'Content-Type':'application/json'});
      const read=async id=>(await (await fetch(base+'/api/library',{headers:headers(id)})).json()).autoMarkEpisodes;
      const post=(route,id,body)=>fetch(base+'/api/'+route,{method:'POST',headers:headers(id),body:JSON.stringify(body)});
      const friend=(await(await post('profiles/create','main',{name:'Episode viewer'})).json()).profile.id;
      const save=enabled=>post('progress/auto-mark-episodes',friend,{enabled});
      assert.equal(await read('main'),false);assert.equal(await read(friend),false);
      for(const bad of [null,'true',1,undefined])assert.equal((await save(bad)).status,400);
      assert.deepEqual(await (await save(true)).json(),{enabled:true});
      child.kill();await done;await start();({token}=await(await fetch(base+'/api/session')).json());
      assert.equal(await read('main'),false);assert.equal(await read(friend),true);
      assert.equal((await save(false)).status,200);assert.equal(await read(friend),false);
    });
    await t.test('catalogue defaults are validated, saved per viewer and restored after restart',async()=>{
      const defaults={status:'unwatched',sort:'oldest',showSingleMovieDirectors:false};
      const allViews=({status,sort,showSingleMovieDirectors,showMissingDirectorMovies=false,directorDiscoveryScope='features',hideUnreleasedDirectorMovies=true})=>({
        watchlistFilter:'all',filmography:{tab:'highlights',media:'',status:'',highlightsSort:'prominence',allSort:'newest',owned:false,released:false,features:false,roles:false},
        continueWatching:{kind:'all',sort:'recent'},directorSort:'name',collectionSort:'name',status,sort,showSingleMovieDirectors,showMissingDirectorMovies,directorDiscoveryScope,hideUnreleasedDirectorMovies,views:Object.fromEntries(['titles','directors','series','collections'].map(k=>[k,{status,sort}]))});
      const read=async id=>(await (await fetch(base+'/api/library',{headers:{'X-Lunaflix-Profile':id}})).json()).browseDefaults;
      const post=(route,id,body)=>fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'X-Lunaflix-Profile':id,'Content-Type':'application/json'},body:JSON.stringify(body)});
      assert.deepEqual(library.browseDefaults,allViews(defaults));
      const friend=(await (await post('profiles/create','main',{name:'Second viewer'})).json()).profile.id;
      const a={status:'',sort:'newest',showSingleMovieDirectors:true,showMissingDirectorMovies:true,directorDiscoveryScope:'all',hideUnreleasedDirectorMovies:false},b={status:'watched',sort:'title',showSingleMovieDirectors:false};
      assert.deepEqual(await (await post('browse-defaults','main',a)).json(),allViews(a));
      assert.deepEqual(await read(friend),allViews(defaults));
      assert.deepEqual(await (await post('browse-defaults','main',{status:a.status,sort:a.sort})).json(),allViews(a),'an older client preserves the director setting');
      assert.deepEqual(await (await post('browse-defaults',friend,b)).json(),allViews(b));
      const expected=allViews(a);
      const shelves={filmography:{...expected.filmography,tab:'all',media:'movie',allSort:'shortest',released:true,features:true},watchlistFilter:'available'};
      Object.assign(expected,shelves);
      assert.deepEqual(await(await post('browse-defaults','main',{views:{},...shelves})).json(),expected);
      for(const invalid of [{filmography:{...shelves.filmography,media:'tv'}},{watchlistFilter:'invalid'}])
        assert.equal((await post('browse-defaults','main',{views:{},...invalid})).status,400);
      assert.equal((await post('browse-defaults','main',{views:{},showMissingDirectorMovies:'true'})).status,400);
      assert.equal((await post('directors/filmography','main',{shelf:'Unknown shelf'})).status,400);
      assert.equal((await post('browse-defaults','main',{views:{},directorDiscoveryScope:'guess'})).status,400);
      assert.equal((await post('browse-defaults','main',{views:{},hideUnreleasedDirectorMovies:'false'})).status,400);
      for(const body of [{scope:'guess'},{refresh:'false'},{releasedOnly:'true'}])assert.equal((await post('directors/filmography','main',{shelf:'Director',...body})).status,400);
      const changes={directors:{status:'watched',sort:'oldest'},series:{status:'unwatched',sort:'title'}};
      Object.assign(expected.views,changes);
      assert.deepEqual(await (await post('browse-defaults','main',{views:changes})).json(),expected);
      expected.continueWatching={kind:'movie',sort:'remaining'};
      assert.deepEqual(await (await post('browse-defaults','main',{views:{},continueWatching:expected.continueWatching})).json(),expected);
      for(const bad of [{kind:'episode',sort:'recent'},{kind:'movie',sort:'random'},null])
        assert.equal((await post('browse-defaults','main',{views:{},continueWatching:bad})).status,400);
      const collection={status:'',sort:'oldest'};expected.views.collections=collection;
      assert.deepEqual(await (await post('browse-defaults','main',{views:{collections:collection}})).json(),expected);
      Object.assign(expected,{status:'unwatched',sort:'newest'});expected.views.titles={status:'unwatched',sort:'newest'};
      assert.deepEqual(await (await post('browse-defaults','main',expected.views.titles)).json(),expected,'an old client cannot overwrite the other views');
      const randomViews={titles:{status:'',sort:'random'},series:{status:'watched',sort:'random'},directors:{status:'unwatched',sort:'random'},collections:{status:'',sort:'random'}};
      Object.assign(expected.views,randomViews);
      const orders={directorSort:'mostMovies',collectionSort:'fewestTitles'};
      Object.assign(expected,randomViews.titles,orders);
      assert.deepEqual(await (await post('browse-defaults','main',{views:randomViews,...orders})).json(),expected);
      assert.deepEqual(await (await post('browse-defaults','main',{views:{}})).json(),expected,'older clients preserve both shelf orders');
      for(const bad of [{directorSort:'oldest'},{directorSort:null},{collectionSort:'mostMovies'},{collectionSort:null},{views:{collections:{status:'',sort:'longest'}}}])
        assert.equal((await post('browse-defaults','main',{views:{},...bad})).status,400);
      for(const invalid of [null,{}, {status:'any',sort:'title'},{status:'watched',sort:'random'},{...a,showSingleMovieDirectors:'false'},{views:null},{views:[]},{views:{home:b}},{views:{titles:{sort:'title'}}},{views:{directors:changes.directors,series:{status:'',sort:'bad'}}}]){
        assert.equal((await post('browse-defaults','main',invalid)).status,400);
      }
      child.kill();await done;await start();
      assert.deepEqual(await read('main'),expected);assert.deepEqual(await read(friend),allViews(b));
    });
    await t.test('title searches reach Brave individually or as three tabs in one launch',{skip:process.platform!=='win32'},async()=>{
      child.kill();await done;
      const app=at('browser-test'),bravePath=path.join('BraveSoftware','Brave-Browser','Application','brave.exe'),userBrave=at(bravePath);
      await fs.mkdir(app);await fs.mkdir(path.dirname(userBrave),{recursive:true});await fs.writeFile(userBrave,'');
      for(const name of await fs.readdir(source)){
        if(name.endsWith('.mjs')||name==='version.txt')await fs.copyFile(path.join(source,name),path.join(app,name));
      }
      await fs.cp(path.join(source,'public'),path.join(app,'public'),{recursive:true});
      // Exercise the real Windows helper up to process creation, without launching a browser or contacting a site.
      await fs.copyFile(path.join(source,'Open-Brave.ps1'),path.join(app,'Check-Brave.ps1'));
      await fs.writeFile(path.join(app,'Open-Brave.ps1'),[
        'param([string]$Browser,[string]$Url,[string]$SecondUrl,[string]$ThirdUrl)',"$ErrorActionPreference='Stop'",
        "$info = & (Join-Path $PSScriptRoot 'Check-Brave.ps1') @PSBoundParameters -ValidateOnly",
        'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
        "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'launch.json'),[string]$info)"
      ].join('\n'));
      await start(app);
      const {token}=await(await fetch(base+'/api/session')).json();
      const open=body=>fetch(base+'/api/open-external',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});
      for(const url of [
        filmSearchURL('The Prestige','2006'),filmSearchURL('Café & Co. #2',null),
        'https://1337x.to/search/the+keep+1983/1/','https://1337x.to/search/test+show+s02/1/',
        'https://1337x.to/search/caf%C3%A9+%26+co.+%232%2F4%2B1%3F/1/',
        'https://ext.to/browse/?q=digger+2026','https://ext.to/browse/?q=test+show+s02',
        'https://ext.to/browse/?q=caf%C3%A9+%26+co.+%232%2F4%2B1%3F',
        'https://letterboxd.com/films/','https://www.themoviedb.org/movie/1124'
      ]){
        const response=await open({url});assert.equal(response.status,200,await response.text());
        const invocation=JSON.parse(await fs.readFile(path.join(app,'launch.json'),'utf8'));
        assert.ok(invocation.Browser.endsWith(path.sep+bravePath));assert.ok((await fs.stat(invocation.Browser)).isFile());
        assert.equal(invocation.Arguments,'"'+url+'"');
      }
      for(const [searchAll,term] of [['Digger 2026','digger+2026'],['Test Show S02','test+show+s02'],['Café & Co. #2/4+1?','caf%C3%A9+%26+co.+%232%2F4%2B1%3F']]){
        const response=await open({searchAll});assert.equal(response.status,200,await response.text());
        const invocation=JSON.parse(await fs.readFile(path.join(app,'launch.json'),'utf8'));
        const urls=[filmSearchURL(searchAll),'https://1337x.to/search/'+term+'/1/','https://ext.to/browse/?q='+term];
        assert.equal(invocation.Arguments,urls.map(url=>'"'+url+'"').join(' '));
      }
      for(const body of [{searchAll:''},{searchAll:'   '},{searchAll:['https://example.org/']},{searchAll:'Test',url:'https://letterboxd.com/'}]){
        assert.equal((await open(body)).status,400);
      }
      for(const url of [
        'not a URL','https://example.org/','https://thepiratebay.org/','https://thepiratebay.org/search.php?q=+++',
        'https://1337x.to/','https://1337x.to/search/++%20/1/','https://1337x.to/search/extra/path/1/',
        'https://1337x.to/search/test/1/?redirect=elsewhere','https://1337x.to/search/%ZZ/1/',
        'http://1337x.to/search/test/1/','https://1337x.to.example.org/search/test/1/',
        'https://ext.to/','https://ext.to/browse/','https://ext.to/browse/?q=+%20','https://ext.to/other/?q=test',
        'https://ext.to/browse/?q=test&redirect=elsewhere','https://ext.to/browse/?q=test#other',
        'http://ext.to/browse/?q=test','https://ext.to.example.org/browse/?q=test'
      ]){
        assert.equal((await open({url})).status,400,url);
      }
    });
    await t.test('deletion persists, preserves remaining avatars and protects the last viewer',async()=>{
      const {token}=await(await fetch(base+'/api/session')).json();
      const remove=id=>fetch(base+'/api/profiles/delete',{method:'POST',headers:{Origin:base,'X-Reelroom-Token':token,'Content-Type':'application/json'},body:JSON.stringify({id})});
      const list=async()=>(await(await fetch(base+'/api/profiles')).json()).profiles;
      const people=await list(),last=people.at(-1);
      assert.ok(people.length>1);
      assert.equal((await remove()).status,400);
      for(const p of people.slice(0,-1))assert.equal((await remove(p.id)).status,200);
      assert.equal((await remove('main')).status,400);
      assert.equal((await remove(last.id)).status,400);
      child.kill();await done;await start();
      assert.deepEqual(await list(),[last]);
      assert.equal((await(await fetch(base+'/api/library')).json()).profile.id,last.id);
    });
  } finally {
    if(child&&child.exitCode===null){child.kill();await done;}
    const resolved=await fs.realpath(dir);
    if(path.dirname(resolved)!==temp||!/^lunaflix-server-[a-zA-Z0-9]+$/.test(path.basename(resolved)))throw Error('Unexpected fixture directory.');
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:3});
  }
});
