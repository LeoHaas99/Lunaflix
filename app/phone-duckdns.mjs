import {execFile} from 'node:child_process';
import {X509Certificate,createPrivateKey} from 'node:crypto';
import {existsSync,readFileSync,watchFile,unwatchFile} from 'node:fs';
import path from 'node:path';

// Only a certificate for the explicitly configured name on this adapter can
// extend the phone server's allowlist. The private IP and .local keep their PFX.
export function loadDuckCertificate(directory,host){
 const {domain,address}=JSON.parse(readFileSync(path.join(directory,'active.json'),'utf8'));
 if(address!==host||typeof domain!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org$/.test(domain)){
  throw Error('Unexpected DuckDNS name or home address.');
 }
 const base=path.join(directory,'acme','certificates',domain);
 const cert=readFileSync(base+'.crt'),key=readFileSync(base+'.key');
 const leaf=new X509Certificate(cert);
 if(!leaf.checkHost(domain,{wildcards:false,subject:'never'})||!leaf.checkPrivateKey(createPrivateKey(key))||
    Date.parse(leaf.validFrom)>Date.now()||Date.parse(leaf.validTo)<=Date.now()){
  throw Error('The DuckDNS certificate is invalid or expired.');
 }
 return {domain,cert,key,expires:leaf.validTo,fingerprint:leaf.fingerprint256};
}

export function manageDuckDNS(server,tls,host,directory=path.join(import.meta.dirname,'phone-dns')){
 const active=path.join(directory,'active.json');
 const local=server.phoneAccess;
 let current,busy=false;
 function reload(){
  if(existsSync(active)){
   try{
    const {domain,cert,key,expires,fingerprint}=loadDuckCertificate(directory,host);
    if(current!==fingerprint||tls.domain!==domain)server.addContext(domain,{cert,key,minVersion:'TLSv1.2'});
    current=fingerprint;
    tls.domain=domain;
    server.phoneAccess={url:'https://'+domain,managed:true,expires};
    return;
   }catch{console.error('Cannot load the DuckDNS certificate. Check the home address and renewal status.');}
  }
  current=tls.domain=undefined;
  server.phoneAccess=local;
 }
 function renew(){
  if(busy||!existsSync(active))return;
  busy=true;
  execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
   path.join(import.meta.dirname,'Phone-DuckDNS.ps1'),'-Renew'],{windowsHide:true,timeout:15*60*1000},error=>{
   busy=false;
   if(error)console.error('DuckDNS renewal check failed. Lunaflix will retry automatically.');
   reload();
  });
 }
 reload();
 // The setup helper publishes active.json only after successful issuance.
 watchFile(active,{interval:15000,persistent:false},reload);
 const first=setTimeout(renew,60000).unref();
 const daily=setInterval(renew,24*60*60*1000).unref();
 server.once('close',()=>{
  unwatchFile(active,reload);
  clearTimeout(first);
  clearInterval(daily);
 });
}
