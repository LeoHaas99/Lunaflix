import test from 'node:test';
import assert from 'node:assert/strict';
import {continueFor,continueList} from '../app/public/continue.js';

test('Continue watching filters and sorts movies, episodes and up next together',()=>{
 const groups=[
  {title:'B',kind:'movie',files:[{id:1}]},
  {title:'A',kind:'series',files:[{id:2}]},
  {title:'C',kind:'series',files:[{id:3,season:1,episode:1},{id:4,season:1,episode:2}]},
  {title:'D',kind:'movie',files:[{id:5}]}
 ];
 const positions={
  1:{rank:1,inProgress:true,duration:4500,position:1800},
  2:{rank:2,inProgress:true,duration:1800,position:1200},
  3:{rank:0,completed:true}
 };
 const titles=(kind,sort)=>continueList(groups,g=>continueFor(g,positions),kind,sort).map(g=>g.title);
 assert.deepEqual(titles('all','recent'),['C','B','A']);
 assert.deepEqual(titles('all','remaining'),['A','B','C']);
 assert.deepEqual(titles('series','oldest'),['A','C']);
 assert.deepEqual(titles('movie','recent'),['B']);
 assert.deepEqual(titles('all','title'),['A','B','C']);
 positions[4]={duration:600};
 assert.deepEqual(titles('all','remaining'),['C','A','B']);
});
