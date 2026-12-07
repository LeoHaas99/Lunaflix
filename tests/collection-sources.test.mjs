import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {CollectionSources,collectionSource} from '../app/collection-sources.mjs';
import {DirectorFilmography,matchFilmLibrary,creditMovies} from '../app/director-filmography.mjs';
import {createFilmography} from '../app/public/director-filmography.js';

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
 const c=record(actor,custom.members);await service.prepare(actor,custom);
 assert.deepEqual(service.describe(c,files),{...c,members:['show','offline','renamed','bilingual'],manualMembers:['show','offline']});
 const all=await service.shelf(c,()=>files);assert.deepEqual(all.owned,['renamed','bilingual']);assert.deepEqual(all.movies.map(f=>f.tmdbId),[3]);
 assert.deepEqual((await service.shelf(c,()=>files,{releasedOnly:false})).movies.map(f=>f.tmdbId),[3,4,5]);
 assert.deepEqual((await service.shelf(c,()=>files,{showMissing:false})).movies,[]);
 files.push(file('new','Missing'));assert.deepEqual((await service.shelf(c,()=>files)).movies,[]);
 await service.prepare(actor,c);assert.deepEqual(calls.map(c=>c[0]),['person/42/movie_credits']);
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
 const broken=setup(()=>({page:2,total_pages:1,results:[]}));await assert.rejects(broken.service.prepare(studio,null),/incomplete/);assert.equal(broken.store.size,0);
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
test('changing a collection source ignores late results and paging never credits the actor as director',async()=>{
 const pending=[],received=[],library={profile:{id:'p'},artwork:{},items:[]};
 const f=createFilmography((id,options)=>new Promise(done=>pending.push({options,done})),()=>{},(id,res)=>received.push(res.sourceName));
 f.open('c',library,'features',true,true,'actor:1');const s=f.open('c',library,'features',true,true,'studio:2');
 const result=(name,id,nextOffset)=>({sourceName:name,movies:[{tmdbId:id,title:'Example',releaseDate:'2020-10-10'}],nextOffset});
 pending[0].done(result('Wrong',3,null));pending[1].done(result('Current',4,48));await tick();
 f.more();assert.equal(pending[2].options.offset,48);pending[2].done(result('Current',5,null));await tick();
 assert.deepEqual(received,['Current','Current']);assert.equal(s.movies.length,2);assert.deepEqual(f.movie('tmdb-missing:4').directors,[]);assert.equal(f.movie('tmdb-missing:3'),undefined);
});
