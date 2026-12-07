import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorReview} from '../app/director-review.mjs';
import {directorCounts,includeLinkedDirectors} from '../app/public/director-links.js';

const movie=(id,folder='')=>({id,kind:'movie',collections:[folder],files:[{groupId:id,kind:'movie',relative:(folder?folder+'/':'')+id+'.mkv'}]});
const credit=name=>({name,shelf:name});
function fixture(store,art){
 return new DirectorReview((k,v)=>structuredClone(store[k]??v),(k,v)=>store[k]=v,art);
}

test('director credits are independent of file location, shelf choices and number of editions',()=>{
 const groups=[movie('root','Loose movies'),movie('another','Old folder'),movie('copy'),movie('third','Ana Lopez'),movie('unmatched','Unsorted'),movie('manual','A Real Folder'),{id:'tv',kind:'series',collections:['TV series']}];
 const credits={root:[credit('Ana López'),credit('Jo Reed')],another:[credit('Ana López')],copy:[credit('Ana López')],third:[credit('Ana López'),credit('Mo Sun')]};
 const art={root:{tmdbId:10},another:{tmdbId:11},copy:{tmdbId:10},third:{tmdbId:12}};
 const original=structuredClone(groups[0].files);
 includeLinkedDirectors(groups,{third:[]},credits);
 assert.deepEqual(groups[0].directors,['Ana López','Jo Reed']);assert.deepEqual(groups[0].collections,groups[0].directors);
 assert.deepEqual(groups[1].collections,['Ana López']);assert.deepEqual(groups[3].collections,['Ana López']);
 assert.deepEqual(groups[3].directors,['Ana López','Mo Sun'],'a shelf opt-out does not erase a credit');
 assert.deepEqual(groups[4].collections,[]);assert.deepEqual(groups[5].directors,['A Real Folder']);
 assert.deepEqual(groups[6].collections,['TV series']);assert.equal(groups[6].directors,undefined);
 assert.deepEqual(groups[0].files,original);assert.equal(groups.length,7);
 assert.deepEqual(Object.fromEntries(directorCounts(groups,art)),{'Ana López':3,'Jo Reed':1,'A Real Folder':1});
});

test('cached credits work offline, follow the current match and distinguish people with the same name',()=>{
 const store={directorPeople:{21:[{id:7,name:'Sam Hill'}],22:[{id:8,name:'Sam Hill'}]},directorCache:{23:['Jo Reed']}};
 const art={metadata:{a:{tmdbId:21},b:{tmdbId:22},c:{tmdbId:23},tv:{tmdbId:21,media:'tv'}},api:()=>assert.fail('should not need the network')};
 const files=['a','b','c','tv'].map(groupId=>({kind:groupId==='tv'?'series':'movie',groupId}));
 const review=fixture(store,art),before=review.catalogue(files);
 assert.deepEqual(before.a,[{name:'Sam Hill',shelf:'Sam Hill (TMDB 7)'}]);assert.equal(before.b[0].shelf,'Sam Hill (TMDB 8)');
 assert.deepEqual(before.c,[credit('Jo Reed')]);assert.equal(before.tv,undefined);
 art.metadata.a.tmdbId=23;assert.deepEqual(review.catalogue(files).a,[credit('Jo Reed')]);
});

test('background lookup backfills every matched movie once and retries unavailable credits without changing matches',async()=>{
 const store={directorCache:{1:['Already Known']},directorPeople:{2:[]}},calls=[];
 const art={metadata:{a:{tmdbId:1},b:{tmdbId:2},c:{tmdbId:3},d:{tmdbId:3},e:{tmdbId:4},s:{tmdbId:5,media:'tv'}},async api(route){
  const id=Number(route.split('/')[1]);calls.push(id);
  if(id===4&&calls.filter(n=>n===4).length===1)throw Error('Offline');
  return {crew:[{id,job:'Director',name:'Director '+id},{id:99,job:'Writer',name:'A Writer'}]};
 }};
 const original=structuredClone(art.metadata);
 const files=Object.keys(art.metadata).map(groupId=>({groupId,kind:groupId==='s'?'series':'movie'}));
 const review=fixture(store,art),totals=[];let done=0;
 const run=retry=>review.syncCatalogue(files,retry,n=>totals.push(n),()=>done++);
 await assert.rejects(run(false),/Offline/);assert.deepEqual(calls,[3,4]);assert.equal(review.catalogue(files).e,undefined);
 await run(false);await run(false);await run(true);
 assert.deepEqual(calls,[3,4,4,2]);assert.deepEqual(totals,[2,1,0,1]);assert.equal(done,4);
 assert.deepEqual(review.catalogue(files).b,[credit('Director 2')]);assert.deepEqual(art.metadata,original);
});
