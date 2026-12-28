import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorReview} from '../app/director-review.mjs';
import {DirectorFilmography,missingFilms} from '../app/director-filmography.mjs';
import {createFilmography,filmSearchURL,renderSearchLinks} from '../app/public/director-filmography.js';
import {setImmediate as tick} from 'node:timers/promises';

const film=(tmdbId,title,date)=>({tmdbId,title,originalTitle:title,releaseDate:date,overview:'',poster:null,backdrop:null});
const item=(groupId,title,year,collection='Director')=>({groupId,title,year,collection,kind:'movie'});
function fixture(){
 const store=new Map(),get=(k,d)=>store.get(k)??d,put=(k,v)=>store.set(k,v),calls=[];
 const art={metadata:{a:{tmdbId:101,media:'movie'},b:{tmdbId:102,media:'movie'}},api:async route=>{
  calls.push(route);if(route==='movie/101/credits')return {crew:[{id:1,name:'Director',job:'Director'}]};
  throw Error('offline');
 }};
 const directors=new DirectorReview(get,put,art),files=[item('a','One',2000),item('b','Two',2001,'Other')];
 return {get,put,art,directors,files,calls};
}
test('director shelves resolve exact TMDB people, including legacy credits and ambiguous names',async()=>{
 const {get,put,directors,files,calls}=fixture();
 put('directorCache',{101:['Director']});assert.deepEqual(await directors.personForShelf('Director',files),{id:1,name:'Director'});
 assert.deepEqual(calls,['movie/101/credits']);
 put('directorPeople',{...get('directorPeople'),102:[{id:2,name:'Director'},{id:3,name:'Co-director'}]});
 assert.deepEqual(await directors.personForShelf('Director (TMDB 2)',files),{id:2,name:'Director'});
 assert.deepEqual(await directors.personForShelf('Co-director',files),{id:3,name:'Co-director'});
 await assert.rejects(directors.personForShelf('Director',files),/no confirmed/);
 await assert.rejects(directors.personForShelf('Somebody else',files),/no confirmed/);
 assert.deepEqual(calls,['movie/101/credits'],'no arbitrary person searches');
});
test('subtract the entire indexed library by film ID, then unambiguous title and year for unmatched files',()=>{
 const credits=[film(1,'The Same','1990-01-01'),film(2,'The Same','2026-01-01'),film(3,'English title','1993-03-01'),film(4,'Original','1999-08-08'),film(5,'No year',null),film(6,'Ambiguous','2001-01-01'),film(7,'Ambiguous','2001-02-01')];
 credits[2].originalTitle='Étranger';
 const files=[item('one','Unrelated local title','2010','Another shelf'),item('one','An edition','2010'),item('three','Etranger (alternate title)','1993'),item('four','Different import name','2000'),item('series','The Same','2026'),item('unknown','No year',''),item('two','Ambiguous','2001')];
 files[4].kind='series';
 const missing=missingFilms(credits,files,{one:{media:'movie',tmdbId:1}},{four:{tmdbId:4,importMatch:true}});
 assert.deepEqual(missing.map(f=>f.tmdbId),[2,5,6,7]);
});
test('fetch only directing jobs, deduplicate co-credits, cache by person and recheck ownership on every request',async()=>{
 const {get,put,art,directors,files}=fixture();put('directorPeople',{101:[{id:1,name:'Director'}]});
 let now=0,requests=0;const paths=[];
 art.api=async(route,params)=>{
  requests++;paths.push([route,params]);if(requests>1)throw Error('offline');
  return {cast:[{id:10,title:'Actor'}],crew:[{id:101,title:'One',job:'Director'},{id:102,title:'Two',job:'Director'},
   {id:103,title:'Primetime',job:'Director',release_date:'2026-05-10',poster_path:'/abc123.jpg',backdrop_path:'https://unrelated.invalid/p.jpg'},
   {id:103,title:'Primetime duplicate',job:'Director'},{id:104,title:'Another',job:'Assistant Director'},
   {id:105,title:'Only wrote it',job:'Writer'},{id:106,original_title:'Future',release_date:'TBA',job:'Director'}]};
 };
 const cache=new DirectorFilmography(get,put,art,directors,()=>now);
 const [first,also]=await Promise.all([cache.shelf('Director',()=>files),cache.shelf('Director',()=>files)]);
 assert.deepEqual(first,also);assert.deepEqual(paths,[['person/1/movie_credits',{language:'en-US'}]]);
 assert.deepEqual(first.movies.map(f=>f.tmdbId),[103,106]);assert.equal(first.movies[0].poster,'https://image.tmdb.org/t/p/w342/abc123.jpg');
 assert.equal(first.movies[0].backdrop,null);assert.equal(first.movies[1].releaseDate,null);
 files.push(item('c','A newly imported movie','2026'));art.metadata.c={media:'movie',tmdbId:103};
 assert.deepEqual((await cache.shelf('Director',()=>files)).movies.map(f=>f.tmdbId),[106]);assert.equal(requests,1);
 now=8*86400000;
 const stale=await new DirectorFilmography(get,put,art,directors,()=>now).shelf('Director',()=>files);
 assert.equal(stale.stale,true);assert.deepEqual(stale.movies.map(f=>f.tmdbId),[106]);
 await assert.rejects(cache.credits(2),/offline/);
});
test('discovery is idle while off and ignores abandoned requests and old ownership results',async()=>{
 const calls=[],pending=[],library={profile:{id:'p'},directorRevision:1,items:[],artwork:{}};let draws=0;
 const view=createFilmography(s=>{calls.push(s);return new Promise((yes,no)=>pending.push({yes,no}));},()=>draws++);
 assert.equal(view.open(false,library),null);assert.deepEqual(calls,[]);
 const a=view.open('A',library);assert.equal(view.open('A',library),a);view.open('B',library);
 pending[0].yes({movies:[film(51,'Old',null)],director:'A'});await tick();assert.equal(draws,0);
 pending[1].yes({movies:[film(52,'New','2026-01-01')],director:'B'});await tick();assert.equal(draws,1);
 assert.equal(view.title('tmdb-missing:52').year,'2026');assert.equal(view.title('tmdb-missing:51'),undefined);
 view.open('B',{...library,items:[item('n','New','2026')]});assert.equal(calls.length,3);
 view.open(null,library);pending[2].no(Error('offline'));await tick();assert.equal(draws,1);
 const c=view.open('C',library);pending[3].no(Error('offline'));await tick();assert.equal(c.error,'offline');view.refresh();assert.equal(view.title('tmdb-missing:52'),undefined);
});
test('the search button builds the encoded title query and omits unknown years',()=>{
 assert.equal(filmSearchURL('Primetime','2026'),'https://thepiratebay.org/search.php?q=Primetime+2026&all=on&search=Pirate+Search&page=0&orderby=');
 for(const [title,year] of [['Café & Co. #2','1995'],['4+1?',null]]){
  const url=new URL(filmSearchURL(title,year));assert.equal(url.searchParams.get('q'),[title,year].filter(Boolean).join(' '));assert.equal(url.origin,'https://thepiratebay.org');
 }
});
test('Search all and individual sites agree on the title, year and season for each screen',()=>{
 const container={
  ownerDocument:{createElement:tag=>({tag,setAttribute(key,value){this[key]=value;}})},
  replaceChildren(all,...links){this.all=all;this.links=links;}
 };
 const check=(title,options,query,path)=>{
  renderSearchLinks(container,title,options);
  const all=container.all;
  assert.equal(all.tag,'button');assert.equal(all.type,'button');assert.equal(all.textContent,'Search all');
  assert.equal(all['data-search-all'],options.brave===false?undefined:query);
  assert.equal(all['aria-label'],'Search all sites for '+query+(options.brave===false?'':' in Brave'));
  assert.deepEqual(container.links.map(a=>a.textContent),['Search The Pirate Bay','Search 1337x','Search EXT.to']);
  const [pirate,x,ext]=container.links;
  assert.equal(pirate.href,filmSearchURL(query));
  assert.equal(x.href,'https://1337x.to/search/'+path+'/1/');
  assert.equal(ext.href,'https://ext.to/browse/?q='+path);
  for(const link of container.links){
   assert.equal(link.tag,'a');assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');
   assert.equal(link['aria-label'],link.textContent+' for '+query+(options.brave===false?'':' in Brave'));
  }
 };
 check({title:'The Keep',year:'1983'},{},'The Keep 1983','the+keep+1983');
 check({title:'Digger',year:'2026'},{},'Digger 2026','digger+2026');
 check({title:'Café & Co. #2/4+1?'},{brave:false},'Café & Co. #2/4+1?','caf%C3%A9+%26+co.+%232%2F4%2B1%3F');
 check({title:'Test Show',season:2,year:'2020'},{},'Test Show S02','test+show+s02');
 check({title:'Test Show',season:12},{seasonRow:true},'Test Show S12','test+show+s12');
 assert.equal(container.all.id,'season-search-12-all');
 assert.deepEqual(container.links.map(a=>a.id),['season-search-12','season-search-12-1337x','season-search-12-ext']);
});
test('feature filtering checks individual missing movies and shares cached details across scopes and refreshes',async()=>{
 const {get,put,art,directors,files}=fixture();put('directorPeople',{101:[{id:1,name:'Director'}]});
 const entries=[[101,'Owned feature'],[12,'A Short Film About Love'],[13,'Quay'],[14,'Television special'],[15,'Cinema16: British Short Films'],[16,'Cinema 16: European Short Films (U.S. Edition)'],[17,'Volume II'],[18,'Dramatic anthology'],[19,'Unknown runtime'],[21,'A TV movie'],[22,'A misleading runtime'],[23,'Digital feature'],[24,'Exactly forty minutes'],[25,'Promotional video'],[26,'Documentary feature']];
 const meta={12:{runtime:41},13:{runtime:8},14:{dates:[6]},19:{runtime:null},21:{genres:[{id:10770}]},22:{keywords:['short film']},23:{dates:[4,6]},24:{runtime:40},25:{video:true},26:{genres:[{id:99}]}};
 let now=1000,added=false,offline=false,creditCalls=0;const details=[];
 art.api=async(route,q)=>{
  if(route==='person/1/movie_credits'){creditCalls++;return {crew:[...entries,...(added?[[20,'New feature']]:[])].map(([id,title])=>({id,title,job:'Director',overview:id===17?'A collection of short films by ten different directors.':''}))};}
  const id=Number(route.split('/')[1]);assert.equal(route,'movie/'+id);assert.equal(q.append_to_response,'keywords,release_dates');details.push(id);if(offline)throw Error('offline details');
  const m=meta[id]||{};return {id,runtime:90,genres:[],status:'Released',...m,keywords:{keywords:(m.keywords||[]).map(name=>({name}))},release_dates:{results:[{release_dates:(m.dates||[]).map(type=>({type}))}]}};
 };
 const service=new DirectorFilmography(get,put,art,directors,()=>now),shelf=(scope,refresh=false)=>service.shelf('Director',()=>files,{scope,refresh});
 const all=await shelf('all');assert.equal(all.movies.length,entries.length-1);assert.deepEqual(details,[]);
 const features=await shelf('features');assert.deepEqual(features.movies.map(f=>f.tmdbId),[12,18,23,26]);
 assert.ok(![101,15,16,17].some(id=>details.includes(id)),'owned films and clearly identified short compilations need no detail lookup');
 const n=details.length;assert.equal(new Set(details).size,n);assert.deepEqual(await shelf('features'),features);assert.equal(creditCalls,1);assert.equal(details.length,n);
 now+=1000;added=true;const [fresh,again]=await Promise.all([shelf('features',true),shelf('features',true)]);assert.deepEqual(fresh,again);assert.equal(creditCalls,2);
 assert.equal(details.length,n*2+1);assert.equal(fresh.checkedAt,now);assert.deepEqual(fresh.movies.map(f=>f.tmdbId),[12,18,23,26,20]);
 now+=1000;offline=true;const stale=await shelf('features',true);assert.equal(stale.stale,true);assert.equal(stale.unverified,0);assert.equal(stale.checkedAt,fresh.checkedAt);assert.deepEqual(stale.movies,fresh.movies);
 assert.equal(get('directorMovieType.13').feature,false);assert.equal(get('directorMovieType.12').feature,true);
});
test('hide unreleased uses the local calendar date and known release status independently of feature length',async()=>{
 const {get,put,art,directors,files}=fixture();put('directorPeople',{101:[{id:1,name:'Director'}]});
 const entries=[[1,'Yesterday','2026-12-06'],[2,'Today','2026-12-07'],[3,'Tomorrow','2026-12-08'],[4,'Date unknown',''],[5,'Still filming','2020-04-04'],[6,'Released short','1980-01-01'],[7,'No production status','1999-09-03'],[101,'Owned upcoming','2099-01-01']];
 const hits=[];let now=new Date(2026,11,7,23,59).getTime();
 art.api=async(route)=>{if(route.includes('movie_credits'))return {crew:entries.map(([id,title,release_date])=>({id,title,release_date,job:'Director'}))};
  const id=Number(route.split('/')[1]);hits.push(id);
  return {id,genres:[],runtime:id===6?10:90,status:id===5?'In Production':id===7?null:'Released'};};
 const service=new DirectorFilmography(get,put,art,directors,()=>now),ids=async(scope,releasedOnly)=>(await service.shelf('Director',()=>files,{scope,releasedOnly})).movies.map(f=>f.tmdbId);
 assert.deepEqual(await ids('all',true),[1,2,6,7]);assert.deepEqual([...hits].sort(),[1,2,5,6,7]);
 assert.deepEqual(await ids('features',true),[1,2,7]);assert.equal(hits.length,5);
 assert.deepEqual(await ids('all',false),[1,2,3,4,5,6,7]);assert.equal(hits.length,5);
 assert.deepEqual(await ids('features',false),[1,2,3,4,5,7]);assert.equal(hits.length,7);
 now+=120000;assert.deepEqual(await ids('all',true),[1,2,3,6,7]);assert.equal(hits.length,7);
});
test('one unavailable detail leaves verified suggestions usable and is retried on a later request',async()=>{
 const {get,put,art,directors,files}=fixture();put('directorPeople',{101:[{id:1,name:'Director'}]});let unavailable=true;
 const now=new Date(2026,11,7,12).getTime();put('directorFilmography.1',{saved:now,films:Array.from({length:7},(_,i)=>film(i+1,'Title '+i,'2020-01-01'))});
 art.api=async route=>{const id=Number(route.split('/')[1]);if(id===1&&unavailable)throw Error('unavailable');return {id,runtime:65,genres:[],status:'Released'}};
 const service=new DirectorFilmography(get,put,art,directors,()=>now),shelf=()=>service.shelf('Director',()=>files,{scope:'features',releasedOnly:true});
 const first=await shelf();assert.equal(first.movies.length,6);assert.equal(first.unverified,1);assert.equal(get('directorMovieType.1'),undefined);
 unavailable=false;const again=await shelf();assert.equal(again.unverified,0);assert.equal(again.movies.length,7);
});
test('unavailable feature metadata never passes all credits through as feature films',async()=>{
 const {get,put,art,directors,files}=fixture();put('directorPeople',{101:[{id:1,name:'Director'}]});
 put('directorFilmography.1',{saved:10,films:[film(1,'Could be a short',null)]});
 const s=new DirectorFilmography(get,put,art,directors,()=>1000);
 await assert.rejects(s.shelf('Director',()=>files,{scope:'features'}),/offline/);
 assert.equal((await s.shelf('Director',()=>files,{scope:'all'})).movies.length,1);
});
test('manual refresh keeps the open shelf usable, coalesces clicks and cannot overwrite a later scope',async()=>{
 const calls=[],pending=[],lib={profile:{id:'p'},items:[],artwork:{}};
 const ui=createFilmography((s,opts)=>{calls.push([s,opts]);return new Promise((yes,no)=>pending.push({yes,no}));},()=>{});
 const response=(...movies)=>({movies:movies.map(id=>film(id,'Movie '+id,null)),director:'A',checkedAt:123,stale:false});
 ui.refresh();ui.open(null,lib);assert.equal(calls.length,0);
 const state=ui.open('A',lib,'features');pending[0].yes(response(1));await tick();
 ui.refresh();ui.refresh();assert.equal(calls.length,2);assert.deepEqual(calls[1],['A',{scope:'features',releasedOnly:true,refresh:true}]);
 assert.ok(state.refreshing);assert.ok(ui.title('tmdb-missing:1'));pending[1].yes(response(1,2));await tick();assert.equal(state.notice,'Found 1 new movie.');
 ui.refresh();pending[2].yes(response(1,2));await tick();assert.match(state.notice,/No new/);
 ui.refresh();pending[3].no(Error('offline'));await tick();assert.equal(state.error,'offline');assert.ok(ui.title('tmdb-missing:2'));
 ui.refresh();const all=ui.open('A',lib,'all');pending[5].yes(response(3));await tick();pending[4].yes(response(9));await tick();
 assert.equal(all.titles.length,1);assert.ok(ui.title('tmdb-missing:3'));assert.equal(ui.title('tmdb-missing:9'),undefined);
 const future=ui.open('A',lib,'all',false);assert.equal(calls[6][1].releasedOnly,false);
 pending[6].yes(response(3,4));await tick();assert.equal(future.titles.length,2);
 ui.refresh();pending[7].yes({...response(3),unverified:1});await tick();assert.equal(future.unverified,1);assert.equal(future.notice,'');
 ui.open(null,lib);ui.refresh();assert.equal(calls.length,8);
});
