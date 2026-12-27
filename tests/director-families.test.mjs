import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorFamilies} from '../app/director-families.mjs';
import {directorNameParts} from '../app/public/director-names.js';

const credit=(id,shelf)=>({key:'person:'+id,name:shelf,shelf});
const row=(id,label,alias,person='Q'+id)=>({
 id:{value:String(id)},person:{value:'http://www.wikidata.org/entity/'+person},
 ...(label&&{label:{value:label}}),...(alias&&{alias:{value:alias}})
});
const result=rows=>Response.json({results:{bindings:rows}});
function setup(reply,{store=new Map(),external=()=>null}={}){
 const queries=[],paths=[];
 let changes=0,configured=true;
 const art={
  status:()=>({configured}),
  async api(path){
   paths.push(path);
   const id=Number(path.split('/')[1]);
   return {id,wikidata_id:external(id)};
  }
 };
 const service=new DirectorFamilies((k,d)=>store.get(k)??d,(k,v)=>store.set(k,structuredClone(v)),art,()=>changes++,async(url,options)=>{
  const endpoint=new URL(url);
  const query=endpoint.searchParams.get('query');
  queries.push({url:endpoint,query,options});
  return reply(query);
 });
 return {service,store,queries,paths,changes:()=>changes,disconnect:()=>configured=false};
}

test('lookup runs once per ID in the background, using only public IDs and preserving credited spelling',async()=>{
 const people=[credit(11,'Bong Joon Ho'),credit(12,'Kleber Mendonça Filho'),credit(13,'Daniel Kwan'),
  credit(14,'Guillermo del Toro'),credit(15,'Renée O’Neil'),credit(16,'Kaouther Ben Hania')];
 const credits={privateFilm:people,second:[people[0],credit('18" bad','Private movie'),{key:'name:test',shelf:'Folder'}]};
 const {service,queries,paths,changes,store}=setup(()=>result([
  row(11,'Bong'),row(11,'Bong','Pong'),row(12,'Mendonca'),row(13,'Guan','Kwan'),
  row(14,'del Toro'),row(15,"O'Neil"),row(16)
 ]));
 const first=service.read(credits);
 assert.equal(first.familyLookupPending,true);
 assert.deepEqual(Object.keys(first.directorFamilies),[]);
 assert.equal(service.read(credits).familyLookupPending,true);
 await service.pending;
 const {directorFamilies,familyLookupPending}=service.read(credits);
 assert.equal(familyLookupPending,false);
 assert.deepEqual({...directorFamilies},{
  'Bong Joon Ho':'Bong','Kleber Mendonça Filho':'Mendonça','Daniel Kwan':'Kwan',
  'Guillermo del Toro':'del Toro','Renée O’Neil':'O’Neil'
 });
 assert.equal(directorNameParts('Kaouther Ben Hania',directorFamilies).family,'Ben Hania');
 assert.equal(changes(),1);
 assert.equal(queries.length,1);
 assert.equal(paths.length,0);
 const {url,query,options}=queries[0];
 assert.equal(url.origin,'https://query.wikidata.org');
 assert.match(query,/P4985/);assert.match(query,/P734/);assert.match(query,/"mul"/);
 assert.deepEqual(query.match(/"\d+"/g),['"11"','"12"','"13"','"14"','"15"','"16"']);
 assert.doesNotMatch(query,/Bong|private|Folder|18|bad/i);
 assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent']);
 assert.match(options.headers['User-Agent'],/Lunaflix/);
 assert.doesNotMatch(JSON.stringify(store.get('directorFamilyNames')),/privateFilm|Joon Ho|Daniel/);
 // A cold restart, changed credit and missing entry use the same saved cache.
 const restart=setup(()=>{throw Error('offline');},{store});
 assert.equal(restart.service.read({a:[credit(11,'Bong Joon-ho'),people[5]]}).directorFamilies['Bong Joon-ho'],'Bong');
 assert.equal(restart.queries.length,0);
});

test('only unlinked IDs need a reverse lookup and a broken TMDB link does not block another person',async()=>{
 const credits={a:[credit(1,'Gray Alice'),credit(2,'Ward Tom'),credit(3,'Sato Kim'),credit(4,'Marin Elle'),credit(5,'Young Kai')]};
 const {service,queries,paths}=setup(q=>q.includes('P4985')?result([row(1),row(2,'Ward')]):result([row(5,'Young',null,'Q900')]),{
  external:id=>{if(id===3)throw Error('unavailable');return id===5?'Q900':'Q4 ) bad';}
 });
 service.read(credits);await service.pending;
 assert.deepEqual(paths,['person/3/external_ids','person/4/external_ids','person/5/external_ids']);
 assert.equal(queries.length,2);
 assert.match(queries[1].query,/\("5" wd:Q900\)/);
 assert.doesNotMatch(queries[1].query,/bad/);
 assert.deepEqual({...service.read(credits).directorFamilies},{'Ward Tom':'Ward','Young Kai':'Young'});
 assert.equal(queries.length,2);
});

test('ambiguous people, partial words and unrelated surnames leave the generic rules in charge',async()=>{
 const credits={a:[credit(1,'Lee Jo'),credit(2,'Lee Jo'),credit(3,'Bo Boone'),credit(4,'Alex Bird'),
  credit(5,'Same Same'),credit(6,'Sam Lee'),credit(7,'Li Sora'),credit(8,'Bong Joon Ho'),credit(9,'Zed Mia')]};
 const {service}=setup(()=>result([row(1,'Lee'),row(2,'Jo'),row(3,'B'),row(4,'Jones'),row(5,'Same'),
  row(6,'Sam'),row(6,'Lee'),row(7,'Li'),row(7,'Li',null,'Q70'),row(8),row(9,'Zed'),row(9,'Another')]));
 service.read(credits);await service.pending;
 const {directorFamilies}=service.read(credits);
 assert.deepEqual({...directorFamilies},{'Zed Mia':'Zed'});
 assert.equal(directorNameParts('Bong Joon Ho',directorFamilies).family,'Ho');
});

test('a disconnected PC retains cached names and an outage or rate limit never wipes good data',async()=>{
 const store=new Map([['directorFamilyNames',{9:{labels:['Min'],aliases:[],expires:1}}]]);
 const credits={a:[credit(9,'Min Ji'),credit(10,'Sam Jones')]};
 const stopped=setup(()=>result([]),{store});
 stopped.disconnect();
 assert.equal(stopped.service.read(credits).directorFamilies['Min Ji'],'Min');
 assert.equal(stopped.queries.length,0);
 for(const reply of [()=>{throw Error('offline');},()=>Response.json({}),()=>result([row(50,'Wrong')]),
  ()=>new Response('',{status:429,headers:{'retry-after':'7200'}})]){
  const {service,queries,paths,changes}=setup(reply,{store});
  const start=Date.now();
  assert.equal(service.read(credits).directorFamilies['Min Ji'],'Min');
  await service.pending;
  assert.equal(service.read(credits).directorFamilies['Min Ji'],'Min');
  assert.equal(queries.length,1);assert.equal(paths.length,0);assert.equal(changes(),0);
  assert.equal(store.get('directorFamilyNames')[9].expires,1);
  assert.ok(service.retryAt>=start+15*60_000);
  if(service.retryAt>start+3600_000)assert.ok(service.retryAt>=start+7200_000);
 }
});

test('new credits join an active sync in batches and misses expire sooner than hits',async()=>{
 const credits={a:Array.from({length:101},(_,i)=>credit(i+1,'Director '+i))};
 const {service,queries,store}=setup(q=>result([...q.matchAll(/"(\d+)"/g)].map(([,id])=>row(id,id==='1'?null:'Director'))));
 service.read(credits);
 const more={b:[credit(200,'Director Example')]};
 service.read(more);
 await service.pending;
 assert.equal(queries.length,3);
 assert.equal(service.read(more).directorFamilies['Director Example'],'Director');
 const cache=store.get('directorFamilyNames');
 assert.equal(Object.keys(cache).length,102);
 assert.ok(cache[1].expires<cache[2].expires);
 cache[1].expires=0;
 const again=setup(()=>result([row(1,'Director')]),{store});
 again.service.read(credits);await again.service.pending;
 assert.deepEqual(again.queries[0].query.match(/"\d+"/g),['"1"']);
 assert.equal(again.service.read(credits).directorFamilies['Director 0'],'Director');
});
