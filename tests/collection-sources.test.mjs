import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {CollectionSources,collectionSource,sourcesForSave} from '../app/collection-sources.mjs';
import {DirectorFilmography,matchFilmLibrary,creditMovies} from '../app/director-filmography.mjs';
import {collectionLinks,sourceKey,hasCollectionTMDB} from '../app/public/collection-links.js';
import {createFilmography,createMovieDirectorCredits} from '../app/public/director-filmography.js';

const actor={type:'actor',tmdbId:42,name:'Performer'},studio={type:'studio',tmdbId:42,name:'Company'};
const row=(id,title='Film '+id,date='2010-04-05')=>({id,title,release_date:date});
const file=(groupId,title,year=2010,kind='movie')=>({groupId,title,year,kind});
const record=(source,members=[])=>({id:'c',name:'My own name',source,members});
function setup(handler){
 const store=new Map(),get=(k,d)=>store.get(k)??d,put=(k,v)=>store.set(k,v),calls=[];
 let time=Date.UTC(2026,11,7);
 const now=()=>time,art={metadata:{},api:async(route,params)=>{calls.push([route,params]);return handler(route,params);}};
 const classifier=new DirectorFilmography(get,put,art,null,now);
 const service=new CollectionSources(get,put,art,classifier,now);
 return {service,store,art,calls,advance:days=>time+=days*86400000};
}
test('source picker distinguishes namesakes and uses the selected type and TMDB identity',async()=>{
 const {service,calls}=setup((route,{page})=>({total_pages:2,results:route==='search/person'?[{id:page,name:'Same',known_for_department:'Writing',known_for:[{title:'A film'}]},{id:9,name:'Same'}]:[{id:42,name:'Company',origin_country:'JP'}]}));
 assert.equal((await service.search('actor',' Same ',1)).nextPage,2);
 const people=await service.search('actor','Same',2);assert.equal(people.nextPage,null);assert.deepEqual(people.results.map(p=>p.tmdbId),[2,9]);assert.match(people.results[0].detail,/A film/);
 assert.equal((await service.search('studio','Company')).results[0].detail,'JP');
 for(const v of [undefined,{},'custom',{...actor,tmdbId:'42'},{...actor,type:'person'}])assert.throws(()=>collectionSource(v));
 assert.deepEqual(collectionSource({...actor,detail:'not stored'}),actor);assert.equal(collectionSource(null),null);
 await assert.rejects(service.search('studio',' '));await assert.rejects(service.search('director','x'));assert.equal(calls.length,3);
});

test('actor cast, manual extras, renamed films, current ownership and future dates stay distinct',async()=>{
 const {service,art,calls}=setup(()=>({cast:[row(1,'Owned'),row(2,'English name'),row(3,'Missing'),row(3,'Duplicate'),row(4,'Upcoming','2099-01-01'),row(5,'Undated','')],crew:[row(6,'Only produced')]}));
 const files=[file('renamed','Unrelated new filename'),file('bilingual','Ein Film – English name'),file('show','Series',2010,'series')];
 art.metadata.renamed={media:'movie',tmdbId:1};
 const custom={id:'c',name:'Handpicked',members:['show','offline']};
 assert.equal(service.describe(custom,files),custom);assert.equal(calls.length,0);
 const c={...record(actor,custom.members),includeTV:false};await service.prepare([actor],custom);
 assert.deepEqual(service.describe(c,files),{...c,members:['show','offline','renamed','bilingual'],manualMembers:['show','offline']});
 const all=await service.shelf(c,()=>files);assert.deepEqual(all.owned,['renamed','bilingual']);assert.deepEqual(all.movies.map(f=>f.tmdbId),[3]);
 assert.deepEqual((await service.shelf(c,()=>files,{releasedOnly:false})).movies.map(f=>f.tmdbId),[3,4,5]);
 assert.deepEqual((await service.shelf(c,()=>files,{showMissing:false})).movies,[]);
 files.push(file('new','Missing'));assert.deepEqual((await service.shelf(c,()=>files)).movies,[]);
 await service.prepare([actor],c);assert.deepEqual(calls.map(c=>c[0]),['person/42/movie_credits']);
});
test('sources round-trip through legacy, single and mixed records without dropping invisible links',()=>{
 const other={...studio,tmdbId:12,name:'Studio B'},existing={source:studio,sources:[studio,other,actor]};
 assert.deepEqual(collectionLinks(record(actor)),[actor]);assert.deepEqual(collectionLinks(null),[]);
 assert.deepEqual(sourcesForSave({sources:[studio,actor,{...studio,name:'Other spelling'},other]},null),[studio,actor,other]);
 assert.deepEqual(sourcesForSave({},existing),existing.sources);
 assert.deepEqual(sourcesForSave({source:studio},existing),existing.sources);
 for(const source of [null,other])assert.throws(()=>sourcesForSave({source},existing),/Reload/);
 assert.deepEqual(sourcesForSave({sources:[actor]},existing),[actor]);assert.deepEqual(sourcesForSave({sources:[]},existing),[]);
 for(const sources of [null,{},[null],[{...actor,type:'director'}]])assert.throws(()=>sourcesForSave({sources},existing));
 assert.notEqual(sourceKey(actor),sourceKey(studio));
});
test('union includes either of two studios or two actors, keeps distinct movies and gives ownership priority',async()=>{
 const studioB={...studio,tmdbId:12},actorB={...actor,tmdbId:13};
 const {service,calls,art}=setup((r,p)=>{
  const lists={
   'studio:42':[row(1,'Owned'),row(2,'Shared',''),row(3,'Studio A only'),row(5,'Same name','1950-01-01')],
   'studio:12':[row(2,'Shared'),row(4,'Studio B only'),row(6,'Same name','2020-10-01')],
   'actor:42':[{...row(2,'Shared'),poster_path:'/shared.jpg'},row(7,'Actor A only')],
   'actor:13':[row(1,'Owned'),row(8,'Actor B only'),row(9,'Future','2099-01-01')]
  };
  if(r==='discover/movie')return {page:1,total_pages:1,results:lists['studio:'+p.with_companies]};
  return {cast:lists['actor:'+r.split('/')[1]],crew:[row(99)]};
 });
 const files=[file('owned','Different name'),file('pin','Handpicked')];art.metadata.owned={tmdbId:1};
 const c={...record(studio,['owned','pin']),sources:[studio,studioB,actor,actorB]};
 await service.prepare(c.sources,null);await service.prepare(c.sources,c);assert.equal(calls.length,4);
 const ids=async links=>(await service.shelf({...c,sources:links},()=>files)).movies.map(f=>f.tmdbId).sort((a,b)=>a-b);
 assert.deepEqual(await ids([studio,studioB]),[2,3,4,5,6]);assert.deepEqual(await ids([actor,actorB]),[2,7,8]);
 const shelf=await service.shelf(c,()=>files);assert.deepEqual(shelf.owned,['owned']);
 assert.deepEqual(await ids(c.sources),[2,3,4,5,6,7,8]);const shared=shelf.movies.find(f=>f.tmdbId===2);
 assert.equal(shared.releaseDate,'2010-04-05');assert.match(shared.poster,/shared\.jpg$/);
 files.push(file('just-imported','Shared'));
 assert.deepEqual(service.describe(c,files).members,['owned','pin','just-imported']);assert.deepEqual(await ids(c.sources),[3,4,5,6,7,8]);
 assert.deepEqual((await service.shelf(c,()=>files,{showMissing:false})).movies,[]);assert.equal(calls.length,4);
 await service.shelf(c,()=>files,{refresh:true});assert.equal(calls.length,8);
});
test('a missing source does not take away the other sources or replace their cached results',async()=>{
 const {service}=setup((r,p)=>{if(r.startsWith('person'))throw Error('offline');return {page:1,total_pages:1,results:[row(1)]};});
 const shelf=await service.shelf({...record(studio),sources:[actor,studio]},()=>[]);assert.deepEqual(shelf.unavailableSources,[actor.name]);assert.equal(shelf.stale,true);assert.deepEqual(shelf.movies.map(m=>m.tmdbId),[1]);
 await assert.rejects(service.shelf(record(actor),()=>[]),/offline/);
});
test('missing movie directors come from movie crew, share a cache across shelves, and never use the actor or studio',async()=>{
 let broken=false;
 const {service,store,calls,advance}=setup(r=>{
  if(broken)throw Error('offline');
  assert.match(r,/^movie\/\d+\/credits$/);
  return {cast:[{name:'Gary Oldman'}],crew:r.includes('/2/')?[]:[{id:10,job:'Director',name:' Stephen Hopkins '},{id:10,job:'Director',name:'Stephen Hopkins'},{id:11,job:'Director',name:'Co-director'},{id:9,job:'Producer',name:'Not the director'}]};
 });
 const pair=['Stephen Hopkins','Co-director'];
 assert.deepEqual(await Promise.all([service.movieDirectors(1),service.movieDirectors(1)]),[pair,pair]);
 assert.deepEqual(await service.movieDirectors(1),pair);assert.equal(calls.length,1);
 assert.deepEqual(await service.movieDirectors(2),[]);assert.deepEqual(await service.movieDirectors(2),[]);
 store.set('directorPeople',{3:[{id:8,name:'Known director'}]});assert.deepEqual(await service.movieDirectors(3),['Known director']);
 store.set('directorCache',{4:['Legacy director']});assert.deepEqual(await service.movieDirectors(4),['Legacy director']);
 advance(8);broken=true;assert.deepEqual(await service.movieDirectors(1),pair);assert.equal(calls.length,3);
 await assert.rejects(service.movieDirectors(5),/offline/);await assert.rejects(service.movieDirectors('1'),/valid/);
 const incomplete=setup(()=>({cast:[]}));await assert.rejects(incomplete.service.movieDirectors(9),/incomplete/);
 assert.equal(incomplete.store.size,0);
});
test('visible-card director lookups are bounded and a modal takes priority without fetching offscreen cards',async()=>{
 const jobs=[],events=[];let time=0;
 const c=createMovieDirectorCredits(id=>new Promise((ok,fail)=>jobs.push({id,ok,fail})),(id,n)=>events.push([id,n]),()=>time);
 c.show(1);c.show(2);c.show(3);c.show(4);c.hide(3);await tick();
 assert.deepEqual(jobs.map(j=>j.id),[1,2]);const modal=c.request(4);c.clear();
 await tick();assert.deepEqual(jobs.map(j=>j.id),[1,2,4]);jobs[2].ok({directors:['Director']});assert.deepEqual(await modal,['Director']);
 jobs[0].ok({directors:[]});jobs[1].fail(Error('offline'));await tick();
 assert.deepEqual(c.known(1),[]);assert.deepEqual(c.known(4),['Director']);assert.equal(c.known(2),undefined);
 c.show(2);await tick();assert.equal(jobs.length,3);const retry=c.request(2);await tick();jobs[3].ok({directors:['Second']});assert.deepEqual(await retry,['Second']);
 assert.deepEqual(events,[[4,['Director']],[1,[]],[2,['Second']]]);time+=8*86400000;assert.equal(c.known(4),undefined);
});
test('handpicked members survive renames without changing movie files or guessing on ambiguous matches',()=>{
 const {service,art,calls}=setup(()=>{throw Error('unexpected network');});
 const c={id:'manual',name:'My shelf',members:['old','translated','unknown','tv']};
 const files=[{...file('old','Former local title'),size:117},{...file('translated','Ein Titel – English Title'),size:123},{...file('unknown','Name'),size:155},file('tv','Series',2010,'series')];
 art.metadata.old={tmdbId:100};assert.deepEqual(service.describeAll([c],files)[0],c);
 art.metadata={new:{tmdbId:100},mismatch:{tmdbId:1000}};
 const renamed=[{...file('new','Completely different name'),size:1},{...file('english','English Title'),size:123},{...file('one','Name'),size:155},{...file('two','Name'),size:155},{...file('mismatch','Former local title'),size:117},files[3]];
 assert.deepEqual(service.describeAll([c],renamed)[0].members,['new','english','unknown','tv']);
 assert.deepEqual(c.members,['old','translated','unknown','tv']);assert.equal(calls.length,0);
});
test('matching refuses ambiguous remakes and respects a previously identified different film',()=>{
 const credits=creditMovies([row(1,'Same'),row(2,'Same'),row(3,'Other'),row(4,'Fourth')]);
 assert.deepEqual(matchFilmLibrary(credits,[file('x','Same'),file('y','Other'),file('z','Other – Fourth'),file('w','Fourth',1999)],{y:{tmdbId:99}}).owned,[]);
});
test('studio discovery reads every page, caches by type and ID, retries incomplete refreshes, and coalesces callers',async()=>{
 let bad=false,count=0;
 const {service,calls,advance}=setup((route,{page,with_companies})=>{
  if(route.startsWith('person/'))return {cast:[row(99)]};
  assert.equal(route,'discover/movie');assert.equal(with_companies,'42');
  if(page===1)count++;if(bad&&page===2)throw Error('offline');
  return {page,total_pages:3,results:[row(1),row(page+1)]};
 });
 const [a,b]=await Promise.all([service.catalogue(studio),service.catalogue(studio)]);
 assert.deepEqual(a,b);assert.deepEqual(a.films.map(f=>f.tmdbId),[1,2,3,4]);assert.equal(count,1);
 await service.catalogue(studio);assert.equal(calls.length,3);
 assert.deepEqual((await service.catalogue(actor)).films.map(f=>f.tmdbId),[99]);
 bad=true;const fallback=await service.catalogue(studio,true);assert.equal(fallback.stale,true);assert.deepEqual(fallback.films,a.films);
 assert.equal((await service.catalogue(studio)).stale,false);assert.equal(count,2);
 advance(8);bad=false;await service.catalogue(studio);assert.equal(count,3);
 const broken=setup(()=>({page:2,total_pages:1,results:[]}));await assert.rejects(broken.service.prepare([studio],null),/incomplete/);assert.equal(broken.store.size,0);
});
test('feature classification is requested in batches, with no movie-detail lookups for owned or hidden titles',async()=>{
 const {service,calls,art}=setup(route=>{
  if(route.startsWith('person'))return {cast:Array.from({length:52},(_,i)=>row(i+1))};
  const id=Number(route.split('/')[1]);return {id,genres:[],runtime:id===2?5:90,status:'Released'};
 });
 const files=[file('owned','An alternate name')];art.metadata.owned={tmdbId:1};
 const c=record(actor);
 await service.shelf(c,()=>files,{scope:'features',showMissing:false});assert.equal(calls.length,1);
 const first=await service.shelf(c,()=>files,{scope:'features'});assert.equal(first.nextOffset,48);assert.deepEqual(first.progress,{checked:48,total:51});assert.equal(first.movies.length,47);
 const second=await service.shelf(c,()=>files,{scope:'features',offset:first.nextOffset});assert.equal(second.nextOffset,null);assert.deepEqual(second.progress,{checked:51,total:51});assert.deepEqual(second.movies.map(f=>f.tmdbId),[50,51,52]);
 assert.ok(!calls.some(([r])=>r==='movie/1'));assert.equal(calls.length,52);
});
const seriesRow=(id,name,date='2010-04-05')=>({id,name,original_name:name,first_air_date:date,poster_path:'/show.jpg',overview:'A TV series'});
const tv=s=>({...s,includeTV:true});
test('TMDB movie picks use the verified movie ID, distinguish remakes and survive offline cache replacement',async()=>{
 let offline=false;
 const {service,store,calls,art}=setup((route,p)=>{
  assert.ok(!offline,'no network access for saved picks');
  if(route==='search/movie'){assert.equal(p.year,2002);assert.equal(p.page,1);return {total_pages:2,results:[{...row(11,'Same Name','2002-01-01'),poster_path:'/old.jpg'},row(12,'Same Name','2025-01-01')]};}
  if(route==='person/42/movie_credits')return {cast:[row(11,'Same Name','2002-01-01'),row(14,'Only studio','2010-01-01')]};
  if(route==='movie/77')return {id:78,title:'Wrong movie'};
  const id=Number(route.split('/')[1]);return {...row(id,id===13?'A Short':'Same Name',id===11?'2002-01-01':'2025-01-01'),runtime:id===13?7:90,genres:[{id:16}],poster_path:'/old.jpg',status:'Released'};
 });
 const byId=list=>list.map(f=>f.tmdbId);
 const search=await service.searchMovies('Same Name',1,2002);assert.deepEqual(byId(search.results),[11,12]);assert.equal(search.nextPage,2);assert.match(search.results[0].poster,/old.jpg$/);
 assert.deepEqual(byId((await service.searchMovies('https://www.themoviedb.org/movie/11-same-name')).results),[11]);
 for(const bad of [null,'11',[null],[0],[1.2],['11']])await assert.rejects(service.picksForSave(bad,null),/TMDB/);
 for(const args of [[''],['x',0],['x',1,'2002'],['x',501]])await assert.rejects(service.searchMovies(...args),/movie/);
 await assert.rejects(service.picksForSave([77],null),/confirm/);
 const picks=await service.picksForSave([11,11,13],null),record={id:'custom',name:'Handpicked',members:[],tmdbMovies:picks};
 assert.deepEqual(byId(picks),[11,13]);assert.deepEqual(picks.map(f=>f.feature),[true,false]);
 const linked={...record,source:actor};await service.prepare([actor],null);
 assert.deepEqual(byId((await service.shelf(linked,()=>[])).movies),[11,14,13]);
 offline=true;store.clear();store.set('customCollections',[record]);
 assert.deepEqual(await service.picksForSave([11],null),[picks[0]]);assert.equal(await service.picksForSave(undefined,record),picks);
 assert.deepEqual(await service.picksForSave([],record),[]);
 const files=[],before=calls.length;
 const shelf=(opts={})=>service.shelf(record,()=>files,{tvFilter:{enabled:true,scope:'all'},...opts});
 assert.deepEqual(byId((await shelf()).movies),[11,13]);
 assert.deepEqual(byId((await shelf({scope:'features'})).movies),[11]);
 assert.deepEqual((await shelf({showMissing:false})).movies,[]);
 assert.deepEqual((await shelf({excluded:{movie:new Set([11])}})).movies,[picks[1]]);
 files.push(file('owned','Renamed file',2002),file('remake','Same Name',2025));
 art.metadata.owned={media:'movie',tmdbId:11};art.metadata.remake={media:'movie',tmdbId:12};
 const after=await shelf({excluded:{movie:new Set([11])}});assert.deepEqual(after.owned,['owned']);assert.deepEqual(byId(after.movies),[13]);
 assert.deepEqual(service.describe(record,files).members,['owned']);assert.equal(calls.length,before);
});
test('TV picks verify the series, use first air years, and survive offline until an episode is imported',async()=>{
 const first=seriesRow(11,'The Case','2021-02-11'),seasons=[{season_number:1,air_date:first.first_air_date}];
 const {service,store,calls,art}=setup((route,p)=>{
  if(route==='search/tv'){
   assert.equal(p.first_air_date_year,2021);assert.equal(p.page,2);
   return {total_pages:3,results:[first,first]};
  }
  if(route==='tv/11')return {...first,genres:[],seasons,type:'Scripted',vote_count:89};
  if(route==='tv/12')return {...seriesRow(12,'Later','2099-01-01'),genres:[]};
  if(route==='tv/13')return {...first,genres:[]};
  throw Error('Unexpected request '+route);
 });
 const search=await service.searchShows('The Case',2,2021);
 assert.equal(search.nextPage,3);assert.equal(search.results.length,1);
 assert.equal(search.results[0].media,'tv');assert.equal(search.results[0].releaseDate,'2021-02-11');
 const direct=await service.searchShows('https://www.themoviedb.org/tv/11-the-case?language=en');
 assert.equal(direct.results[0].title,'The Case');assert.equal(direct.nextPage,null);
 await assert.rejects(service.searchShows('https://www.themoviedb.org/movie/11'),/TV show/);
 await assert.rejects(service.searchMovies('https://www.themoviedb.org/tv/11'),/movie/);
 await assert.rejects(service.picksForSave([13],null,'tv'),/confirm/);
 store.set('customCollections',[{tmdbMovies:[{tmdbId:11,title:'Same ID movie'}]}]);
 const picks=await service.picksForSave([11,11,12],null,'tv'),c={id:'tv',members:[],tmdbShows:picks};
 assert.ok(hasCollectionTMDB(c));assert.deepEqual(picks.map(s=>s.title),['The Case','Later']);
 assert.equal(picks[0].voteCount,89);
 const before=calls.length;
 const {rows}=await service.seasonDates(c,[],[11,99]);
 assert.deepEqual(rows[11].seasons,[{number:1,airDate:'2021-02-11'}]);assert.equal(rows[99],undefined);
 store.clear();store.set('customCollections',[c]);
 assert.deepEqual(await service.picksForSave([11],null,'tv'),[picks[0]]);
 const files=[file('film','The Case',2021)];art.metadata.film={media:'movie',tmdbId:11};
 const shelf=opts=>service.shelf(c,()=>files,opts);
 assert.deepEqual((await shelf({scope:'features'})).shows,[picks[0]]);
 assert.deepEqual((await shelf({releasedOnly:false})).shows,picks);
 assert.deepEqual((await shelf({showMissing:false})).shows,[]);
 assert.deepEqual((await shelf({excluded:{tv:new Set([11])}})).shows,[]);
 files.push(file('episode','Renamed',2021,'series'));art.metadata.episode={media:'tv',tmdbId:11};
 const owned=await shelf({excluded:{tv:new Set([11])}});
 assert.deepEqual(owned.owned,['episode']);assert.deepEqual(owned.shows,[]);
 assert.deepEqual(service.describe(c,files).members,['episode']);
 assert.deepEqual(service.describe(c,files).manualMembers,[]);
 assert.equal(calls.length,before);
});
test('TV picks and linked credits merge once, without enabling extra TV suggestions or classifying picks',async()=>{
 const {service,calls}=setup(route=>{
  if(route==='person/42/movie_credits')return {cast:[row(11)]};
  if(route==='person/42/tv_credits')return {cast:[seriesRow(11,'Handpicked'),seriesRow(12,'Suggestion')]};
  if(route==='tv/12')return {id:12,type:'Scripted',genres:[]};
  throw Error('Unexpected request '+route);
 });
 const show={tmdbId:11,media:'tv',title:'Handpicked',releaseDate:'2010-01-01',saved:Date.now()};
 const c={...record(actor),tmdbShows:[show]};
 const shelf=opts=>service.shelf(c,()=>[],opts);
 const initial=await shelf();
 assert.deepEqual(initial.shows.map(s=>s.tmdbId),[11]);assert.equal(initial.movies[0].tmdbId,11);
 assert.deepEqual(calls.map(c=>c[0]),['person/42/movie_credits']);
 const tvFilter={enabled:true,scope:'scripted'};
 const page=await shelf({tvFilter,batchSize:1});assert.equal(page.nextOffset,1);
 assert.deepEqual(page.shows.map(s=>s.tmdbId),[11]);
 assert.deepEqual((await shelf({tvFilter,offset:1,batchSize:1})).shows.map(s=>s.tmdbId),[12]);
 assert.ok(!calls.some(([r])=>r==='tv/11'));
 assert.deepEqual((await shelf()).shows.map(s=>s.tmdbId),[11]);
 assert.deepEqual((await shelf({tvFilter})).shows.map(s=>s.tmdbId),[11,12]);
});
test('new and legacy collection saves keep only the actor and studio identities',()=>{
 const actorB={...actor,tmdbId:52},studioB={...studio,tmdbId:53},old={source:tv(studio),sources:[tv(studio),actor,studioB,tv(actorB)]};
 assert.deepEqual(sourcesForSave({sources:[actorB,studioB,actor,studio]},old),[actorB,studioB,actor,studio]);
 assert.deepEqual(sourcesForSave({source:studio},old),[studio,actor,studioB,actorB]);
 assert.deepEqual(sourcesForSave({source:studio},record(tv(studio))),[studio]);
 assert.deepEqual(sourcesForSave({sources:[{...studio,includeTV:false},tv(actor),tv(studioB)]},old),[studio,actor,studioB]);
 assert.deepEqual(sourcesForSave({sources:[actor,tv(actor)]},null),[actor]);
 for(const val of [1,'true',null])assert.throws(()=>sourcesForSave({sources:[{...actor,includeTV:val}]},old),/TV shows/);
 assert.deepEqual(sourcesForSave({sources:[]},old),[]);
});
test('one shelf filter covers every actor and studio, combines owned and missing shows, and keeps handpicked members intact',async()=>{
 const raw=(id,name,genres=[])=>({...seriesRow(id,name),genre_ids:genres});
 const {service,art,calls}=setup((r,p)=>{
  if(p?.append_to_response==='aggregate_credits'){
   const id=+r.slice(3);return {id,production_companies:id===12?[{id:42}]:[],aggregate_credits:{cast:[10,15].includes(id)?[{id:42}]:[]}};
  }
  if(r==='discover/movie')return {page:1,total_pages:1,results:[row(10,'Film')]};
  if(r.endsWith('/movie_credits'))return {cast:[row(10,'Film'),row(12,'Actor film')]};
  if(r==='discover/tv')return {page:1,total_pages:1,results:[raw(10,'Drama'),raw(11,'Mini'),raw(12,'Studio reality')]};
  if(r.endsWith('/tv_credits'))return {cast:[raw(10,'Drama'),{...raw(15,'Guest drama'),episode_count:1},raw(13,'Late Night',[35,10767]),raw(14,'Interview')],crew:[raw(99,'Crew only')]};
  const id=Number(r.split('/')[1]);return {id,type:({10:'Scripted',11:'Miniseries',12:'Reality',14:'Talk Show',15:'Scripted',20:'Miniseries',21:'Talk Show'})[id],genres:[]};
 });
 const files=[file('owned-film','Local film'),file('episode','Local drama',2010,'series'),file('reality','Local reality',2010,'series'),file('pin','Pinned mini',2010,'series'),file('pin-talk','Pinned chat',2010,'series')];
 for(const [group,id] of [['owned-film',10],['episode',10],['reality',12],['pin',20],['pin-talk',21]])art.metadata[group]={media:group==='owned-film'?'movie':'tv',tmdbId:id};
 const c={...record(studio,['pin','pin-talk']),sources:[studio,actor]},read=()=>files,view=(scope,enabled=true)=>({scope,enabled});
 const off=await service.shelf(c,read,{tvFilter:view('scripted',false)});assert.equal(off.shows,undefined);assert.deepEqual(off.owned,['owned-film','episode','reality']);assert.ok(!calls.some(([r])=>r==='discover/tv'||r.endsWith('/tv_credits')));
 assert.deepEqual(service.describe(c,files).members,['pin','pin-talk','owned-film','episode','reality']);
 const legacy={...c,sources:[tv(studio),actor]};
 await service.prepare(legacy.sources,null,files);assert.equal((await service.shelf(legacy,read)).shows,undefined);
 assert.ok(!calls.some(([r])=>r==='discover/tv'||r.endsWith('/tv_credits')));
 const strict=await service.shelf(legacy,read,{tvFilter:view('scripted')});assert.deepEqual(strict.shows.map(s=>s.tmdbId),[11,15]);assert.deepEqual(strict.owned,off.owned);
 assert.deepEqual(strict.movies.map(m=>m.tmdbId),[12]);assert.equal(strict.unverified,0);assert.ok(calls.some(([r])=>r==='person/42/tv_credits'));assert.ok(!calls.some(([r])=>r==='tv/13'));
 const summary=service.describe(c,files);assert.deepEqual(summary.members,['pin','pin-talk','owned-film','episode','reality']);assert.deepEqual(summary.manualMembers,c.members);
 const count=calls.length;
 const broad=await service.shelf(c,read,{tvFilter:view('noTalk')});assert.deepEqual(broad.shows.map(s=>s.tmdbId),[11,15]);assert.ok(broad.owned.includes('reality'));assert.deepEqual(broad.owned,off.owned);
 const all=await service.shelf(c,read,{tvFilter:view('all')});assert.deepEqual(all.shows.map(s=>s.tmdbId),[11,15,13,14]);assert.deepEqual(all.owned,off.owned);assert.equal(calls.length,count);
 const imported=[...files,file('imported','Different name',2017,'series')];art.metadata.imported={media:'tv',tmdbId:15};
 assert.ok(service.describe(c,imported).members.includes('imported'));
 const hidden=await service.shelf(c,()=>imported,{showMissing:false,tvFilter:view('scripted')});assert.deepEqual(hidden.shows,[]);assert.ok(hidden.owned.includes('imported'));assert.equal(calls.length,count+1);assert.equal(calls.at(-1)[1].append_to_response,'aggregate_credits');
 assert.deepEqual(c.members,['pin','pin-talk']);
});
test('series type checks are shared, bounded and skip missing titles when hidden; unknown types are omitted only in scripted mode',async()=>{
 let active=0,peak=0,offline=false;
 const {service,art,calls,advance}=setup(async (r,p)=>{
  if(p?.append_to_response==='aggregate_credits')return {id:+r.slice(3),production_companies:[],aggregate_credits:{cast:[{id:42}]}};
  if(r.endsWith('/movie_credits'))return {cast:[]};
  if(r.endsWith('/tv_credits'))return {cast:Array.from({length:9},(_,i)=>seriesRow(i+1,'Show '+i))};
  const id=+r.slice(3);active++;peak=Math.max(peak,active);try{await tick();if(offline)throw Error('offline');return {id,type:id===3?'':id%2?'Documentary':'Scripted'};}finally{active--;}
 });
 const c=record(actor),files=[file('local','Renamed',2020,'series')],read=()=>files;art.metadata.local={tmdbId:2,media:'tv'};
 const shelf=(scope,options={})=>service.shelf(c,read,{...options,tvFilter:{enabled:true,scope}});
 await shelf('all');assert.ok(!calls.some(([r,p])=>r.startsWith('tv/')&&!p?.append_to_response));
 await shelf('scripted',{showMissing:false});assert.deepEqual(calls.filter(([r])=>r.startsWith('tv/')).map(([r])=>r),['tv/2']);
 const [one,two]=await Promise.all([shelf('scripted'),shelf('noTalk')]);assert.equal(one.unverified,1);assert.ok(!one.shows.some(s=>s.tmdbId===3));assert.equal(two.shows.length,8);
 assert.ok(peak<=3);assert.equal(calls.filter(([r])=>r.startsWith('tv/')).length,9);
 advance(8);offline=true;const stale=await shelf('scripted');assert.ok(stale.stale);assert.deepEqual(stale.shows,one.shows);
 const count=calls.length;await shelf('scripted');assert.equal(calls.length,count);
 offline=false;const fresh=await shelf('scripted',{refresh:true});assert.equal(fresh.stale,false);
});
test('owned shows match actor and studio shelves on first open without discovering missing TV; additional episodes, collections and restarts reuse the lookup',async()=>{
 const {service,art,calls,store}=setup((r,p)=>{
  if(r==='discover/movie')return {page:1,total_pages:1,results:[]};
  if(r.endsWith('/movie_credits'))return {cast:[]};
  if(p?.append_to_response==='aggregate_credits')return {id:+r.slice(3),type:'Talk Show',production_companies:[{id:42}],aggregate_credits:{cast:[{id:42}]}};
  throw Error('Unexpected request to '+r);
 });
 const records=[record(actor),{...record(studio),id:'studio'}],files=[file('one','Interview',2000,'series')];
 art.metadata.one={tmdbId:1000,media:'tv'};
 service.describeAll(records,files);await service.ownedSync;
 for(const c of records)assert.deepEqual(service.describe(c,files).members,['one']);
 const other={...record({...studio,tmdbId:999}),id:'other'},cached=()=>calls.filter(([,p])=>p?.append_to_response).length;
 const newlyCreated={...record(actor),id:'new'};await service.prepare([actor],null,files);assert.deepEqual(service.describe(newlyCreated,files).members,['one']);
 assert.deepEqual(service.describe(other,files).members,[]);assert.equal(cached(),1);
 files.push({...files[0],id:'another-episode'});await service.shelf(records[0],()=>files,{showMissing:false});
 assert.equal(cached(),1);assert.ok(!calls.some(([r])=>r==='discover/tv'||r.endsWith('/tv_credits')));
 files.push(file('two','New series',2026,'series'));art.metadata.two={media:'tv',tmdbId:1001};
 service.describeAll(records,files);await service.ownedSync;assert.deepEqual(service.describe(records[0],files).members,['one','two']);assert.equal(cached(),2);
 const restarted=new CollectionSources((k,d)=>store.get(k)??d,(k,v)=>store.set(k,v),art,null,service.now);
 restarted.describeAll(records,files);await restarted.ownedSync;assert.deepEqual(restarted.describe(records[1],files).members,['one','two']);assert.equal(cached(),2);
});
test('large mixed shelves check TV details in bounded pages and do not repeat movies or shows',async()=>{
 const {service,calls}=setup(r=>{
  if(r.endsWith('/movie_credits'))return {cast:[row(50)]};
  if(r.endsWith('/tv_credits'))return {cast:Array.from({length:54},(_,i)=>seriesRow(i+1,'Show '+i))};
  return {id:+r.slice(3),type:'Scripted',genres:[]};
 });
 const c=record(actor),choice={enabled:true,scope:'scripted'};
 const first=await service.shelf(c,()=>[],{tvFilter:choice});
 assert.equal(first.nextOffset,48);assert.deepEqual(first.progress,{checked:48,total:54});assert.equal(first.shows.length,48);assert.equal(first.movies.length,1);assert.equal(calls.filter(([r])=>r.startsWith('tv/')).length,48);
 const second=await service.shelf(c,()=>[],{offset:first.nextOffset,tvFilter:choice});
 assert.equal(second.nextOffset,null);assert.equal(second.shows.length,6);assert.deepEqual(second.movies,[]);assert.equal(new Set([...first.shows,...second.shows].map(s=>s.tmdbId)).size,54);
});
test('TV first-air dates, feature scope, same-number movie IDs and cached failures stay independent',async()=>{
 let offline=false;
 const {service,calls,advance}=setup((r,p)=>{
  if(r==='discover/movie')return {page:1,total_pages:1,results:[row(7,'Feature'),row(8,'Short')]};
  if(r==='discover/tv'){
   if(offline)throw Error('TV unavailable');
   return {page:1,total_pages:1,results:[seriesRow(7,'Same ID'),seriesRow(8,'Another show'),seriesRow(9,'Upcoming','2099-01-01'),seriesRow(10,'Unknown date','')]};
  }
  if(r==='movie/7'||r==='movie/8')return {id:+r.slice(6),genres:[],runtime:r==='movie/7'?90:10,status:'Released'};
  throw Error(r);
 });
 const c=record(tv(studio));
 const withTV=(options={})=>service.shelf(c,()=>[],{...options,tvFilter:{enabled:true,scope:'all'}});
 const features=await withTV({scope:'features'});assert.deepEqual(features.movies.map(m=>m.tmdbId),[7]);assert.deepEqual(features.shows.map(s=>s.tmdbId),[7,8]);
 const all=await withTV({releasedOnly:false});assert.deepEqual(all.shows.map(s=>s.tmdbId),[7,8,9,10]);
 assert.deepEqual((await withTV({scope:'features',offset:48})).shows,[]);
 advance(8);offline=true;const stale=await withTV();assert.ok(stale.stale);assert.deepEqual(stale.shows.map(s=>s.tmdbId),[7,8]);
 const count=calls.length;await service.shelf(record(studio),()=>[],{refresh:true});assert.deepEqual(calls.slice(count).map(([r])=>r),['discover/movie']);
 const partial=setup((r,p)=>r==='discover/movie'?{page:1,total_pages:1,results:[row(7)]}:Promise.reject(Error('TV down')));
 assert.ok((await partial.service.shelf(c,()=>[],{tvFilter:{enabled:true,scope:'all'}})).unavailableSources[0].includes('TV'));assert.equal((await partial.service.shelf(c,()=>[])).movies.length,1);
});
test('series ownership uses TV IDs or unambiguous title and first-air year, one card per series, never a local movie',async()=>{
 const {service,art}=setup(r=>r.includes('/tv_credits')?{cast:[seriesRow(1,'Show'),seriesRow(2,'Remake'),seriesRow(3,'Remake'),seriesRow(4,'Original name'),seriesRow(5,'Animated')]}:{cast:[]});
 const files=[file('film','Show'),file('series','Show',2010,'series'),file('series','Show',2011,'series'),file('ambiguous','Remake',2010,'series'),{...file('renamed','Original name',2018,'series'),relative:'Original name (2010)/Season 4/Ep.mkv'},file('wrong','Animated',2010,'series')];
 art.metadata.film={media:'movie',tmdbId:1};art.metadata.wrong={media:'tv',tmdbId:999};
 const result=await service.shelf(record(actor),()=>files,{tvFilter:{enabled:true,scope:'all'}});assert.deepEqual(result.owned,['series','renamed']);assert.deepEqual(result.shows.map(s=>s.tmdbId),[2,3,5]);
});
test('mixed missing cards keep film and TV IDs distinct, discard old link selections and update after a TV import',async()=>{
 const pending=[],f=createFilmography((id,opts)=>new Promise(ok=>pending.push({opts,ok})),()=>{},undefined,async()=>{});
 const lib={profile:{id:'main'},items:[],artwork:{}},result={movies:[{tmdbId:1,title:'Movie'}],shows:[{tmdbId:1,media:'tv',title:'My show',releaseDate:'2001-01-01'}],nextOffset:48};
 const a=f.open('shelf',lib,'features',true,true,'studio:2+tv|actor:1',true);pending[0].ok(result);await tick();assert.equal(a.titles.length,2);
 assert.equal(f.title('tmdb-missing:1').kind,'movie');assert.equal(f.title('tmdb-missing:tv:1').kind,'series');assert.equal(f.title('tmdb-missing:tv:1').year,'2001');
 assert.equal(a.loading,true);assert.equal(pending[1].opts.offset,48);pending[1].ok({movies:[{tmdbId:2,title:'Page two'}],shows:[]});await tick();assert.equal(a.titles.length,3);
 f.refresh();const b=f.open('shelf',lib,'features',true,true,'studio:2|actor:1+tv',true);pending[3].ok({movies:[],shows:[]});pending[2].ok(result);await tick();
 assert.equal(b.titles.length,0);assert.equal(f.title('tmdb-missing:tv:1'),undefined);
 f.open('shelf',{...lib,items:[file('new','My show',2001,'series')]},'features',true,true,'studio:2|actor:1+tv',true);assert.equal(pending.length,5);
});
test('changing a collection source ignores late results and paging never credits the actor as director',async()=>{
 const pending=[],received=[],library={profile:{id:'p'},artwork:{},items:[]};
 const f=createFilmography((id,options)=>new Promise(done=>pending.push({options,done})),()=>{},(id,res)=>received.push(res.sourceName),async()=>{});
 f.open('c',library,'features',true,true,'actor:1');const s=f.open('c',library,'features',true,true,'studio:2');
 const result=(name,id,nextOffset)=>({sourceName:name,movies:[{tmdbId:id,title:'Example',releaseDate:'2020-10-10'}],nextOffset});
 pending[0].done(result('Wrong',3,null));pending[1].done(result('Current',4,48));await tick();
 assert.equal(pending[2].options.offset,48);pending[2].done(result('Current',5,null));await tick();
 assert.deepEqual(received,['Current','Current']);assert.equal(s.titles.length,2);assert.deepEqual(f.title('tmdb-missing:4').directors,[]);assert.equal(f.title('tmdb-missing:3'),undefined);
});

test('large studio searches resume after a rate limit without repeating successful pages or saving a partial list',async()=>{
 let busy=true;const retryAt=Date.now()+45000;
 const {service,calls,store}=setup((r,{page})=>{
  if(page===3&&busy)throw Object.assign(Error('please wait'),{retryAt});
  return {page,total_pages:7,results:[row(page)]};
 });
 await assert.rejects(service.catalogue(studio),e=>e.retryAt===retryAt);assert.equal(store.size,0);
 busy=false;assert.deepEqual((await service.catalogue(studio)).films.map(f=>f.tmdbId),[1,2,3,4,5,6,7]);
 assert.deepEqual(calls.map(([,p])=>p.page),[1,2,3,4,3,5,6,7]);assert.equal(service.studioPages.size,0);
});

test('a rate-limited batch stays retryable for movie types, show types and source lists',async()=>{
 for(const blocked of ['person/42/movie_credits','movie/1','tv/1']){
  let busy=true;const retryAt=Date.now()+45000;
  const {service,calls}=setup(r=>{
   if(r===blocked&&busy)throw Object.assign(Error('TMDB requested a pause'),{retryAt});
   if(r.endsWith('/movie_credits'))return {cast:[row(1)]};
   if(r.endsWith('/tv_credits'))return {cast:[seriesRow(1,'Series')]};
   return {id:1,type:'Scripted',genres:[],runtime:90};
  });
  const load=()=>service.shelf(record(actor),()=>[],{scope:'features',tvFilter:{enabled:true,scope:'scripted'}});
  await assert.rejects(load(),e=>e.retryAt===retryAt);busy=false;
  const page=await load();assert.deepEqual(page.progress,{checked:2,total:2});assert.equal(page.movies.length,1);assert.equal(page.shows.length,1);
  assert.equal(calls.filter(([r])=>r===blocked).length,2);
 }
});

test('collection batches count excluded titles, support mixed media and reuse completed type lookups',async()=>{
 const {service,calls}=setup(r=>{
  if(r.endsWith('/movie_credits'))return {cast:[1,2,3,4,5,6].map(i=>row(i))};
  if(r.endsWith('/tv_credits'))return {cast:[1,2,3,4].map(i=>seriesRow(i,'Show '+i))};
  const id=+r.split('/')[1];return r.startsWith('tv/')?{id,type:id<3?'Reality':'Scripted'}:{id,runtime:id<3?8:90,genres:[]};
 });
 const page=(offset,batchSize)=>service.shelf(record(actor),()=>[],{scope:'features',tvFilter:{enabled:true,scope:'scripted'},offset,batchSize});
 for(const size of [0,49,'12',1.2])await assert.rejects(page(0,size),/filters/);
 const first=await page(0,2);assert.deepEqual(first.progress,{checked:4,total:10});assert.deepEqual([first.movies,first.shows],[[],[]]);assert.equal(first.nextOffset,2);
 const second=await page(first.nextOffset,3);assert.deepEqual(second.progress,{checked:9,total:10});assert.deepEqual(second.movies.map(m=>m.tmdbId),[3,4,5]);assert.deepEqual(second.shows.map(m=>m.tmdbId),[3,4]);
 const last=await page(second.nextOffset,3);assert.equal(last.nextOffset,null);assert.deepEqual(last.progress,{checked:10,total:10});assert.deepEqual(last.movies.map(m=>m.tmdbId),[6]);
 const count=calls.length;await page(0,12);assert.equal(calls.length,count);
});

test('hidden titles keep page boundaries, skip detail requests, and reappear as owned after import',async()=>{
 const {service,calls,art,store,advance}=setup((r,p)=>{
  if(r.endsWith('/movie_credits'))return {cast:[1,2,3,4].map(i=>row(i))};
  if(r.endsWith('/tv_credits'))return {cast:[1,2,3,4].map(i=>seriesRow(i,'Show '+i))};
  const id=Number(r.split('/')[1]);
  if(p?.append_to_response==='aggregate_credits')return {id,type:'Scripted',production_companies:[],aggregate_credits:{cast:[{id:42}]}};
  return r.startsWith('tv/')?{id,type:'Scripted'}:{id,runtime:95,genres:[],status:'Released'};
 });
 const c=record(actor),files=[],excluded={movie:new Set([1,2]),tv:new Set([1,2,4])};
 const read=(options={})=>service.shelf(c,()=>files,{scope:'features',tvFilter:{enabled:true,scope:'scripted'},excluded,batchSize:2,...options});
 const ids=page=>[page.movies,page.shows].map(list=>list.map(t=>t.tmdbId));
 const start=await read();assert.deepEqual(ids(start),[[],[]]);assert.equal(start.nextOffset,2);assert.deepEqual(start.progress,{checked:4,total:8});
 assert.deepEqual(calls.map(([r])=>r),['person/42/movie_credits','person/42/tv_credits']);
 excluded.movie.add(3); // User hides another result while the next page is pending.
 const end=await read({offset:start.nextOffset});assert.deepEqual(ids(end),[[4],[3]]);assert.equal(end.nextOffset,null);
 assert.deepEqual(calls.slice(2).map(([r])=>r),['movie/4','tv/3']);
 for(const mode of ['refresh','expired','removed']){
  if(mode==='expired')advance(8);
  if(mode==='removed')store.clear();
  const page=await read({batchSize:8,refresh:mode==='refresh'});assert.deepEqual(ids(page),[[4],[3]]);
 }
 const revealed=await read({batchSize:8,excluded:undefined});assert.deepEqual(ids(revealed),[[1,2,3,4],[1,2,3,4]]);
 files.push(file('owned-film','Imported film'),file('owned-show','Imported show',2010,'series'));
 art.metadata['owned-film']={media:'movie',tmdbId:1};art.metadata['owned-show']={media:'tv',tmdbId:1};
 for(const options of [{},{excluded:undefined},{showMissing:false}]){
  const result=await read({batchSize:8,...options});assert.deepEqual(result.owned.sort(),['owned-film','owned-show']);
  assert.ok(ids(result).every(list=>!list.includes(1)));
 }
});
test('abandoning classification stops new movie and TV detail requests after the in-flight group',async()=>{
 for(const media of ['movie','tv']){
  const deferred=[],controller=new AbortController();
  const {service,calls}=setup(r=>{
   if(r.endsWith('/movie_credits'))return {cast:media==='movie'?Array.from({length:18},(_,i)=>row(i+1)):[]};
   if(r.endsWith('/tv_credits'))return {cast:Array.from({length:18},(_,i)=>seriesRow(i+1,'Show '+i))};
   const id=+r.split('/')[1];return new Promise(resolve=>deferred.push(()=>resolve({id,runtime:90,genres:[],type:'Scripted'})));
  });
  const options={scope:'features',tvFilter:{enabled:media==='tv',scope:'scripted'}};
  const finished=assert.rejects(service.shelf(record(actor),()=>[],options,controller.signal),{name:'AbortError'});
  await tick();assert.equal(deferred.length,media==='movie'?4:3);const count=calls.length;
  controller.abort();for(const resolve of deferred)resolve();await finished;await tick();assert.equal(calls.length,count);
 }
});

test('studio credit pagination stops for an abandoned shelf and continues for another subscriber',async()=>{
 for(const shared of [false,true]){
  let release;const {service,calls,store}=setup((r,{page})=>page===1?new Promise(done=>{release=()=>done({page,total_pages:5,results:[row(1)]});}):{page,total_pages:5,results:[row(page)]});
  const quit=new AbortController(),first=assert.rejects(service.catalogue(studio,false,'movie',quit.signal),{name:'AbortError'});
  const second=shared?service.catalogue(studio):null;
  quit.abort();release();await first;
  if(shared){assert.equal((await second).films.length,5);assert.equal(calls.length,5);}
  else{assert.equal(calls.length,1);assert.equal(store.size,0);}
 }
});

test('only one batch runs at a time and a Retry-After resumes the same offset, including after an empty batch',async()=>{
 const pending=[],pauses=[],lib={profile:{id:'p'},items:[],artwork:{}};
 const f=createFilmography((id,options,signal)=>new Promise((ok,no)=>pending.push({options,signal,ok,no})),()=>{},undefined,(ms,signal)=>new Promise(go=>pauses.push({ms,signal,go})));
 const open=(show=true)=>f.open('collection',lib,'features',true,show,'studio:1',true);
 const s=open();open();f.refresh();assert.equal(pending.length,1);
 pending[0].ok({movies:[],nextOffset:12,progress:{checked:12,total:29}});await tick();
 assert.equal(s.loading,true);assert.deepEqual(s.progress,{checked:12,total:29});assert.equal(pending.length,1);
 pauses.shift().go();await tick();assert.equal(pending[1].options.offset,12);
 pending[1].no(Object.assign(Error('slow down'),{retryAfterMs:45000}));await tick();
 const backoff=pauses.shift();assert.equal(backoff.ms,45000);assert.equal(s.waiting,true);assert.equal(open(),s);f.refresh();assert.equal(pending.length,2);
 backoff.go();await tick();assert.equal(pending[2].options.offset,12);
 pending[2].ok({movies:[{tmdbId:7,title:'A'}],nextOffset:24});await tick();
 pauses.shift().go();await tick();pending[3].ok({movies:[{tmdbId:7,title:'A'},{tmdbId:9,title:'B'}],progress:{checked:29,total:29}});await tick();
 assert.deepEqual(s.titles.map(t=>t.title),['A','B']);assert.equal(s.loading,false);assert.equal(s.waiting,false);assert.equal(pauses.length,0);
 f.refresh();pending[4].ok({movies:[{tmdbId:7,title:'A'}],nextOffset:12});await tick();assert.equal(s.titles.length,2,'old results remain during a refresh');
 pauses.shift().go();await tick();assert.equal(pending[5].options.refresh,false);
 pending[5].ok({movies:[{tmdbId:11,title:'C'}]});await tick();assert.equal(s.notice,'Found 1 new title.');assert.deepEqual(s.titles.map(t=>t.title),['A','C']);
 f.refresh();pending[6].ok({movies:[],nextOffset:12});await tick();const gap=pauses.shift();const off=open(false);
 assert.ok(gap.signal.aborted);gap.go();await tick();assert.equal(pending.length,8);
 pending[7].ok({movies:[],nextOffset:12});await tick();assert.equal(pauses.length,0);assert.equal(off.loading,false);
});

test('a non-advancing cursor or failed continuation stops safely and preserves displayed titles',async()=>{
 for(const fault of ['cursor','offline']){
  const lib={profile:{id:'p'},items:[]};let calls=0;
  const f=createFilmography(async()=>{if(++calls===1)return {movies:[{tmdbId:1,title:'First'}],nextOffset:12};if(fault==='offline')throw Error('Offline');return {movies:[],nextOffset:12};},()=>{},undefined,async()=>{});
  const state=f.open('s',lib,'features',true,true,'actor:1');await tick();assert.equal(calls,2);assert.equal(state.loading,false);assert.ok(state.error);assert.equal(state.titles.length,1);
 }
});
