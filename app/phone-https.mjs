import {X509Certificate} from 'node:crypto';
import {readFileSync} from 'node:fs';
import http from 'node:http';
import {BlockList,isIPv4} from 'node:net';
import {networkInterfaces} from 'node:os';
import path from 'node:path';
import {advertisePhone,phoneName} from './phone-name.mjs';
import {manageDuckDNS} from './phone-duckdns.mjs';

// A VPN or a second adapter on the PC must not widen the home network.
export function homeNetwork(host){
 const adapter=Object.values(networkInterfaces()).flat().find(i=>i.address===host&&i.family==='IPv4');
 if(!adapter?.cidr)throw Error('Phone address is not on an active adapter.');
 const subnet=new BlockList();
 subnet.addSubnet(host,Number(adapter.cidr.split('/')[1]));
 return address=>isIPv4(address)&&subnet.check(address);
}

export function phoneCertificate(directory,host){
 const ca=new X509Certificate(readFileSync(path.join(directory,'Lunaflix-Home.cer')));
 if(!ca.ca)throw Error('Invalid phone certificate issuer.');
 const pfx=readFileSync(path.join(directory,'server.pfx'));
 return {ca,pfx,onNetwork:homeNetwork(host)};
}

// The previous HTTP endpoint is only for onboarding. Never accept passwords,
// session cookies or playback requests here, even if HTTPS fails to start.
export function setupServer(host,tls){
 return http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'");
  if(!tls.onNetwork(req.socket.remoteAddress)||req.headers.host!==host+':'+req.socket.localPort)return res.writeHead(403).end();
  if(req.method!=='GET')return res.writeHead(403).end('Open Lunaflix using HTTPS.');
  if(tls.domain&&req.url==='/')return res.writeHead(302,{Location:'https://'+tls.domain+'/'}).end();
  if(req.url==='/Lunaflix-Home.cer'){
   return res.writeHead(200,{'Content-Type':'application/x-x509-ca-cert','Content-Disposition':'attachment; filename="Lunaflix-Home.cer"'}).end(tls.ca.raw);
  }
  if(req.url!=='/')return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lunaflix · Phone setup</title>
<style>body{background:#131812;color:#f5f5eb;max-width:31rem;margin:6vh auto;padding:1.4rem;font:1rem/1.5 system-ui}h1{font:2rem Georgia;color:#d9ecac}a{color:#d9ecac}a.play{display:block;background:#d9ecac;color:#131812;padding:.8rem;text-align:center;border-radius:.8rem;font-weight:bold;text-decoration:none}summary{cursor:pointer;font-weight:bold}details{background:#222b20;border-radius:.8rem;padding:1rem;margin:1rem 0}</style>
<h1>Lunaflix</h1>
<p>Connect to your home Wi-Fi. After setup, bookmark the secure address.</p>
<a class="play" href="https://${phoneName}/">Open https://${phoneName}</a>
<p>If the name doesn’t resolve, use <a href="https://${host}/">https://${host}</a>.</p>
<h2>First time on this phone?</h2>
<p>Transfer <b>Lunaflix-Home.cer</b> directly from your PC, or <a href="/Lunaflix-Home.cer">download the certificate</a> and check its SHA-256 fingerprint against <b>Settings → Phone access</b> on the PC before trusting it. If you cannot verify it, use the direct transfer.</p>
<details><summary>iPhone or iPad</summary><p>Open the certificate in Safari or Files. Go to Settings → Profile Downloaded and install the profile. Then go to General → About → Certificate Trust Settings and enable full trust for the verified Lunaflix Home certificate.</p></details>
<details><summary>Android</summary><p>Search Settings for “Install a certificate”. Choose CA certificate, confirm your screen lock and select the verified file. Open the secure address in Chrome.</p></details>
<p>Certificate trust applies across your device. Only enter your access code on the secure page, with no certificate warning.</p></html>`);
 });
}

export function startPhoneHttps(options,createServer){
 const {host,port,tlsDirectory}=options;
 const tls=phoneCertificate(tlsDirectory,host);
 const server=createServer({...options,tls});
 const leaf=new X509Certificate(readFileSync(path.join(tlsDirectory,'server.cer')));
 if(!leaf.verify(tls.ca.publicKey)||!leaf.checkHost(phoneName)||!leaf.checkIP(host)){
  throw Error('Phone certificate mismatch. Run Install.cmd -RenewPhoneCertificate.');
 }
 server.phoneAccess={url:'https://'+phoneName,fallback:'https://'+host,fingerprint:tls.ca.fingerprint256,expires:leaf.validTo};
 manageDuckDNS(server,tls,host);
 if(!tls.domain&&Math.min(Date.parse(leaf.validTo),Date.parse(tls.ca.validTo))<=Date.now()){
  server.close();
  throw Error('Renew the phone certificate with Install.cmd -RenewPhoneCertificate.');
 }
 server.on('error',error=>console.error('Phone HTTPS could not start:',error.message));
 server.listen(443,host,()=>{
  const setup=setupServer(host,tls);
  setup.on('error',error=>console.error('Phone setup page unavailable:',error.message));
  setup.listen(port,host,()=>{server.phoneAccess.setup='http://'+host+':'+port+'/';});
  const discovery=advertisePhone(host,tls.onNetwork);
  server.once('close',()=>{discovery.close();setup.close();});
  console.log('Lunaflix on home Wi-Fi:',server.phoneAccess.url);
 });
 return server;
}
