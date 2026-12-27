import test from 'node:test';
import assert from 'node:assert/strict';
import {actorFilterCount,actorSelection} from '../app/public/actor-shelf.js';
import {missingTitle} from '../app/public/director-filmography.js';

const today='2026-03-03';
const credits=[
 {title:'Tomorrow',tmdbId:4,releaseDate:'2027-02-01',prominence:9},
 {title:'Guest',tmdbId:1,media:'tv',releaseDate:today,appearance:true,prominence:6},
 {title:'Western',tmdbId:1,groupId:'film',releaseDate:'2010-09-03',prominence:5},
 {title:'Adventure',tmdbId:2,releaseDate:'2010-01-02',prominence:7},
 {title:'Sitcom',tmdbId:2,groupId:'show',media:'tv',releaseDate:'2004-12-21',prominence:8},
 {title:'Early',tmdbId:5,groupId:'early',releaseDate:null,prominence:1},
 {title:'Unannounced',tmdbId:3,releaseDate:null,prominence:3}
];
function titleFor(entry){
 const kind=entry.media==='tv'?'series':'movie';
 return entry.groupId?{id:entry.groupId,title:entry.title,kind}:missingTitle(entry,kind);
}
const selection=(options,list=credits)=>actorSelection(list,options,titleFor,title=>{
 assert.ok(!title.missing);
 return title.id==='film';
},today);
const view=(options,list)=>selection(options,list).titles;
const titles=(options,list)=>view(options,list).map(t=>t.title);

test('All interleaves first air and release dates, keeping unknown dates last in either direction',()=>{
 const original=structuredClone(credits);
 assert.deepEqual(titles({sort:'newest'}),credits.map(t=>t.title));
 assert.deepEqual(titles({sort:'oldest'}),['Sitcom','Adventure','Western','Guest','Tomorrow','Early','Unannounced']);
 assert.deepEqual(titles({sort:'title'}),['Adventure','Early','Guest','Sitcom','Tomorrow','Unannounced','Western']);
 assert.deepEqual(titles({sort:'prominence'}),['Tomorrow','Sitcom','Adventure','Guest','Western','Unannounced','Early']);
 assert.deepEqual(credits,original);
});

test('the filmography badge counts changes from the profile, including cleared defaults',()=>{
 const filters={media:'movie',status:'',features:true,roles:true,owned:false,released:false};
 const saved={...filters,tab:'highlights',highlightsSort:'prominence',allSort:'newest'};
 assert.equal(actorFilterCount(filters,saved),0);
 assert.equal(actorFilterCount({...filters,roles:false},saved),1);
 assert.equal(actorFilterCount({...filters,media:'',features:false,owned:true},saved),3);
 assert.equal(actorFilterCount({...filters,media:'tv',features:false},saved),1);
 assert.equal(actorFilterCount({...filters,media:'tv',features:false},{...saved,media:'tv'}),0);
});

test('actor filters match catalogue watched status, local availability and release rules',()=>{
 assert.deepEqual(titles({status:'watched'}),['Western']);
 assert.deepEqual(titles({status:'unwatched',owned:true}),['Early','Sitcom']);
 assert.deepEqual(titles({status:'unwatched',released:true}),['Adventure','Early','Guest','Sitcom']);
 assert.deepEqual(titles({media:'tv',roles:true}),['Sitcom']);
 assert.deepEqual(titles({media:'movie',roles:true,released:true}),['Adventure','Early','Western']);
 assert.deepEqual(titles({media:'tv',status:'watched'}),[]);
 assert.deepEqual(view({sort:'newest'}).slice(1,3).map(t=>t.id),['tmdb-missing:tv:1','film']);
});

test('Feature films only filters movies while retaining both owned and missing TV credits',()=>{
 const films=credits.map(t=>({...t,feature:t.media!=='tv'&&[1,2,3].includes(t.tmdbId)}));
 films[3].appearance=true;
 const features={features:true,sort:'title'};
 assert.deepEqual(titles(features,films),['Adventure','Guest','Sitcom','Unannounced','Western']);
 assert.deepEqual(titles({...features,media:'movie'},films),['Adventure','Unannounced','Western']);
 assert.deepEqual(titles({...features,media:'tv'},films),['Guest','Sitcom']);
 assert.deepEqual(titles({...features,owned:true},films),['Sitcom','Western']);
 assert.deepEqual(titles({...features,roles:true},films),['Sitcom','Unannounced','Western']);
 assert.deepEqual(titles({...features,featured:true},films),['Western']);
 assert.equal(selection({media:'movie'}).checks.length,0);
 assert.deepEqual(selection({...features,owned:true,status:'watched'}).checks.map(t=>t.title),['Western']);
});

test('shows stay visible while movie checks are pending or unavailable and never trigger checks',()=>{
 const options={features:true,sort:'title'};
 assert.deepEqual(titles(options),['Guest','Sitcom']);
 assert.deepEqual(selection(options).checks.map(t=>t.title),['Tomorrow','Western','Adventure','Early']);
 assert.deepEqual(selection({...options,media:'tv'}).checks,[]);
 const failed=credits.map(t=>({...t,feature:null}));
 assert.deepEqual(titles({...options,featured:true},failed),['Sitcom']);
 assert.equal(selection({...options,media:'tv'},failed).unverified,false);
 assert.equal(selection(options,failed).unverified,true);
});

test('Highlights only checks contenders, backfills shorts and reuses verified features on All',()=>{
 const films=Array.from({length:30},(_,i)=>({tmdbId:i+1,title:'Movie '+i,releaseDate:today,prominence:i}));
 const options={features:true,featured:true,sort:'oldest'};
 const checked=[];
 for(;;){
  const {checks}=selection(options,films);
  if(!checks.length)break;
  assert.ok(checks.length<=4);
  for(const film of checks){
   checked.push(film.tmdbId);
   film.feature=film.tmdbId!==29;
  }
 }
 assert.deepEqual(checked,Array.from({length:15},(_,i)=>30-i));
 assert.equal(titles(options,films).length,14);
 const all={...options,featured:false};
 assert.deepEqual(selection(all,films).checks.map(t=>t.tmdbId),[1,2,3,4]);
 films[0].feature=null;
 assert.equal(selection(all,films).unverified,true);
 assert.equal(titles(all,films).length,14);
 assert.equal(titles({media:'movie'},films).length,30);
});

test('Highlights ranks matching roles before applying display order and respects TV and appearance filters',()=>{
 const options={featured:true,sort:'prominence'};
 assert.deepEqual(titles(options),['Adventure','Western']);
 assert.deepEqual(titles({...options,media:'tv'}),['Sitcom']);
 assert.deepEqual(titles({...options,media:'tv',roles:true},[credits[1]]),[]);
 assert.deepEqual(titles({...options,status:'watched'}),['Western']);
 const films=Array.from({length:20},(_,i)=>({tmdbId:i+1,title:'Movie '+i,prominence:i,releaseDate:(1980+i)+'-03-04'}));
 const top=titles(options,films);
 assert.equal(top.length,14);
 assert.deepEqual(titles({...options,sort:'oldest'},films),top.toReversed());
 assert.equal(top.at(-1),'Movie 6');
});

test('random order stays stable while narrowing and restoring the filmography',()=>{
 const options={sort:'random',ranks:new Map()};
 const all=view(options);
 assert.deepEqual(view({...options,media:'tv'}),all.filter(t=>t.kind==='series'));
 assert.deepEqual(view(options),all);
 assert.equal(options.ranks.size,credits.length);
});

test('movie orders use local runtimes and added dates and leave missing films at the end',()=>{
 const files={film:[{duration:3600,addedAt:10},{duration:7200,addedAt:30}],early:[{duration:4500,addedAt:20}]};
 const resolve=t=>({...titleFor(t),files:files[t.groupId]});
 const ordered=sort=>actorSelection(credits,{media:'movie',sort},resolve,()=>false,today).titles.map(t=>t.title);
 const byFilm=['Western','Early','Adventure','Tomorrow','Unannounced'];
 assert.deepEqual(ordered('shortest'),byFilm);
 assert.deepEqual(ordered('longest'),byFilm);
 assert.deepEqual(ordered('firstAdded'),byFilm);
 assert.deepEqual(ordered('lastAdded'),['Early','Western',...byFilm.slice(2)]);
});
