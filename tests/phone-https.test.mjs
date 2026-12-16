import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createPhoneServer} from '../app/phone.mjs';
import {phoneCertificate,setupServer} from '../app/phone-https.mjs';
import {phoneNameReply} from '../app/phone-name.mjs';

test('local name replies support multicast and one-shot mobile lookups',()=>{
 const host='192.168.1.10',remote={address:'192.168.1.20',port:5353};
 const query=Buffer.from('abcd00000001000000000000084c756e61666c6978056c6f63616c0000010001','hex');
 const reply=phoneNameReply(query,remote,host);
 assert.equal(reply.address,'224.0.0.251');
 assert.equal(reply.port,5353);
 assert.equal(reply.data.readUInt16BE(0),0);
 assert.deepEqual([...reply.data.subarray(-4)],[192,168,1,10]);
 assert.equal(phoneNameReply(reply.data,remote,host),undefined);
 const direct=phoneNameReply(query,{...remote,port:51327},host);
 assert.equal(direct.address,remote.address);
 assert.equal(direct.port,51327);
 assert.equal(direct.data.readUInt16BE(0),0xabcd);
 assert.deepEqual(direct.data.subarray(12,query.length),query.subarray(12));
 for(let len=0;len<query.length;len++)assert.equal(phoneNameReply(query.subarray(0,len),remote,host),undefined);
 query[30]=128;
 assert.equal(phoneNameReply(query,remote,host).address,remote.address);
 query[13]=65;
 assert.equal(phoneNameReply(query,remote,host),undefined);
 query[12]=192;
 assert.equal(phoneNameReply(query,remote,host),undefined);
});

test('HTTPS protects phone login and only the public certificate is available over HTTP',{skip:process.platform!=='win32'},async t=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'lunaflix-https-'));
 t.after(()=>rm(tmp,{recursive:true,force:true}));
 const host='127.0.0.1',dir=path.join(tmp,'tls');
 const script=fileURLToPath(new URL('../scripts/New-PhoneCertificate.ps1',import.meta.url));
 execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Directory',dir,'-Address',host],{windowsHide:true});
 const tls=phoneCertificate(dir,host);
 assert.ok(tls.onNetwork(host));
 assert.ok(!tls.onNetwork('192.168.0.5'));
 const password='https fixture access code';
 const app=createPhoneServer({host,tls,password,data:tmp,viewers:()=>[],artwork:()=>({}),items:()=>[]});
 const setup=setupServer(host,tls);
 for(const server of [app,setup]){
  server.listen(0,host);
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
 }
 const plain='http://'+host+':'+setup.address().port;
 assert.match(await (await fetch(plain)).text(),/https:\/\/lunaflix\.local/);
 const cert=await fetch(plain+'/Lunaflix-Home.cer');
 assert.deepEqual(Buffer.from(await cert.arrayBuffer()),tls.ca.raw);
 for(const route of ['/server.pfx','/api/catalogue','/phone.js'])assert.equal((await fetch(plain+route)).status,404);
 assert.equal((await fetch(plain+'/api/login',{method:'POST'})).status,403);

 const port=app.address().port,authority='lunaflix.local:'+port;
 function request(route,headers={},login=false){
  return new Promise((resolve,reject)=>{
   const req=https.request({host,port,path:route,method:login?'POST':'GET',ca:tls.ca.toString(),
    servername:headers.Host===host+':'+port?'':'lunaflix.local',headers:{Host:authority,...headers},agent:false},res=>{
     res.resume();
     res.on('end',()=>resolve(res));
    });
   req.on('error',reject);
   req.end(login?JSON.stringify({password}):undefined);
  });
 }
 assert.equal((await request('/api/catalogue',{Host:host+':'+port})).statusCode,401);
 assert.equal((await request('/api/catalogue',{Host:'other.local:'+port})).statusCode,403);
 assert.equal((await request('/api/login',{Origin:'http://'+authority},true)).statusCode,403);
 const login=await request('/api/login',{Origin:'https://'+authority},true);
 assert.equal(login.statusCode,200);
 const cookie=login.headers['set-cookie'][0];
 assert.match(cookie,/^__Host-lunaflix_phone=.*; Path=\/; HttpOnly; SameSite=Strict; Secure$/);
 assert.equal((await request('/api/catalogue',{Cookie:cookie.split(';')[0]})).statusCode,200);
 tls.onNetwork=()=>false;
 assert.equal((await request('/api/catalogue',{Cookie:cookie.split(';')[0]})).statusCode,403);
});
