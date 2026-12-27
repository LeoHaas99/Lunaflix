import {createPrivateKey,createPublicKey,generateKeyPairSync,sign} from 'node:crypto';
import {readFileSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';

// Accept only browser push endpoints. An authenticated phone must never be
// able to turn a player exit into an arbitrary request from the PC.
function supported(endpoint){
 if(typeof endpoint!=='string'||endpoint.length>2048)return false;
 return /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|wp)|web\.push\.apple\.com)\/[A-Za-z0-9_:=-]+$/.test(endpoint);
}

function publicKey(key){
 const {x,y}=createPublicKey(key).export({format:'jwk'});
 return Buffer.concat([Buffer.from([4]),Buffer.from(x,'base64url'),Buffer.from(y,'base64url')]).toString('base64url');
}
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');

// RFC 8292. The provider only gets a wake-up signal. The phone must reach
// the authenticated home server to obtain any playback information.
function authorization(key,endpoint){
 const claims={aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+3600,sub:'https://github.com/LeoHaas99/Lunaflix'};
 const input=encode({typ:'JWT',alg:'ES256'})+'.'+encode(claims);
 const signature=sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
 return 'vapid t='+input+'.'+signature+', k='+publicKey(key);
}

export function phonePush(data,send=fetch){
 // Keep device endpoints and the installation key outside the library DB.
 const file=path.join(data,'phone-push.json');
 let key,devices=[];
 try{
  const saved=JSON.parse(readFileSync(file,'utf8'));
  key=createPrivateKey(saved.privateKey);
  devices=saved.devices.filter(d=>supported(d.endpoint)&&Array.isArray(d.ids));
 }catch(error){
  if(error.code!=='ENOENT')throw error;
 }
 function save(next){
  const privateKey=key.export({type:'pkcs8',format:'pem'});
  writeFileSync(file+'.tmp',JSON.stringify({privateKey,devices:next}),{mode:0o600});
  renameSync(file+'.tmp',file);
  devices=next;
 }
 function applicationKey(){
  if(!key){
   key=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey;
   save([]);
  }
  return publicKey(key);
 }
 function register(viewer,endpoint,ids){
  if(!key||!supported(endpoint)||!Array.isArray(ids)||ids.length>2048||
     ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id)))return false;
  const next=devices.filter(d=>d.endpoint!==endpoint);
  if(ids.length){
   if(!viewer||next.length>=32)return false;
   const current=devices.find(d=>d.endpoint===endpoint);
   if(current?.viewer===viewer&&JSON.stringify(current.ids)===JSON.stringify(ids))return true;
   next.push({endpoint,viewer,ids:[...new Set(ids)]});
  }
  if(ids.length||next.length!==devices.length)save(next);
  return true;
 }
 async function notify(sessions){
  const targets=devices.filter(d=>sessions.some(s=>s.profileId===d.viewer&&d.ids.includes(s.id)));
  await Promise.allSettled(targets.map(async device=>{
   const {endpoint}=device;
   const response=await send(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{
    Authorization:authorization(key,endpoint),'Content-Length':'0',TTL:'900',Topic:'lunaflix-progress'
   }});
   await response.body?.cancel();
   // A phone could have re-subscribed while delivery was in flight.
   if([404,410].includes(response.status)&&devices.includes(device))save(devices.filter(d=>d!==device));
  }));
 }
 return {applicationKey,register,notify};
}
