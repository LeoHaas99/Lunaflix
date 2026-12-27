import test from 'node:test';
import assert from 'node:assert/strict';
import {pauseUntil,providers,limits} from '../app/providers.mjs';

test('retry dates, epoch reset headers and usage countdowns use the latest applicable pause',()=>{
 const now=Date.UTC(2026,1,1);
 const headers=new Headers({'X-RateLimit-Remaining':'0','X-RateLimit-Reset':String(now/1000+45),
  'X-UsageLimit-Remaining':'0','X-UsageLimit-Reset':'30','Retry-After':new Date(now+20000).toUTCString()});
 assert.equal(pauseUntil(headers,now),now+45000);
 headers.delete('X-RateLimit-Reset');
 assert.equal(pauseUntil(headers,now),now+30000);
 headers.set('Retry-After',new Date(now+60000).toUTCString());
 assert.equal(pauseUntil(headers,now),now+60000);
});

test('per-provider pacing, Retry-After and daily reservations survive restart',async()=>{
 const db=new Map(),calls=[];let time=100000;
 const make=()=>providers(k=>structuredClone(db.get(k)),(k,v)=>db.set(k,structuredClone(v)),{
  now:()=>time,wait:async ms=>{time+=ms;},request:async url=>{
   calls.push([url,time]);return url==='pause'?new Response('',{status:429,headers:{'Retry-After':'40'}}):Response.json({});
  }
 });
 let p=make();
 await Promise.all(['a','b','pause'].map(url=>p.send('tmdb',url)));
 assert.deepEqual(calls.map(x=>x[1]),[100000,100250,100500]);
 p=make();await assert.rejects(p.send('tmdb','c'),e=>e.retryAt===140500);
 for(let i=0;i<limits.github[2];i++)await p.send('github','a');
 await assert.rejects(make().send('github','c'),/paused/);
 time=86400000;await make().send('github','c');
});
test('shared cache coalesces loads, caches absence, and retains stale records on outages',async()=>{
 const db=new Map();let now=0,n=0;
 const p=providers(k=>db.get(k),(k,v)=>db.set(k,v),{now:()=>now});
 const get=()=>p.cached('intro','episode',50,()=>++n);
 assert.deepEqual(await Promise.all([get(),get(),get()]),[1,1,1]);
 assert.equal(await get(),1);now=51;
 assert.equal(await p.cached('intro','episode',50,()=>{throw Error();}),1);
 assert.equal(await get(),1);
 await p.cached('intro','empty',100,()=>null,10);
 assert.equal(await p.cached('intro','empty',100,()=>2),null);
 now+=11;assert.equal(await p.cached('intro','empty',100,()=>2),2);
});
