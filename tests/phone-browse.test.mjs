import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createPhoneServer,phoneBrowse} from '../app/phone.mjs';
import {Profiles} from '../app/profiles.mjs';
import {favoriteCatalog,updateFavorites} from '../app/public/favorites.js';
import {browseControls,filterLibrary,initialFilters,isWatched,phoneLibrary,playbackTarget,rememberedFilters,savedEntry} from '../app/public/phone-library.js';

const movie={kind:'movie',groupId:'film',title:'The Winter',year:2000,collection:'Winter',path:'C:/private/movie.mp4',playable:true,addedAt:15};
const episode={kind:'series',groupId:'show',title:'The North',season:1,playable:true,path:'C:/private/show.mp4'};
const files=[
 {...movie,id:'a'.repeat(24),duration:5400},
 {...movie,id:'b'.repeat(24),duration:8000,edition:'Extended'},
 {...movie,id:'c'.repeat(24),groupId:'film2',title:'Delta',year:2010,duration:5100,addedAt:100,poster:'cover'},
 {...movie,id:'d'.repeat(24),groupId:'film3',title:'Charade',year:1990,collection:'Jones',addedAt:4},
 {...episode,id:'e'.repeat(24),episode:2,season:2,addedAt:80},
 {...episode,id:'f'.repeat(24),episode:1,addedAt:1},
];
const art={film:{releaseDate:'1999-12-31'},show:{releaseDate:'2020-02-12',overview:'A series.'}};
const person={name:'Chloé Winter',shelf:'Winter',key:'person:42'};
const credits={film:[person],film2:[person]};
const collections=[
 {id:'pair',name:'Double bill',members:['film','film','show','lost'],sources:[{private:'never send'}]},
 {id:'solo',name:'Solo',members:['film3']}
];
const browse=phoneBrowse(files,art,credits,{},collections);
const library=phoneLibrary(files,browse);
const history={
 states:{[files[0].id]:{watched:true},[files[1].id]:{watched:true},[files[5].id]:{watched:true}},
 positions:{[files[5].id]:{rank:0,completed:true},[files[2].id]:{rank:1,inProgress:true,position:300,duration:5100}},
 favorites:[{type:'title',id:'film'},{type:'director',id:'shelf:Winter',name:'Winter'},{type:'collection',id:'pair'}]
};
const query=(view,patch={},query='',shelf,ranks)=>filterLibrary(library,history,{view,shelf,query,filters:{...initialFilters(view),...patch}},ranks);
const ids=titles=>titles.map(g=>g.id);

test('phone uses the family name on director cards for both sort directions',()=>{
 const name='Winter An',other='Dee Jones';
 const data=phoneBrowse(files,art,{film:[{name,shelf:name,key:'person:1'}],film2:[{name:other,shelf:other,key:'person:2'}]},{},[]);
 const mobile=phoneLibrary(files,{...data,directorFamilies:{[name]:'Winter'}});
 const shelves=sort=>ids(filterLibrary(mobile,history,{view:'director',filters:{...initialFilters('director'),singles:true,sort}}).shelves);
 assert.deepEqual(shelves('name'),['person:2','shelf:Jones','person:1']);
 assert.deepEqual(shelves('nameDesc'),['person:1','shelf:Jones','person:2']);
});

test('phone collection tabs support mixed and legacy links without exposing source records',()=>{
 const actor={type:'actor',name:'Private actor',tmdbId:12},studio={type:'studio',name:'Private studio',tmdbId:34};
 const data=phoneBrowse(files,art,credits,{},[
  {...collections[0],sources:[actor,studio,actor]},collections[1],
  {id:'old',name:'Legacy',members:[],source:actor}
 ]);
 assert.doesNotMatch(JSON.stringify(data),/Private|tmdbId|sources/);
 const catalogue=phoneLibrary(files,data);
 const shelves=(source,status='')=>ids(filterLibrary(catalogue,history,{view:'collection',filters:{...initialFilters('collection'),source,status}}).shelves);
 assert.deepEqual(shelves(''),['pair','old','solo']);
 assert.deepEqual(shelves('actor'),['pair','old']);
 assert.deepEqual(shelves('studio'),['pair']);
 assert.deepEqual(shelves('actor','watched'),['pair']);
});

test('phone shelves share desktop identities, group editions and expose only owned members',()=>{
 assert.equal(library.groups.length,4);
 assert.deepEqual(library.byId.get('show').files.map(f=>f.season),[1,2]);
 assert.equal(library.byId.get('film').year,'1999');
 assert.equal(library.byId.get('show').year,'2020');
 assert.deepEqual(query('director').shelves.map(s=>[s.id,s.count]),[['person:42',2]]);
 assert.deepEqual(ids(query('director',{singles:true,sort:'fewestTitles'}).shelves),['shelf:Jones','person:42']);
 const [pair,solo]=query('collection',{sort:'mostTitles'}).shelves;
 assert.deepEqual([pair.count,solo.count],[2,1]);
 assert.deepEqual(ids(query('shelf',{status:'unwatched'},'',pair).titles),['show']);
 assert.deepEqual(ids(query('collection',{status:'watched'}).shelves),['pair']);
 assert.equal(JSON.stringify(browse).includes('private'),false);
});

test('phone Highlights orders titles inside directors and collections, including TV-only filters',()=>{
 const data=phoneBrowse(files,{film:{voteCount:50},film2:{voteCount:1},show:{voteCount:2}},credits,{},collections);
 const mobile=phoneLibrary(files,data);
 const filters=rememberedFilters('shelf',{sort:'highlights'});
 assert.equal(filters.sort,'highlights');
 for(const view of ['movie','series','director','collection','favorites'])assert.equal(browseControls(view).sorts.highlights,undefined);
 const selection=id=>{
  const shelf=mobile.shelves.find(s=>s.id===id);
  assert.equal(browseControls('shelf','',shelf).sorts.highlights,'Highlights');
  return ids(filterLibrary(mobile,history,{view:'shelf',shelf,filters}).titles);
 };
 assert.deepEqual(selection('person:42'),['film','film2']);
 assert.deepEqual(selection('pair'),['film','show']);
 assert.equal(browseControls('shelf','series',mobile.shelves.find(s=>s.id==='pair')).sorts.highlights,'Highlights');
});

test('mobile search combines accents, dates, shelves and viewer-specific filters',()=>{
 assert.deepEqual(ids(query('search',{},'chloe').titles),['film2','film']);
 assert.deepEqual(ids(query('search',{},'Double bill').titles),['show','film']);
 assert.deepEqual(ids(query('search',{},'Double bill').shelves),['pair']);
 assert.deepEqual(ids(query('movie',{director:'person:42',collection:'pair',missing:true,starred:true,year:'1999',status:'watched'}).titles),['film']);
 assert.deepEqual(ids(query('all',{status:'progress'}).titles),['film2']);
 assert.deepEqual(ids(query('all',{status:'unwatched',kind:'series'}).titles),['show']);
 assert.deepEqual(ids(query('series',{status:'watched'}).titles),[]);
 assert.deepEqual(ids(query('movie',{missing:true,status:'unwatched'}).titles),['film3']);
 assert.equal(isWatched(library.byId.get('film'),{}),false);
 assert.equal(isWatched(library.byId.get('film'),history),true);
});

test('runtime ranges consider alternate editions and release, runtime, addition and shuffle sorts are stable',()=>{
 for(const [length,id] of [['short','film2'],['medium','film'],['long','film']]){
  assert.deepEqual(ids(query('all',{length}).titles),[id]);
 }
 assert.deepEqual(ids(query('movie',{sort:'longest'}).titles),['film','film2','film3']);
 assert.deepEqual(ids(query('all',{sort:'newest'}).titles),['show','film2','film','film3']);
 const ranks=new Map();
 const random=()=>ids(query('movie',{sort:'random'},'',null,ranks).titles);
 const first=random();
 assert.deepEqual(ids(query('movie',{sort:'random',status:'unwatched'},'',null,ranks).titles),first.filter(id=>id!=='film'));
 assert.deepEqual(random(),first);
});

test('phone Recently Added mixes movies and shows by latest episode and supports type filters and search',()=>{
 assert.deepEqual(ids(query('recent').titles),['film2','show','film','film3']);
 assert.deepEqual(ids(query('recent',{kind:'movie'}).titles),['film2','film','film3']);
 assert.deepEqual(ids(query('recent',{kind:'series'}).titles),['show']);
 assert.deepEqual(ids(query('recent',{},'north').titles),['show']);
 const {fields,sorts}=browseControls('recent','series');
 assert.ok(fields.kind);
 assert.ok(sorts.lastAdded);
 assert.equal(fields.length,false);
});

test('favorite shelves do not save every movie and legacy folder favorites can be removed',()=>{
 const saved=query('favorites');
 assert.deepEqual(ids(saved.titles),['film']);
 assert.deepEqual(ids(saved.shelves),['pair','person:42']);
 assert.equal(savedEntry(saved.shelves[1],history).id,'shelf:Winter');
 assert.equal(savedEntry(saved.shelves[1],{}),undefined);
 assert.deepEqual(ids(query('favorites',{kind:'series'}).shelves),[]);
 assert.deepEqual(ids(query('favorites',{kind:'director'}).shelves),['person:42']);
 assert.deepEqual(ids(query('favorites',{kind:'collection'}).titles),[]);
 assert.deepEqual(ids(query('favorites',{kind:'collection'}).shelves),['pair']);
 assert.deepEqual(ids(query('favorites',{sort:'nameDesc'}).shelves),['person:42','pair']);
 const ranks=new Map([['pair',.8],['person:42',.3]]);
 assert.deepEqual(ids(query('favorites',{sort:'random'},'',null,ranks).shelves),['person:42','pair']);
});

test('Favorites and Continue Watching ignore legacy watch filters in the library and on Home',()=>{
 for(const status of ['watched','unwatched','progress']){
  for(const view of ['favorites','continue']){
   assert.equal(browseControls(view).fields.status,false);
   assert.equal(rememberedFilters(view,{status}).status,'');
   assert.deepEqual(query(view,{status}),query(view));
  }
  assert.equal(rememberedFilters('movie',{status}).status,status);
 }
 assert.equal(browseControls('favorites').tab,null);
 assert.equal(browseControls('continue').tab,'kind');
 assert.equal(browseControls('director').tab,null);
 assert.equal(browseControls('shelf').tab,'status');
 assert.equal(rememberedFilters('favorites',{status:'progress',sort:'nameDesc'}).sort,'nameDesc');
 const resume=rememberedFilters('continue',{status:'watched',sort:'remaining',kind:'series'});
 assert.equal(resume.sort,'remaining');
 assert.deepEqual(ids(query('continue',resume).titles),['show']);
});

test('phone controls and results drop incompatible movie filters for shows and favorite shortcuts',()=>{
 for(const view of ['all','search','shelf','series']){
  const {fields,sorts}=browseControls(view,'series');
  assert.equal(fields.length,false);
  assert.equal(fields.director,false);
  assert.deepEqual(Object.keys(sorts),['title','newest','oldest','random']);
  assert.deepEqual(ids(query(view,{kind:'series',length:'short',director:'person:42',sort:'shortest'}).titles),['show']);
 }
 assert.ok(browseControls('movie').sorts.longest);
 for(const [kind,id] of [['director','person:42'],['collection','pair']]){
  const {fields}=browseControls('favorites',kind);
  for(const key of ['director','collection','year','length','missing','starred'])assert.equal(fields[key],false);
  assert.deepEqual(ids(query('favorites',{kind,length:'long',year:'1984',missing:true}).shelves),[id]);
 }
});

test('continue cards and play targets resume the correct file and advance across seasons',()=>{
 assert.deepEqual(ids(query('continue').titles),['show','film2']);
 assert.deepEqual(ids(query('continue',{sort:'remaining'}).titles),['film2','show']);
 assert.deepEqual(ids(query('continue',{kind:'movie'}).titles),['film2']);
 assert.equal(playbackTarget(library.byId.get('show'),history).file.id,files[4].id);
 assert.equal(playbackTarget(library.byId.get('show'),{}).file.id,files[5].id);
 const unavailable={kind:'movie',files:[{playable:false}]};
 assert.equal(playbackTarget(unavailable,{},false),null);
 assert.equal(playbackTarget(unavailable,{},true).file,unavailable.files[0]);
});

test('mobile actions validate the viewer, origin, item and action and stay isolated by profile',async t=>{
 const profiles=new Profiles((_,fallback)=>fallback,()=>{},files);
 const guest=profiles.add('Guest');
 const favorites=new Map(),favoritesFor=p=>favorites.get(p.id)||[];
 const targets=favoriteCatalog(['Winter'],credits,collections,library.groups);
 const notices=[];
 const password='test phone access password';
 const server=createPhoneServer({host:'127.0.0.1',password,publicDir:fileURLToPath(new URL('../app/public/',import.meta.url)),
  data:'.',items:()=>files,artwork:()=>art,movieDirectors:()=>credits,collections:()=>collections,profiles,
  readDirectorFamilies:people=>({directorFamilies:{[people.film[0].shelf]:'Winter'},familyLookupPending:false}),
  readHomeCategories:({rotate}={})=>({rows:[],loading:true,rotate}),
  readShelfVotes:ids=>Object.fromEntries(ids.map(id=>[id,12])),
  cache:()=>({}),ready:async()=>{},onProgress:()=>{},onPreferences:p=>notices.push(p.id),
  favoritesFor,saveFavorite:(p,arg)=>favorites.set(p.id,updateFavorites(favoritesFor(p),arg,targets)),
  readEpisodes:file=>({[file.episode]:{summary:'Episode synopsis'}})});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(route,body,headers={})=>fetch(base+route,{method:'POST',headers:{Origin:base,...headers},body:JSON.stringify(body)});
 const favorite={id:'film',type:'title',starred:true};
 const season='/api/season/'+files[5].id;
 assert.equal((await post('/api/favorites',favorite)).status,401);
 assert.equal((await post('/api/history',{action:'watched',id:'film',watched:true})).status,401);
 assert.equal((await fetch(base+season)).status,401);
 assert.equal((await fetch(base+'/api/home/categories')).status,401);
 assert.equal((await post('/api/home/categories',{rotate:true})).status,401);
 assert.equal((await fetch(base+'/api/director-families')).status,401);
 assert.equal((await post('/api/shelf-votes',{ids:['film']})).status,401);
 for(const asset of ['phone-browse.js','phone-library.js','release-dates.js','director-names.js','theme.js','profile-transition.js','home-categories.js','director-filmography.js']){
  assert.match((await fetch(base+'/'+asset)).headers.get('content-type'),/javascript/);
 }
 const login=await post('/api/login',{password});
 const headers={cookie:login.headers.get('set-cookie').split(';')[0],'x-lunaflix-profile':guest.id};
 const get=route=>fetch(base+route,{headers});
 const catalog=await (await get('/api/catalogue')).json();
 assert.deepEqual(await (await get('/api/home/categories')).json(),{rows:[],loading:true});
 assert.equal((await post('/api/home/categories',{rotate:true},{...headers,Origin:'https://example.com'})).status,403);
 assert.equal((await post('/api/home/categories',{rotate:'true'},headers)).status,400);
 assert.deepEqual(await (await post('/api/home/categories',{rotate:true},headers)).json(),{rows:[],loading:true,rotate:true});
 assert.equal(JSON.stringify(catalog).includes('private'),false);
 assert.equal(catalog.items[0].addedAt,15);
 assert.equal(catalog.items[4].addedAt,80);
 const families={directorFamilies:{Winter:'Winter'},familyLookupPending:false};
 assert.deepEqual(catalog.browse,{...browse,...families});
 assert.deepEqual(await (await get('/api/director-families')).json(),families);
 assert.deepEqual(await (await post('/api/shelf-votes',{ids:['film']},headers)).json(),{film:12});
 assert.equal((await post('/api/shelf-votes',{ids:Array(9).fill('film')},headers)).status,400);
 assert.deepEqual(await (await get(season)).json(),{overview:'A series.',episodes:{1:{summary:'Episode synopsis'}}});
 assert.equal((await get('/api/season/'+files[0].id)).status,404);
 assert.equal((await post('/api/favorites',favorite,{...headers,Origin:'https://example.com'})).status,403);
 assert.equal((await post('/api/favorites',favorite,{...headers,'x-lunaflix-profile':'unknown'})).status,400);
 assert.equal((await post('/api/favorites',{...favorite,id:'absent'},headers)).status,400);
 for(const value of [favorite,{type:'director',id:'person:42',starred:true},{type:'collection',id:'pair',starred:true}]){
  assert.equal((await post('/api/favorites',value,headers)).status,200);
 }
 assert.equal((await (await get('/api/history')).json()).favorites.length,3);
 assert.equal((await (await post('/api/favorites',{...favorite,starred:false},headers)).json()).favorites.length,2);
 const send=body=>post('/api/history',body,headers);
 for(const invalid of [{action:'watched',id:'unknown',watched:true},{action:'watched',id:'film',watched:1},
  {action:'season',id:'film',season:1,watched:true},{action:'season',id:'show',season:-1,watched:true},
  {action:'autoMarkEpisodes',enabled:'false'},{action:'delete'}]){
  assert.ok([400,404].includes((await send(invalid)).status));
 }
 const marked=await (await send({action:'watched',id:'film',watched:true})).json();
 assert.equal(marked.states[files[1].id].watched,true);
 const result=await (await send({action:'season',id:'show',season:1,watched:true})).json();
 assert.equal(result.states[files[5].id].watched,true);
 assert.equal(result.states[files[4].id],undefined);
 assert.equal((await (await send({action:'autoMarkEpisodes',enabled:true})).json()).autoMarkEpisodes,true);
 const complete=await (await send({id:files[4].id,position:100,duration:100,ended:true})).json();
 assert.equal(complete.states[files[4].id].watched,true);
 assert.deepEqual(complete.confirmations,[]);
 assert.equal(notices.length,5);
 assert.ok(notices.every(id=>id===guest.id));
 assert.deepEqual(profiles.get().states,{});
 assert.deepEqual(favoritesFor(profiles.get()),[]);
 assert.equal(profiles.get().autoMarkEpisodes,undefined);
});
