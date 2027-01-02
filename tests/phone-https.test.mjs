import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createPhoneServer} from '../app/phone.mjs';
import {phoneCertificate,setupServer} from '../app/phone-https.mjs';
import {phoneNameReply} from '../app/phone-name.mjs';
import {loadDuckCertificate,manageDuckDNS} from '../app/phone-duckdns.mjs';

test('DuckDNS only accepts one configured subdomain for this home address',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'lunaflix-dns-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const host='192.168.1.20';
 for(const [domain,address] of [['another.example.org',host],['a.b.duckdns.org',host],['*.duckdns.org',host],
   ['../test.duckdns.org',host],['name.duckdns.org','192.168.1.30']]){
  await writeFile(path.join(dir,'active.json'),JSON.stringify({domain,address}));
  assert.throws(()=>loadDuckCertificate(dir,host),/Unexpected DuckDNS/);
 }
});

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

// Ephemeral DNS certificate in the same format as lego, without any account or network.
async function makeTestCertificate(directory,address){
 const domain='test.duckdns.org';
 const folder=path.join(directory,'acme','certificates');
 await mkdir(folder,{recursive:true});
 execFileSync('powershell.exe',['-NoProfile','-Command',`
  $ErrorActionPreference='Stop'
  $key=[Security.Cryptography.ECDsaCng]::new(384)
  $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=test.duckdns.org',$key,[Security.Cryptography.HashAlgorithmName]::SHA384)
  $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddDnsName('test.duckdns.org')
  $req.CertificateExtensions.Add($san.Build())
  $now=[DateTimeOffset]::UtcNow
  $cert=$req.CreateSelfSigned($now.AddMinutes(-1),$now.AddMinutes(10))
  $bytes=$key.Key.Export([Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob)
  [IO.File]::WriteAllLines('test.duckdns.org.key',@('-----BEGIN PRIVATE KEY-----',[Convert]::ToBase64String($bytes),'-----END PRIVATE KEY-----'))
  [IO.File]::WriteAllLines('test.duckdns.org.crt',@('-----BEGIN CERTIFICATE-----',[Convert]::ToBase64String($cert.RawData),'-----END CERTIFICATE-----'))
 `],{cwd:folder,windowsHide:true});
 await writeFile(path.join(directory,'active.json'),JSON.stringify({domain,address}));
 return new X509Certificate(loadDuckCertificate(directory,address).cert);
}

test('Direct access requires HTTPS even if a password was left in settings',()=>{
 assert.throws(()=>createPhoneServer({accessMode:'HomeNetwork',password:'unused'}),/requires HTTPS/);
});

test('Direct home HTTPS allows a fresh browser but still enforces network and origin boundaries',{skip:process.platform!=='win32'},async t=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'lunaflix-direct-'));
 t.after(()=>rm(tmp,{recursive:true,force:true}));
 const host='127.0.0.1',dir=path.join(tmp,'tls');
 const script=fileURLToPath(new URL('../scripts/New-PhoneCertificate.ps1',import.meta.url));
 execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Directory',dir,'-Address',host],{windowsHide:true});
 const tls=phoneCertificate(dir,host);
 const id='a'.repeat(24),movie=path.join(tmp,'clip.mp4');
 await writeFile(movie,'0123456789');
 const app=createPhoneServer({host,tls,accessMode:'HomeNetwork',data:tmp,profiles:{list:()=>[{id:'viewer'}]},
  artwork:()=>({}),items:()=>[{id,path:movie,kind:'movie'}],
  publicDir:fileURLToPath(new URL('../app/public/',import.meta.url))});
 app.listen(0,host);
 await once(app,'listening');
 t.after(()=>new Promise(resolve=>app.close(resolve)));
 assert.equal(app.directAccess,true);
 const port=app.address().port,authority='lunaflix.local:'+port;
 function request(route,headers={},method='GET',payload){
  return new Promise((resolve,reject)=>{
   const req=https.request({host,port,path:route,method,ca:tls.ca.toString(),servername:'lunaflix.local',
    headers:{Host:authority,...headers},agent:false},res=>{
     let body='';
     res.on('data',chunk=>{body+=chunk;});
     res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
    });
   req.on('error',reject);
   req.end(payload);
  });
 }
 const page=await request('/',{'Sec-Fetch-Site':'cross-site'});
 assert.equal(page.status,200);
 assert.doesNotMatch(page.body,/type="password"|Phone access code/);
 const library=await request('/api/catalogue');
 assert.equal(library.status,200);
 assert.equal(JSON.parse(library.body).profiles[0].id,'viewer');
 assert.equal(library.headers['set-cookie'],undefined);
 assert.equal(library.headers['cross-origin-resource-policy'],'same-origin');
 const range=await request('/video/'+id,{Range:'bytes=2-5','Sec-Fetch-Site':'same-origin'});
 assert.equal(range.status,206);
 assert.equal(range.body,'2345');
 assert.equal((await request('/api/login',{Origin:'https://'+authority},'POST')).status,404);
 assert.equal((await request('/api/history',{},'POST')).status,403);
 const headers={Origin:'https://'+authority,'X-Lunaflix-Profile':'viewer'};
 assert.equal((await request('/api/history/push-key',{},'POST')).status,403);
 const key=JSON.parse((await request('/api/history/push-key',headers,'POST')).body);
 assert.deepEqual(Object.keys(key),['key']);
 assert.equal(Buffer.from(key.key,'base64url').length,65);
 const endpoint='https://fcm.googleapis.com/wp/test-device';
 const subscribe=(headers,ids)=>request('/api/history/push',headers,'POST',JSON.stringify({endpoint,ids}));
 assert.equal((await subscribe({...headers,'X-Lunaflix-Profile':'removed'},[id])).status,400);
 assert.equal((await subscribe(headers,[id])).status,200);
 assert.equal((await request('/phone-push.json')).status,404);
 assert.equal((await request('/api/history/push')).status,404);
 assert.equal((await subscribe(headers,[])).status,200);
 await mkdir(path.join(tmp,'android'));
 await writeFile(path.join(tmp,'android','release.json'),JSON.stringify({version:'1.1.0',code:2}));
 await writeFile(path.join(tmp,'android','Lunaflix.apk'),'test apk');
 const apk='/api/android/apk';
 const external={'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};
 for(const [route,from] of [['/android',external],[apk,external],[apk,{Origin:'null',Accept:'text/html,*/*'}]]){
  const landing=await request(route,from);
  assert.equal(landing.status,200);
  assert.match(landing.headers['content-type'],/^text\/html/);
  assert.equal(landing.headers['content-disposition'],undefined);
  assert.match(landing.body,/Android 1\.1\.0/);
  assert.match(landing.body,/href="\/api\/android\/apk" download="Lunaflix\.apk"/);
 }
 assert.equal((await request('/android-install.css')).status,200);
 for(const site of ['same-origin','none']){
  const file=await request(apk,{'Sec-Fetch-Site':site});
  assert.equal(file.status,200);
  assert.equal(file.headers['content-type'],'application/vnd.android.package-archive');
  assert.match(file.headers['content-disposition'],/attachment; filename="Lunaflix.apk"/);
  assert.equal(file.body,'test apk');
 }
 assert.equal((await request(apk,{...external,'Sec-Fetch-Dest':'iframe'})).status,403);
 assert.equal((await request(apk,{...external,'Sec-Fetch-Mode':'cors',Accept:'text/html'})).status,403);
 assert.equal((await request(apk,external,'POST')).status,403);
 assert.equal((await request('/api/android',external)).status,403);
 assert.equal((await request('/api/catalogue',external)).status,403);
 for(const headers of [{Host:'other.local:'+port},{Origin:'https://other.local'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'}]){
  assert.equal((await request(apk,headers)).status,403);
  assert.equal((await request('/api/catalogue',headers)).status,403);
  assert.equal((await request('/video/'+id,headers)).status,403);
 }
 tls.onNetwork=()=>false;
 for(const route of ['/','/api/catalogue','/video/'+id,'/android',apk]){
  assert.equal((await request(route,{'X-Forwarded-For':host})).status,403);
 }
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
 function request(route,headers={},login=false,ca=tls.ca){
  return new Promise((resolve,reject)=>{
   const req=https.request({host,port,path:route,method:login?'POST':'GET',ca:ca.toString(),
    servername:headers.Host===host+':'+port?'':ca===tls.ca?'lunaflix.local':tls.domain,headers:{Host:authority,...headers},agent:false},res=>{
     res.resume();
     res.on('end',()=>resolve(res));
    });
   req.on('error',reject);
   req.end(login?JSON.stringify({password}):undefined);
  });
 }
 assert.equal((await request('/api/catalogue',{Host:host+':'+port})).statusCode,401);
 for(const route of ['/android','/api/android/apk'])assert.equal((await request(route)).statusCode,401);
 assert.equal((await request('/api/catalogue',{Host:'other.local:'+port})).statusCode,403);
 assert.equal((await request('/api/login',{Origin:'http://'+authority},true)).statusCode,403);
 const login=await request('/api/login',{Origin:'https://'+authority},true);
 assert.equal(login.statusCode,200);
 const cookie=login.headers['set-cookie'][0];
 assert.match(cookie,/^__Host-lunaflix_phone=.*; Path=\/; HttpOnly; SameSite=Strict; Secure$/);
 assert.equal((await request('/api/catalogue',{Cookie:cookie.split(';')[0]})).statusCode,200);
 const managedCert=await makeTestCertificate(tmp,host);
 manageDuckDNS(app,tls,host,tmp);
 assert.equal(app.phoneAccess.url,'https://test.duckdns.org');
 const managed={Host:tls.domain+':'+port,Origin:'https://'+tls.domain+':'+port};
 assert.equal((await request('/api/catalogue',managed,false,managedCert)).statusCode,401);
 assert.equal((await request('/api/login',managed,true,managedCert)).statusCode,200);
 assert.equal((await request('/api/login',{...managed,Origin:'https://'+authority},true,managedCert)).statusCode,403);
 assert.equal((await request('/api/catalogue')).statusCode,401);
 const redirect=await fetch(plain,{redirect:'manual'});
 assert.equal(redirect.status,302);
 assert.equal(redirect.headers.get('location'),'https://test.duckdns.org/');
 // A different TLS name cannot claim the managed hostname via the Host header.
 assert.equal((await request('/api/catalogue',{Host:tls.domain+':'+port})).statusCode,403);
 assert.equal((await request('/api/login',{Origin:'https://'+tls.domain+':'+port},true)).statusCode,403);
 tls.onNetwork=()=>false;
 assert.equal((await request('/api/login',managed,true,managedCert)).statusCode,403);
 assert.equal((await fetch(plain,{redirect:'manual'})).status,403);
 assert.equal((await request('/api/catalogue',{Cookie:cookie.split(';')[0]})).statusCode,403);
});
