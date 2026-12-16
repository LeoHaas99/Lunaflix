import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {setupInstall} from '../app/public/phone-settings.js';
import {updateChecker} from '../app/updates.mjs';
import {watchUpdates} from '../app/public/updates.js';

test('update banner stays hidden when current, announces releases and asks stale windows to reopen',async t=>{
 const notice={},status={};
 const document=new EventTarget();
 document.getElementById=id=>id==='update-notice'?notice:status;
 globalThis.document=document;
 t.after(()=>delete globalThis.document);
 let refresh,now=1_000_000;
 t.mock.method(Date,'now',()=>now);
 t.mock.method(globalThis,'setInterval',fn=>{refresh=fn;});
 let version='1.0.0',latest=version;
 t.mock.method(globalThis,'fetch',async()=>Response.json({version,latest,available:latest!==version}));
 watchUpdates();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(notice.hidden,true);
 assert.match(status.textContent,/Up to date/);
 latest='1.1.0';
 now+=300_000;
 await refresh();
 assert.equal(notice.hidden,false);
 assert.match(notice.textContent,/1\.1\.0 is available/);
 version=latest;
 now+=300_000;
 await refresh();
 assert.match(notice.textContent,/Reopen/);
});

function phone(userAgent,standalone=false){
 const win=Object.assign(new EventTarget(),{navigator:{userAgent},matchMedia:()=>({matches:standalone})});
 const button={},help={};
 setupInstall(win,button,help);
 return {win,button,help};
}

test('manual Apple install, HTTP guidance and standalone mode',async()=>{
 const apple=phone('iPhone');
 await apple.button.onclick();
 assert.match(apple.help.textContent,/Safari.*Share.*Add to Home Screen/);
 const android=phone('Android');
 await android.button.onclick();
 assert.match(android.help.textContent,/HTTPS.*Create shortcut/);
 assert.equal(phone('Android',true).button.hidden,true);
});

test('Android installation uses each prompt once and handles dismissal',async()=>{
 const {win,button,help}=phone('Android');
 let count=0;
 const event=Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{
  prompt(){count++;},userChoice:Promise.resolve({outcome:'dismissed'})
 });
 win.dispatchEvent(event);
 assert.ok(event.defaultPrevented);
 await button.onclick();
 await button.onclick();
 assert.equal(count,1);
 assert.match(help.textContent,/Chrome/);
 win.dispatchEvent(new Event('appinstalled'));
 assert.equal(button.hidden,true);
});

test('offline navigation offers retry, then returns live HTML and never intercepts library requests',async()=>{
 const script=await readFile(new URL('../app/public/phone-worker.js',import.meta.url),'utf8');
 let handler,online=false;
 vm.runInNewContext(script,{URL,AbortSignal,Response,self:{addEventListener(type,fn){handler=fn;}},
  fetch:async()=>{if(!online)throw Error();return new Response('live');}});
 function visit(path,mode='navigate'){
  let result;
  handler({request:{mode,url:'https://lunaflix.local'+path,method:'GET'},respondWith(value){result=value;}});
  return result;
 }
 assert.equal(visit('/api/catalogue'),undefined);
 assert.equal(visit('/','cors'),undefined);
 assert.match(await (await visit('/')).text(),/home Wi-Fi.*<a href="\/">Try again/s);
 online=true;
 assert.equal(await (await visit('/')).text(),'live');
});

test('update checks share requests and compare numeric versions, tolerating invalid or offline responses',async()=>{
 for(const latest of ['0.10.0','0.9.1','0.9.0','0.8.20','1.0.0','invalid',null]){
  let calls=0;
  const check=updateChecker('0.9.0',async()=>{calls++;if(!latest)throw Error();return new Response(latest+'\n');});
  const [result]=await Promise.all([check(),check()]);
  assert.equal(calls,1);
  assert.equal(result.available,['0.10.0','0.9.1','1.0.0'].includes(latest));
  assert.equal(result.latest,latest==='invalid'?null:latest);
 }
});
