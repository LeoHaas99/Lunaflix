import test from 'node:test';import assert from 'node:assert/strict';
import {WatchConfirmations,finished} from '../app/watch-confirmations.mjs';
test('completion waits for player exit, acknowledges once and permits another playback',()=>{
 const data={},get=(k,d)=>data[k]??d,put=(k,v)=>data[k]=structuredClone(v),q=new WatchConfirmations(get,put),item={id:'ep',groupId:'show',kind:'series'},items=[item];
 q.started(item,{position:0});const positions={ep:{position:1750,duration:1800}};
 assert.deepEqual(q.update(positions,items,{},true),[]);const prompts=q.update(positions,items,{},false);assert.equal(prompts.length,1);
 const reopened=new WatchConfirmations(get,put);assert.equal(reopened.update(positions,items,{},false).length,1);
 q.acknowledge(prompts[0].key);assert.deepEqual(q.update(positions,items,{},false),[]);
 q.started(item,{position:0});assert.equal(q.update(positions,items,{},false).length,1);
});
test('avoids starts, incomplete files, old unchanged endings and watched episodes',()=>{
 assert.equal(finished({position:1700,duration:1800}),true);assert.equal(finished({position:100,duration:1800}),false);assert.equal(finished({position:900,duration:1800}),false);
 const q=new WatchConfirmations((k,d)=>d,()=>{}),item={id:'ep',groupId:'show'};
 q.started(item,{position:1750});assert.deepEqual(q.update({ep:{position:1750,duration:1800}},[item],{},false),[]);
 q.started(item,{position:0});assert.deepEqual(q.update({ep:{position:1750,duration:1800}},[item],{ep:{watched:true}},false),[]);
});
