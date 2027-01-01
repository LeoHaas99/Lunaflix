import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initWordmark} from '../app/public/theme.js';

test('one draw chooses matching lettering for the header and profile picker',async()=>{
 const icons=await readFile(new URL('../app/public/icons.svg',import.meta.url),'utf8');
 for(const [draw,expected] of [[0,'current'],[.333,'current'],[1/3,'crescent'],[.666,'crescent'],[2/3,'cinema'],[.999,'cinema']]){
  const header={innerHTML:'Lunaflix'},picker={innerHTML:'Lunaflix'};
  let calls=0;
  initWordmark([header,picker],()=>{calls++;return draw;});
  assert.equal(calls,1);
  assert.equal(header.innerHTML,picker.innerHTML);
  if(expected==='current'){
   assert.equal(header.innerHTML,'Lunaflix');
  }else{
   assert.match(header.innerHTML,/aria-label="Lunaflix"/);
   assert.ok(header.innerHTML.includes(`/icons.svg?v=2#wordmark-${expected}`));
   assert.ok(icons.includes(`<symbol id="wordmark-${expected}"`));
  }
 }
});
