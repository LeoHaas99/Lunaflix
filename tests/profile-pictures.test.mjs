import test from 'node:test';
import assert from 'node:assert/strict';
import {ProfilePictures} from '../app/profile-pictures.mjs';
const fixture=()=>{const db=new Map();return {db,p:new ProfilePictures((k,v)=>db.get(k)??v,(k,v)=>db.set(k,v))};};
function chunk(k,v){const b=Buffer.alloc(8+v.length+(v.length%2));b.write(k);b.writeUInt32LE(v.length,4);v.copy(b,8);return b;}
function riff(...chunks){const b=Buffer.concat([Buffer.from('RIFF    WEBP'),...chunks]);b.writeUInt32LE(b.length-8,4);return b;}
const picture=(...chunks)=>({type:'photo',data:'data:image/webp;base64,'+riff(...chunks).toString('base64')});
function frame(w=256,h=256){const b=Buffer.from([0,0,0,157,1,42,0,0,0,0,0,0]);b.writeUInt16LE(w,6);b.writeUInt16LE(h,8);return chunk('VP8 ',b);}
test('existing viewers have distinct default avatars without any database write',()=>{const {p,db}=fixture();assert.deepEqual(p.describe({id:'main',name:'A'}).avatar,{type:'preset',id:'luna'});assert.equal(p.describe({id:'other',name:'B'},1).avatar.id,'orbit');assert.equal(db.size,0);assert.throws(()=>p.prepare({type:'preset',id:'unknown'}));});
test('Jaydy is an explicit profile choice and preserves existing default pictures',()=>{
 const {p}=fixture(),viewer={id:'seventh',name:'Alex'};
 assert.deepEqual(Array.from({length:8},(_,i)=>p.describe(viewer,i).avatar.id),['luna','orbit','fox','midnight','popcorn','robot','luna','orbit']);
 p.save(viewer.id,p.prepare({type:'preset',id:'jaydy'}));
 assert.deepEqual(p.describe(viewer,6).avatar,{type:'preset',id:'jaydy'});
});
test('canonicalizes a Chromium thumbnail to a single image frame, keeps the bytes out of viewer lists and preserves or replaces it independently',()=>{const {p,db}=fixture();const ext=Buffer.from([32,0,0,0,255,0,0,255,0,0]),icc=chunk('ICCP',Buffer.from('test color profile'));
 const record=p.prepare(picture(chunk('VP8X',ext),icc,frame()));p.save('main',record);const info=p.describe({id:'main',name:'Alex'});assert.ok(info.avatar.url.endsWith(record.revision));assert.ok(!JSON.stringify(info).includes('base64'));assert.deepEqual(p.bytes('main',record.revision),riff(frame()));assert.equal(p.bytes('other',record.revision),null);
 p.save('main',undefined);assert.equal(p.describe({id:'main',name:'Renamed'}).avatar.url,info.avatar.url);assert.deepEqual([...db.keys()],['profilePicture.main']);
 p.save('main',p.prepare({type:'preset',id:'popcorn'}));assert.equal(p.bytes('main',record.revision),null);});
test('rejects invalid, animated, oversized and incorrectly sized thumbnails',()=>{const {p}=fixture();for(const x of [picture(frame(128,256)),picture(frame(),frame()),picture(chunk('ANIM',Buffer.alloc(6)),frame()),picture(chunk('EXIF',Buffer.alloc(4)),frame()),{type:'photo',data:'data:image/png;base64,AAAA'},{type:'photo',data:'data:image/webp;base64,'+'A'.repeat(145000)}])assert.throws(()=>p.prepare(x));});
