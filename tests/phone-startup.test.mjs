import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {checkPhone,supervisePhone,startPhoneServer} from '../app/phone.mjs';

async function runningPhone(t,handler,settings){
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-runtime-'));
 let starts=0,port=0;
 const service=supervisePhone(()=>{
  const generation=++starts;
  return createServer((req,res)=>handler(generation,res)).listen(port,'127.0.0.1');
 },data,settings);
 t.after(async()=>{service.close();await rm(data,{recursive:true,force:true});});
 await once(service.current,'listening');
 port=service.current.address().port;
 return {service,starts:()=>starts,async recovered(){
  for(let i=0;i<150&&!(starts>1&&service.current?.listening);i++)await wait(25);
  assert.equal(starts,2);
  assert.equal(service.current.address().port,port);
  await checkPhone(service.current);
  const status=JSON.parse(await readFile(path.join(data,'phone-startup.json'),'utf8'));
  assert.ok(status.recovered);
  return status;
 }};
}

function page(res){res.writeHead(200,{'Content-Type':'text/html'}).end('ready');}

test('unexpected close reopens the same phone port, deliberate shutdown stays stopped',async t=>{
 const {service,starts,recovered}=await runningPhone(t,(_,res)=>page(res));
 await checkPhone(service.current);
 service.current.close();
 assert.match((await recovered()).reason,/closed unexpectedly/);
 service.close();
 await wait(1100);
 assert.equal(starts(),2);
 assert.equal(service.current,undefined);
});

test('three stalled page requests restart a listener that still accepts connections',async t=>{
 let stalled=0;
 const {recovered}=await runningPhone(t,(generation,res)=>{
  if(generation===1){stalled++;return;}
  page(res);
 },{interval:30,recheck:20,probe:server=>checkPhone(server,200)});
 assert.equal((await recovered()).code,'ABORT_ERR');
 assert.equal(stalled,3);
});

test('healthy replies reset the failure count after a runtime error',async t=>{
 let requests=0;
 const {service,starts}=await runningPhone(t,(_,res)=>{
  if(++requests%3)res.writeHead(503).end();
  else page(res);
 },{interval:30,recheck:20});
 service.current.emit('error',Error('transient error'));
 for(let i=0;i<100&&requests<6;i++)await wait(20);
 assert.ok(requests>=6);
 assert.equal(starts(),1);
 assert.ok(service.current?.listening);
});

test('phone retries an occupied port, releases failed resources and serves after recovery',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-bind-'));
 const host='127.0.0.1';
 const busy=createServer().listen(0,host);
 await once(busy,'listening');
 const {port}=busy.address();
 let attempts=0,closed=0;
 const service=supervisePhone(()=>{
  attempts++;
  const server=createServer((req,res)=>res.end('ready'));
  server.once('close',()=>closed++);
  return server.listen(port,host);
 },data);
 t.after(async()=>{service.close();busy.close();await rm(data,{recursive:true,force:true});});
 const status=async()=>JSON.parse(await readFile(path.join(data,'phone-startup.json'),'utf8'));
 for(let i=0;i<50&&!closed;i++)await wait(20);
 assert.equal(closed,1);
 assert.equal(service.current,undefined);
 assert.equal((await status()).code,'EADDRINUSE');
 await new Promise(resolve=>busy.close(resolve));
 for(let i=0;i<100&&!service.current?.listening;i++)await wait(30);
 assert.equal(service.current?.listening,true);
 assert.equal(attempts,2);
 assert.ok((await status()).recovered);
 assert.equal(await (await fetch(`http://${host}:${port}/`)).text(),'ready');
});

test('adapter startup errors back off, and stopping cancels a pending retry',async t=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'lunaflix-adapter-'));
 t.after(()=>rm(data,{recursive:true,force:true}));
 t.mock.timers.enable({apis:['setTimeout']});
 let attempts=0;
 const service=supervisePhone(()=>{attempts++;throw Error('Adapter offline');},data);
 for(const delay of [1000,2000,4000,8000,16000,32000,60000,60000]){
  const before=attempts;
  t.mock.timers.tick(delay-1);
  assert.equal(attempts,before);
  t.mock.timers.tick(1);
  assert.equal(attempts,before+1);
 }
 service.close();
 t.mock.timers.tick(60000);
 assert.equal(attempts,9);
});

test('invalid phone settings stay disabled',()=>{
 assert.equal(startPhoneServer({host:'192.168.1.2',port:47832,accessMode:'HomeNetwork'}),undefined);
 assert.equal(startPhoneServer({host:'0.0.0.0',port:47832,password:'a long phone access code'}),undefined);
});
