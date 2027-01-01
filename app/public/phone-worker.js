// Only the server's public assets are eligible for the shell. Explicit
// downloads and their posters live separately and survive shell upgrades.
const shell=self.phoneShell;
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(shell.name);
 // An older sprite can still be fresh in the HTTP cache but lack the new wordmarks.
 await cache.addAll(shell.paths.map(path=>path==='/icons.svg'
  ?new Request(new URL(path,self.location.origin),{cache:'reload'}):path));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const name of await caches.keys()){
  if(name.startsWith('lunaflix-shell-')&&name!==shell.name)await caches.delete(name);
 }
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const {request}=event;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 // These names exist only in the device cache. Never fall through to
 // the PC for a missing cover, even when home Wi-Fi is available.
 if(request.destination==='image'&&url.origin===self.location.origin&&
    /^\/saved-(poster|backdrop|still)\/[a-f0-9]{24}$/.test(url.pathname)){
  event.respondWith(caches.open('lunaflix-saved-posters').then(async cache=>
   await cache.match(url.pathname)||new Response(null,{status:404})));
  return;
 }
 if(shell&&url.origin===self.location.origin&&shell.paths.includes(url.pathname)){
  event.respondWith((async()=>{
   const cached=await (await caches.open(shell.name)).match(url.pathname);
   return cached||(request.mode==='navigate'?openPhone(request):fetch(request));
  })());
 }else if(request.mode==='navigate'&&url.pathname==='/')event.respondWith(openPhone(request));
});

async function openPhone(request){
 try{
  const response=await fetch(request,{signal:AbortSignal.timeout?.(8000)});
  if(response.ok)return response;
 }catch{}
 return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#03060c"><title>Lunaflix · Home Wi-Fi</title>
<style>
body{margin:0;background:radial-gradient(ellipse at top,#17243d,transparent 70%) #03060c;color:#fff;font:1rem/1.55 system-ui;min-height:100vh;display:flow-root}
main{max-width:25rem;margin:18vh auto 0;padding:1.6rem}
strong{font-size:1.35rem;letter-spacing:-.045em}h1{font:720 2.2rem/1.1 system-ui;letter-spacing:-.04em}p{color:#c4ccda}
a{display:block;margin-top:1.5rem;background:white;color:#03060c;padding:.8rem 1.5rem;border-radius:5px;text-align:center;text-decoration:none;font-weight:650}
</style></head><body><main><strong>Lunaflix</strong>
<h1>Can’t reach your library</h1>
<p>Lunaflix works on your home network. Connect to your home Wi-Fi, then try again.</p>
<p>Already home? Check that your PC is awake and Lunaflix is running.</p>
<a href="/">Try again</a></main></body></html>`,{
  headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
 });
}
