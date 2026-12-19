import test from 'node:test';
import assert from 'node:assert/strict';

let launch=0;
function viewerFixture(t){
 const profiles=[{id:'main'},{id:'other'}].map(p=>({...p,avatar:{id:'fox'}}));
 const storage=()=>{
  const values=new Map();
  return {getItem:key=>values.get(key),setItem:(key,id)=>values.set(key,id)};
 };
 const local=storage();
 const element=()=>Object.assign(new EventTarget(),{dataset:{},classList:{remove(){},toggle(){}},
  focus(){},scrollIntoView(){this.revealed=true;},append(){},setAttribute(){},replaceChildren(...children){this.children=children;},
  removeAttribute(){},showModal(){this.open=true;},close(result){this.returnValue=result;this.open=false;}});
 const previous=new Map();
 function stub(name,value){
  if(!previous.has(name))previous.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
  Object.defineProperty(globalThis,name,{configurable:true,value});
 }
 t.after(()=>{for(const [name,descriptor] of previous){
  if(descriptor)Object.defineProperty(globalThis,name,descriptor);
  else delete globalThis[name];
 }});
 stub('localStorage',local);
 stub('Image',class {});
 stub('fetch',async(url,{headers}={})=>({ok:true,json:async()=>({
  profiles,profile:profiles.find(p=>p.id===headers?.['X-Lunaflix-Profile'])
 })}));
 async function start(layout='desktop',session=storage(),enterHome=()=>{}){
  const nodes=new Map();
  function querySelector(selector){
   if(!nodes.has(selector))nodes.set(selector,element());
   return nodes.get(selector);
  }
  stub('document',{documentElement:{dataset:{look:'cinema'}},querySelector,createElement:element,createElementNS:element,createTextNode:element});
  stub('location',{href:'http://localhost/?layout='+layout,reload(){this.reloaded=true;}});
  stub('sessionStorage',session);
  const viewers=await import('../app/public/viewers.js?launch='+ ++launch);
  await viewers.resolveViewer();
  viewers.connectViewers(null,enterHome);
  return {
   querySelector,
   viewer:viewers.viewerHeaders()['X-Lunaflix-Profile'],
   current:()=>viewers.viewerHeaders()['X-Lunaflix-Profile'],
   prompted:!!querySelector('#profilesDialog').open,
   choose:id=>{
    const list=querySelector('#viewerList');
    return list.onclick({target:{closest:()=>list.children.find(b=>b.dataset.viewer===id)}});
   }
  };
 }
 return {start,local,storage,profiles,stub};
}

test('desktop remembers a choice across launches while TV asks each session',async t=>{
 const {start,local,storage,profiles}=viewerFixture(t);
 const first=await start();
 assert.ok(first.prompted);
 await first.choose('other');
 const reopened=await start();
 assert.equal(reopened.viewer,'other');
 assert.equal(reopened.prompted,false);
 local.setItem('lunaflix.viewer.desk','deleted');
 assert.ok((await start()).prompted);
 const session=storage();
 await (await start('tv',session)).choose('other');
 assert.equal((await start('tv',session)).prompted,false);
 assert.ok((await start('tv')).prompted);
 profiles.pop();
 assert.equal((await start()).prompted,false);
});

test('Classic retains its original navigation on a profile change',async t=>{
 const {start}=viewerFixture(t);
 const app=await start();
 document.documentElement.dataset.look='classic';
 await app.choose('other');
 assert.equal(app.current(),'other');
 assert.ok(location.reloaded);
 assert.equal(app.querySelector('#profilesDialog').open,false);
});

test('Cinema enters Home in place only after loading the requested profile',async t=>{
 const {start,local,stub,profiles}=viewerFixture(t);
 const opened=[];
 const app=await start('tv',undefined,next=>opened.push(next));
 const dialog=app.querySelector('#profilesDialog');
 const key='lunaflix.viewer.tv';
 const requests=[];
 let reply;
 stub('fetch',async(url,{headers})=>{
  requests.push([url,headers['X-Lunaflix-Profile']]);
  return {ok:true,json:async()=>reply};
 });
 // A stale or missing viewer must never open another person's library.
 reply={profile:profiles[0]};
 await app.choose('other');
 assert.equal(app.current(),'main');
 assert.equal(local.getItem(key),undefined);
 assert.equal(app.querySelector('#viewerSwitchError').hidden,false);
 assert.ok(dialog.open);
 reply={profile:profiles[1],playback:{positions:{}}};
 const switching=app.choose('other');
 app.choose('main');
 assert.equal(app.current(),'main');
 assert.ok(app.querySelector('#viewerChooser').inert);
 await switching;
 assert.deepEqual(requests,Array(2).fill(['/api/library','other']));
 assert.deepEqual(opened,[reply]);
 assert.equal(app.current(),'other');
 assert.equal(local.getItem(key),'other');
 assert.equal(dialog.returnValue,'home');
 assert.equal(dialog.open,false);
 assert.ok(!location.reloaded);
});

test('canceling a slow profile switch keeps the current viewer and allows an immediate retry',async t=>{
 const {start,stub,profiles}=viewerFixture(t);
 const opened=[];
 const app=await start('desktop',undefined,next=>opened.push(next));
 const dialog=app.querySelector('#profilesDialog');
 let signal;
 const pending=Promise.withResolvers();
 stub('fetch',async(url,options)=>{signal=options.signal;return pending.promise;});
 const switching=app.choose('other');
 const cancel=new Event('cancel',{cancelable:true});
 dialog.dispatchEvent(cancel);
 assert.ok(cancel.defaultPrevented);
 assert.ok(signal.aborted);
 pending.resolve({ok:true,json:async()=>({profile:profiles[1]})});
 await switching;
 assert.equal(app.current(),'main');
 assert.deepEqual(opened,[]);
 assert.ok(dialog.open);
 assert.equal(app.querySelector('#viewerChooser').inert,false);
 assert.ok(app.querySelector('#viewerSwitchError').hidden);
 await app.choose('main');
 assert.deepEqual(opened,[undefined]);
 assert.equal(dialog.returnValue,'home');
 assert.ok(!location.reloaded);
});

test('profile focus stays in view and Escape steps out of each editing screen',async t=>{
 const {start}=viewerFixture(t);
 const {querySelector,choose}=await start('tv');
 const dialog=querySelector('#profilesDialog');
 assert.ok(querySelector('#viewerList [aria-pressed=true]').revealed);
 querySelector('#manageViewers').onclick();
 choose('other');
 assert.equal(dialog.dataset.mode,'edit');
 querySelector('#viewerDelete').onclick();
 for(const mode of ['edit','manage','choose']){
  const event=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'});
  dialog.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(dialog.dataset.mode,mode);
  assert.ok(querySelector('#viewerWarning').hidden);
 }
 // Leave the final dismissal to the native dialog.
 assert.ok(dialog.dispatchEvent(new Event('cancel',{cancelable:true})));
});
