import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {CollectionSources,collectionSource,sourcesForSave} from '../app/collection-sources.mjs';
import {DirectorFilmography,matchFilmLibrary,creditMovies} from '../app/director-filmography.mjs';
import {collectionLinks,sourceKey} from '../app/public/collection-links.js';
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
 const c=record(actor,custom.members);await service.prepare([actor],custom);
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
 const first=await service.shelf(c,()=>files,{scope:'features'});assert.equal(first.nextOffset,48);assert.equal(first.movies.length,47);
 const second=await service.shelf(c,()=>files,{scope:'features',offset:first.nextOffset});assert.equal(second.nextOffset,null);assert.deepEqual(second.movies.map(f=>f.tmdbId),[50,51,52]);
 assert.ok(!calls.some(([r])=>r==='movie/1'));assert.equal(calls.length,52);
});
const seriesRow=(id,name,date='2010-04-05')=>({id,name,original_name:name,first_air_date:date,poster_path:'/show.jpg',overview:'A TV series'});
const tv=s=>({...s,includeTV:true});
test('TV selection is stored independently on every link and older saves preserve it by type and ID',()=>{
 const actorB={...actor,tmdbId:52},studioB={...studio,tmdbId:53},saved=[tv(studio),actor,studioB,tv(actorB)];
 const old={source:saved[0],sources:saved};
 assert.deepEqual(sourcesForSave({sources:[actorB,studioB,actor,studio]},old),[tv(actorB),studioB,actor,tv(studio)]);
 assert.deepEqual(sourcesForSave({source:studio},old),saved);
 assert.deepEqual(sourcesForSave({source:studio},record(tv(studio))),[tv(studio)]);
 assert.deepEqual(sourcesForSave({sources:[{...studio,includeTV:false},tv(actor),tv(studioB)]},old),[studio,tv(actor),tv(studioB)]);
 assert.deepEqual(sourcesForSave({sources:[actor,tv(actor)]},null),[tv(actor)]);
 for(const val of [1,'true',null])assert.throws(()=>sourcesForSave({sources:[{...actor,includeTV:val}]},old),/TV shows/);
 assert.deepEqual(sourcesForSave({sources:[]},old),[]);
});
test('only checked sources fetch TV credits, returning a show once across studios and cast while preserving all movies',async()=>{
 const studioB={...studio,tmdbId:2,name:'Studio B'},actorB={...actor,tmdbId:3,name:'Actor B'};
 const {service,art,calls}=setup((route,p)=>{
  if(route==='discover/movie')return {page:p.page,total_pages:1,results:[row(Number(p.with_companies))]};
  if(route.endsWith('/movie_credits'))return {cast:[row(Number(route.split('/')[1])+100)]};
  if(route==='discover/tv'){
   assert.equal(p.include_null_first_air_dates,'true');assert.equal(p.sort_by,'first_air_date.asc');
   return {page:p.page,total_pages:2,results:p.page===1?[seriesRow(42,'Shared show'),seriesRow(10+Number(p.with_companies),'Studio show')]:[seriesRow(42,'Other spelling'),seriesRow(77,'Two seasons')]};
  }
  if(route.endsWith('/tv_credits'))return {cast:[seriesRow(42,'Shared show'),seriesRow(15+Number(route.split('/')[1]),'Cast show')],crew:[seriesRow(199,'Only produced this show')]};
  throw Error(route);
 });
 const files=[file('localfilm','Unrelated'),file('ep1group','Translated',2010,'series'),file('ep1group','Translated',2010,'series'),file('pintv','Handpicked',2010,'series')];
 art.metadata.localfilm={media:'movie',tmdbId:42};art.metadata.ep1group={media:'tv',tmdbId:77};
 const c={...record(studio,['pintv']),sources:[studio,actor,studioB,actorB]};
 await service.prepare(c.sources,null);const off=await service.shelf(c,()=>files);
 assert.deepEqual(off.owned,['localfilm']);assert.equal(off.shows,undefined);assert.equal(calls.length,4);
 const first={...c,sources:[tv(studio),actor,studioB,tv(actorB)]};
 await service.prepare(first.sources,c);
 const visible=await service.shelf(first,()=>files);
 assert.deepEqual(visible.shows.map(m=>m.tmdbId),[42,52,18]);assert.deepEqual(visible.movies.map(m=>m.tmdbId),[142,2,103]);
 assert.deepEqual(visible.owned,['localfilm','ep1group']);assert.deepEqual(service.describe(first,files).members,['pintv','localfilm','ep1group']);
 assert.equal(visible.shows[0].media,'tv');assert.equal(visible.shows[0].releaseDate,'2010-04-05');assert.match(visible.shows[0].poster,/show\.jpg$/);
 assert.deepEqual(calls.filter(([r])=>r==='discover/tv').map(([,p])=>p.with_companies),['42','42']);
 assert.deepEqual(calls.filter(([r])=>r.endsWith('/tv_credits')).map(([r])=>r),['person/3/tv_credits']);
 const second={...c,sources:[studio,tv(actor),tv(studioB),actorB]};
 const next=await service.shelf(second,()=>files);
 assert.deepEqual(next.shows.map(s=>s.tmdbId).sort((a,b)=>a-b),[12,42,57]);
 const count=calls.length;const hidden=await service.shelf(second,()=>files,{showMissing:false});assert.deepEqual(hidden.shows,[]);assert.deepEqual(hidden.movies,[]);assert.deepEqual(hidden.owned,next.owned);assert.equal(calls.length,count);
 const imported=[...files,file('the-show','My folder',2014,'series')];art.metadata['the-show']={media:'tv',tmdbId:42};
 assert.ok(service.describe(second,imported).members.includes('the-show'));assert.ok(!(await service.shelf(second,()=>imported)).shows.some(s=>s.tmdbId===42));
 assert.deepEqual(service.describe(c,imported).members,['pintv','localfilm']);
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
 const features=await service.shelf(c,()=>[],{scope:'features'});assert.deepEqual(features.movies.map(m=>m.tmdbId),[7]);assert.deepEqual(features.shows.map(s=>s.tmdbId),[7,8]);
 const all=await service.shelf(c,()=>[],{releasedOnly:false});assert.deepEqual(all.shows.map(s=>s.tmdbId),[7,8,9,10]);
 assert.deepEqual((await service.shelf(c,()=>[],{scope:'features',offset:48})).shows,[]);
 advance(8);offline=true;const stale=await service.shelf(c,()=>[]);assert.ok(stale.stale);assert.deepEqual(stale.shows.map(s=>s.tmdbId),[7,8]);
 const count=calls.length;await service.shelf(record(studio),()=>[],{refresh:true});assert.deepEqual(calls.slice(count).map(([r])=>r),['discover/movie']);
 const partial=setup((r,p)=>r==='discover/movie'?{page:1,total_pages:1,results:[row(7)]}:Promise.reject(Error('TV down')));
 assert.ok((await partial.service.shelf(c,()=>[])).unavailableSources[0].includes('TV'));assert.equal((await partial.service.shelf(c,()=>[])).movies.length,1);
});
test('series ownership uses TV IDs or unambiguous title and first-air year, one card per series, never a local movie',async()=>{
 const {service,art}=setup(r=>r.includes('/tv_credits')?{cast:[seriesRow(1,'Show'),seriesRow(2,'Remake'),seriesRow(3,'Remake'),seriesRow(4,'Original name'),seriesRow(5,'Animated')]}:{cast:[]});
 const files=[file('film','Show'),file('series','Show',2010,'series'),file('series','Show',2011,'series'),file('ambiguous','Remake',2010,'series'),{...file('renamed','Original name',2018,'series'),relative:'Original name (2010)/Season 4/Ep.mkv'},file('wrong','Animated',2010,'series')];
 art.metadata.film={media:'movie',tmdbId:1};art.metadata.wrong={media:'tv',tmdbId:999};
 const result=await service.shelf(record(tv(actor)),()=>files);assert.deepEqual(result.owned,['series','renamed']);assert.deepEqual(result.shows.map(s=>s.tmdbId),[2,3,5]);
});
test('mixed missing cards keep film and TV IDs distinct, discard old link selections and update after a TV import',async()=>{
 const pending=[],f=createFilmography((id,opts)=>new Promise(ok=>pending.push({opts,ok})),()=>{});
 const lib={profile:{id:'main'},items:[],artwork:{}},result={movies:[{tmdbId:1,title:'Movie'}],shows:[{tmdbId:1,media:'tv',title:'My show',releaseDate:'2001-01-01'}],nextOffset:48};
 const a=f.open('shelf',lib,'features',true,true,'studio:2+tv|actor:1',true);pending[0].ok(result);await tick();assert.equal(a.titles.length,2);
 assert.equal(f.title('tmdb-missing:1').kind,'movie');assert.equal(f.title('tmdb-missing:tv:1').kind,'series');assert.equal(f.title('tmdb-missing:tv:1').year,'2001');
 f.more();pending[1].ok({movies:[{tmdbId:2,title:'Page two'}],shows:[]});await tick();assert.equal(a.titles.length,3);
 f.refresh();const b=f.open('shelf',lib,'features',true,true,'studio:2|actor:1+tv',true);pending[3].ok({movies:[],shows:[]});pending[2].ok(result);await tick();
 assert.equal(b.titles.length,0);assert.equal(f.title('tmdb-missing:tv:1'),undefined);
 f.open('shelf',{...lib,items:[file('new','My show',2001,'series')]},'features',true,true,'studio:2|actor:1+tv',true);assert.equal(pending.length,5);
});
test('changing a collection source ignores late results and paging never credits the actor as director',async()=>{
 const pending=[],received=[],library={profile:{id:'p'},artwork:{},items:[]};
 const f=createFilmography((id,options)=>new Promise(done=>pending.push({options,done})),()=>{},(id,res)=>received.push(res.sourceName));
 f.open('c',library,'features',true,true,'actor:1');const s=f.open('c',library,'features',true,true,'studio:2');
 const result=(name,id,nextOffset)=>({sourceName:name,movies:[{tmdbId:id,title:'Example',releaseDate:'2020-10-10'}],nextOffset});
 pending[0].done(result('Wrong',3,null));pending[1].done(result('Current',4,48));await tick();
 f.more();assert.equal(pending[2].options.offset,48);pending[2].done(result('Current',5,null));await tick();
 assert.deepEqual(received,['Current','Current']);assert.equal(s.titles.length,2);assert.deepEqual(f.title('tmdb-missing:4').directors,[]);assert.equal(f.title('tmdb-missing:3'),undefined);
});
