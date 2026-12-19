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
  showModal(){this.open=true;},close(){this.open=false;}});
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
 stub('fetch',async()=>({ok:true,json:async()=>({profiles})}));
 async function start(layout='desktop',session=storage()){
  const nodes=new Map();
  function querySelector(selector){
   if(!nodes.has(selector))nodes.set(selector,element());
   return nodes.get(selector);
  }
  stub('document',{documentElement:{dataset:{look:'cinema'}},querySelector,createElement:element,createElementNS:element,createTextNode:element});
  stub('location',{href:'http://localhost/?layout='+layout,reload(){}});
  stub('sessionStorage',session);
  const viewers=await import('../app/public/viewers.js?launch='+ ++launch);
  await viewers.resolveViewer();
  viewers.connectViewers();
  return {
   querySelector,
   viewer:viewers.viewerHeaders()['X-Lunaflix-Profile'],
   prompted:!!querySelector('#profilesDialog').open,
   choose:id=>querySelector('#viewerList').onclick({target:{closest:()=>({dataset:{viewer:id}})}})
  };
 }
 return {start,local,storage,profiles};
}

test('desktop remembers a choice across launches while TV asks each session',async t=>{
 const {start,local,storage,profiles}=viewerFixture(t);
 const first=await start();
 assert.ok(first.prompted);
 first.choose('other');
 const reopened=await start();
 assert.equal(reopened.viewer,'other');
 assert.equal(reopened.prompted,false);
 local.setItem('lunaflix.viewer.desk','deleted');
 assert.ok((await start()).prompted);
 const session=storage();
 (await start('tv',session)).choose('other');
 assert.equal((await start('tv',session)).prompted,false);
 assert.ok((await start('tv')).prompted);
 profiles.pop();
 assert.equal((await start()).prompted,false);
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
