import test from 'node:test';
import assert from 'node:assert/strict';
import {Profiles} from '../app/profiles.mjs';

const items=[
 {kind:'series',groupId:'show',season:1,id:'a'},{kind:'series',groupId:'show',season:1,id:'b'},
 {kind:'series',groupId:'show',season:2,id:'c'},{kind:'series',groupId:'show',season:0,id:'special'},
 {kind:'series',groupId:'show',season:null,id:'other'},{kind:'series',groupId:'second',season:1,id:'d'},
 {kind:'movie',groupId:'film',season:null,id:'movie'}
];
function setup(){
 let saved,writes=0,fail=false;
 const profiles=new Profiles((k,d)=>d,(_k,v)=>{if(fail)throw Error('Fixture write failed');saved=structuredClone(v);writes++;},items);
 const me=profiles.get(),guest=profiles.get(profiles.add('Guest').id);
 me.states={a:{watched:false,lastPlayed:'keep'},show:{watched:true,lastPlayed:'also keep'},c:{watched:true},d:{watched:false},movie:{watched:true}};
 me.positions.a={position:360,rank:0,duration:900};me.prompts=[{id:'a',key:'a'},{id:'b',key:'b'},{id:'c',key:'c'}];
 guest.states.b={watched:false};profiles.save();
 return {profiles,me,guest,writes:()=>writes,saved:()=>saved,fail:()=>{fail=true;}};
}
test('a season is one durable edit scoped to this profile and series',()=>{
 const f=setup(),{me,guest,profiles}=f,initial=f.writes(),beforeGuest=structuredClone(guest),pos=structuredClone(me.positions);
 assert.deepEqual(profiles.setSeasonWatched(me,'show',1,true,items),['a','b']);assert.equal(f.writes(),initial+1);
 assert.deepEqual(me.states,{a:{watched:true,lastPlayed:'keep'},b:{watched:true},show:{lastPlayed:'also keep'},c:{watched:true},d:{watched:false},movie:{watched:true}});
 assert.deepEqual(me.prompts,[{id:'c',key:'c'}]);assert.deepEqual(guest,beforeGuest);assert.deepEqual(me.positions,pos);
 assert.deepEqual(f.saved().people[0],me);
 profiles.setSeasonWatched(me,'show',1,false,items);assert.equal(f.writes(),initial+2);
 assert.equal(me.states.a.watched,false);assert.equal(me.states.b.watched,false);assert.equal(me.states.c.watched,true);assert.deepEqual(me.positions,pos);assert.deepEqual(guest,beforeGuest);
});
test('season zero and unnumbered episodes are different and invalid selections never save',()=>{
 const f=setup(),{me,profiles}=f,n=f.writes();
 for(const [group,season,watched] of [['film',null,true],['missing',1,true],['show',88,true]])assert.deepEqual(profiles.setSeasonWatched(me,group,season,watched,items),[]);
 for(const [group,season,watched] of [['',1,true],['show','1',true],['show',undefined,true],['show',-1,true],['show',1,'no']])
  assert.throws(()=>profiles.setSeasonWatched(me,group,season,watched,items),TypeError);
 assert.equal(f.writes(),n);
 assert.deepEqual(profiles.setSeasonWatched(me,'show',0,true,items),['special']);assert.equal(me.states.other,undefined);
 assert.deepEqual(profiles.setSeasonWatched(me,'show',null,false,items),['other']);assert.equal(me.states.special.watched,true);assert.equal(me.states.other.watched,false);
});
test('a failed season save leaves every episode and pending confirmation unchanged',()=>{
 const f=setup(),before=structuredClone(f.me),n=f.writes();f.fail();
 assert.throws(()=>f.profiles.setSeasonWatched(f.me,'show',1,true,items),/Fixture write failed/);
 assert.equal(f.writes(),n);assert.deepEqual(f.me,before);
});
