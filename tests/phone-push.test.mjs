import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createPublicKey,verify} from 'node:crypto';
import {phonePush} from '../app/phone-push.mjs';

const movie='a'.repeat(24),episode='b'.repeat(24);
const android='https://fcm.googleapis.com/wp/test-phone:ABC-123_xyz';
const apple='https://web.push.apple.com/test-tablet_123';

async function fixture(t){
 const data=await mkdtemp(path.join(tmpdir(),'lunaflix-notify-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 const sent=[];
 const open=()=>phonePush(data,async(endpoint,request)=>{
  sent.push({endpoint,request});
  return new Response(null,{status:endpoint===apple?410:201});
 });
 return {sent,open};
}

test('player notifications are opt-in, profile and file specific, and survive a PC restart',async t=>{
 const {open,sent}=await fixture(t);
 const settings=open();
 const session={id:movie,profileId:'main'};
 await settings.notify([session]);
 assert.deepEqual(sent,[]);
 const key=settings.applicationKey();
 assert.equal(settings.register('main',android,[movie]),true);
 assert.equal(settings.register('guest',apple,[episode]),true);
 const push=open();
 assert.equal(push.applicationKey(),key);
 await push.notify([{id:movie,profileId:'guest'},{id:episode,profileId:'main'}]);
 assert.deepEqual(sent,[]);
 await push.notify([session,session]);
 assert.equal(sent.length,1);
 const {endpoint,request}=sent[0];
 assert.equal(endpoint,android);
 assert.equal(request.method,'POST');
 assert.equal(request.body,undefined);
 assert.equal(request.redirect,'error');
 assert.equal(request.headers['Content-Length'],'0');
 assert.equal(JSON.stringify(request.headers).includes(movie),false);
 const [,header,claims,signature,publicKey]=/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(request.headers.Authorization);
 assert.equal(publicKey,key);
 const payload=JSON.parse(Buffer.from(claims,'base64url'));
 assert.equal(payload.aud,new URL(android).origin);
 assert.ok(payload.exp>Date.now()/1000&&payload.exp<Date.now()/1000+86400);
 const bytes=Buffer.from(publicKey,'base64url');
 const jwk={kty:'EC',crv:'P-256',x:bytes.subarray(1,33).toString('base64url'),y:bytes.subarray(33).toString('base64url')};
 const verifier=createPublicKey({key:jwk,format:'jwk'});
 assert.ok(verify('sha256',Buffer.from(header+'.'+claims),{key:verifier,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')));
 assert.ok(push.register('guest',android,[movie]));
 await push.notify([session]);
 assert.equal(sent.length,1);
 await push.notify([{id:episode,profileId:'guest'}]);
 await open().notify([{id:episode,profileId:'guest'}]);
 assert.deepEqual(sent.map(m=>m.endpoint),[android,apple]);
 assert.ok(push.register('guest',android,[]));
 await open().notify([{id:movie,profileId:'guest'}]);
 assert.equal(sent.length,2);
});

test('phone registrations cannot direct server traffic to arbitrary URLs or carry paths',async t=>{
 const {open}=await fixture(t);
 const push=open();
 push.applicationKey();
 for(const endpoint of ['http://fcm.googleapis.com/wp/test','https://localhost/wp/test',
  'https://fcm.googleapis.com@other.test/wp/id','https://web.push.apple.com.example.org/id',
  'https://web.push.apple.com:9000/id',android+'?query',android+'/../other',android+'#hash',null]){
  assert.equal(push.register('main',endpoint,[movie]),false);
 }
 assert.equal(push.register('main',android,['film.mp4']),false);
 assert.equal(push.register('main',android,Array(2049).fill(movie)),false);
 assert.equal(push.register('main','https://fcm.googleapis.com/fcm/send/test:ABC_123',[movie]),true);
});
