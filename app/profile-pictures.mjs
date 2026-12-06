import {createHash} from 'node:crypto';
import {presets,defaultPresets} from './public/avatar-presets.js';
const names=new Set(presets.map(p=>p.id));
const max=96*1024, prefix='data:image/webp;base64,';
// The browser exports an opaque 256px canvas. Keep only that thumbnail in SQLite.
function photo(input){
 if(typeof input!=='string'||input.length>prefix.length+Math.ceil(max/3)*4||!input.startsWith(prefix))throw Error('Choose a smaller profile picture.');
 const data=input.slice(prefix.length),b=Buffer.from(data,'base64');
 if(b.length<26||b.length>max||b.toString('base64')!==data||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)throw Error('This profile picture could not be read.');
 // Edge/Chrome may wrap the canvas frame with a color-profile chunk. Store only the image frame.
 let frame,width=0,height=0,at=12,extended=false,hadColor=false;
 while(at<b.length){
  if(at+8>b.length)throw Error('Invalid profile picture.');
  const kind=b.toString('ascii',at,at+4),n=b.readUInt32LE(at+4),from=at+8,end=from+n+(n%2);
  if(end>b.length)throw Error('Invalid profile picture.');
  if(kind==='VP8X'&&at===12&&n===10&&(b[from]&~32)===0&&b.readUIntLE(from+4,3)===255&&b.readUIntLE(from+7,3)===255){extended=true;}
  else if(kind==='ICCP'&&extended&&!frame&&!hadColor){hadColor=true;}
  else if(!frame&&(kind==='VP8 '||kind==='VP8L')){
   frame=b.subarray(at,end);
   if(kind==='VP8 '&&n>=10&&(b[from]&1)===0&&b[from+3]===0x9d&&b[from+4]===1&&b[from+5]===0x2a){width=b.readUInt16LE(from+6)&0x3fff;height=b.readUInt16LE(from+8)&0x3fff;}
   if(kind==='VP8L'&&n>=5&&b[from]===0x2f){const bits=b.readUInt32LE(from+1);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;}
  }else throw Error('Choose a still profile picture.');
  at=end;
 }
 if(width!==256||height!==256)throw Error('The profile thumbnail must be 256 pixels square.');
 const saved=Buffer.concat([b.subarray(0,12),frame]);saved.writeUInt32LE(saved.length-8,4);
 return {type:'photo',revision:createHash('sha256').update(saved).digest('hex').slice(0,24),data:saved.toString('base64')};
}
export class ProfilePictures {
 constructor(get,put){this.get=get;this.put=put;this.cached=new Map();}
 prepare(input){
  if(input===undefined)return undefined;
  if(input?.type==='preset'&&names.has(input.id))return {type:'preset',id:input.id};
  if(input?.type==='photo')return photo(input.data);
  throw Error('Choose one of the avatars or upload a photo.');
 }
 stored(id){if(!this.cached.has(id))this.cached.set(id,this.get('profilePicture.'+id,null));return this.cached.get(id);}
 save(id,value){if(value===undefined)return;this.put('profilePicture.'+id,value);this.cached.set(id,value);}
 describe(p,index=0){
  const v=this.stored(p.id);
  const avatar=v?.type==='photo'?{type:'photo',url:'/api/profiles/'+encodeURIComponent(p.id)+'/photo/'+v.revision}
   :{type:'preset',id:v?.id||defaultPresets[index%defaultPresets.length].id};
  return {id:p.id,name:p.name,avatar};
 }
 bytes(id,revision){const v=this.stored(id);return v?.type==='photo'&&v.revision===revision?Buffer.from(v.data,'base64'):null;}
}
