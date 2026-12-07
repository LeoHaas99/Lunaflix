import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorReview} from '../app/director-review.mjs';
import {DirectorFilmography,missingFilms} from '../app/director-filmography.mjs';
import {createFilmography,filmSearchURL} from '../app/public/director-filmography.js';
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
 assert.equal(view.movie('tmdb-missing:52').year,'2026');assert.equal(view.movie('tmdb-missing:51'),undefined);
 view.open('B',{...library,items:[item('n','New','2026')]});assert.equal(calls.length,3);
 view.open(null,library);pending[2].no(Error('offline'));await tick();assert.equal(draws,1);
 const c=view.open('C',library);pending[3].no(Error('offline'));await tick();assert.equal(c.error,'offline');view.retry();assert.equal(view.movie('tmdb-missing:52'),undefined);
});
test('the title button builds the requested encoded query and omits unknown years',()=>{
 assert.equal(filmSearchURL('Primetime','2026'),'https://thepiratebay.org/search.php?q=Primetime+2026&all=on&search=Pirate+Search&page=0&orderby=');
 for(const [title,year] of [['Café & Co. #2','1995'],['4+1?',null]]){
  const url=new URL(filmSearchURL(title,year));assert.equal(url.searchParams.get('q'),[title,year].filter(Boolean).join(' '));assert.equal(url.origin,'https://thepiratebay.org');
 }
});
