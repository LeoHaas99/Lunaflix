import assert from 'node:assert/strict';
import {DirectorReview} from '../app/director-review.mjs';
import {includeLinkedDirectors} from '../app/public/director-links.js';
import {cardPictures,createShelfSampler} from '../app/public/collections.js';
const db=new Map(),get=(k,v)=>structuredClone(db.get(k)??v),put=(k,v)=>db.set(k,structuredClone(v));
const first={id:77,name:'Director One'},second={id:78,name:'Director Two'},third={id:79,name:'Third Director'};
const files=[{kind:'movie',groupId:'f1',title:'Fixture Film',relative:'A.mkv'},{kind:'movie',groupId:'f2',title:'Solo film',relative:'B.mkv'},{kind:'movie',groupId:'f2',title:'Solo film',relative:'B.mp4'}];
const art={metadata:{f1:{tmdbId:105,media:'movie'},f2:{tmdbId:106,media:'movie'}},api(){throw Error('Unexpected network lookup')}};
put('directorPeople',{105:[first,second,third],106:[{id:80,name:'A Solo Director'}]});
const review=new DirectorReview(get,put,art);
const list=await review.preview(()=>files);assert.equal(list.groups.length,4);assert.ok(list.groups.every(g=>g.count===1));assert.equal(list.groups.filter(g=>g.movies[0].directors.length===3).length,3);assert.ok(list.groups.some(g=>g.name==='A Solo Director'));
const opt=await review.choices('f1',files);assert.deepEqual(opt.directors.map(d=>d.name),[first.name,second.name,third.name]);assert.deepEqual(opt.folders,[]);
const keys=opt.directors.slice(1).map(p=>p.key);
await assert.rejects(review.prepare('f1',{tmdbId:999,selected:keys},files),/match changed/);
await assert.rejects(review.prepare('f1',{tmdbId:105,selected:['person:999']},files),/credited/);
const plan=await review.prepare('f1',{tmdbId:105,selected:[...keys,keys[0]]},files);assert.deepEqual(review.links(),{});
files[0].relative='Director One/A.mkv';review.save('f1',plan);assert.deepEqual(review.links().f1,[second.name,third.name]);
const reopened=new DirectorReview(get,put,art);const after=await reopened.choices('f1',files);assert.equal(after.reviewed,true);assert.deepEqual(after.selected,keys);assert.deepEqual(after.folders,[first.name]);
const group={id:'f1',kind:'movie',collections:[first.name],files:[files[0]]},other={id:'f3',kind:'movie',collections:['DIRECTOR TWO'],files:[]},show={id:'tv',kind:'series',collections:['My show'],files:[]};
const groups=includeLinkedDirectors([group,other,show],{...reopened.links(),tv:['Never show'],f3:['Director Two']});
assert.deepEqual(groups.map(g=>g.collections),[[first.name,'DIRECTOR TWO',third.name],['DIRECTOR TWO'],['My show']]);assert.equal(group.files.length,1);
art.metadata.f1.tmdbId=999;assert.deepEqual(reopened.links(),{});await assert.rejects(async()=>reopened.save('f1',plan),/match changed/);
art.metadata.f1.tmdbId=105;reopened.save('f1',await reopened.prepare('f1',{tmdbId:105,selected:[]},files));assert.deepEqual(reopened.links(),{});assert.equal((await reopened.choices('f1',files)).reviewed,true);

let seed=61;const visit=createShelfSampler(()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32));
const ids=['a','b','c','d','e','tv','copied','missing'],titles=ids.map(id=>({id,kind:id==='tv'?'series':'movie'}));
const covers={a:{poster:'p-a',backdrop:'b-a'},b:{poster:'p-b'},c:{poster:'p-c'},d:{poster:'p-d',backdrop:'b-d'},e:{poster:'p-e'},tv:{poster:'p-tv'},copied:{poster:'p-a',backdrop:'b-a'}};
const sample=(mixed,ts=titles)=>cardPictures(ts,covers,mixed,'test',visit);
const sets=new Set(),posterOnly=new Set();
for(let n=0;n<35;n++){
 visit.enter(null);visit.enter('collections');
 const pick=sample(true),src=pick.map(p=>p.src);assert.equal(new Set(src).size,3);assert.ok(src.includes('p-tv'));assert.ok(!pick.some(p=>p.id==='missing'));
 assert.deepEqual(sample(true,titles.toReversed()).map(p=>p.src),src);visit.enter('collections');assert.deepEqual(sample(true).map(p=>p.src),src);
 sets.add(src.toSorted().join());for(const p of pick)if(p.id==='b'||p.id==='c'||p.id==='e')posterOnly.add(p.id);
 visit.enter('directors');const posters=sample(false);assert.equal(posters.length,3);assert.ok(posters.every(p=>p.src.startsWith('p-')));assert.equal(new Set(posters.map(p=>p.src)).size,3);
 const filtered=sample(false,[titles[0],titles.at(-2),titles.at(-1)]);assert.deepEqual(filtered.map(p=>p.src),['p-a']);
}
assert.ok(sets.size>4);assert.equal(posterOnly.size,3);assert.deepEqual(titles.map(t=>t.id),ids);
console.log('Passed one-film / three-director choices, solo filing, approved links across reloads, opt-out, rematch protection, shared file identity, and stable randomized artwork across 35 visits.');
