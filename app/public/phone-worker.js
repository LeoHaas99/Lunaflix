// Keep only this static fallback. Library data, credentials and streams stay network-only.
self.addEventListener('fetch',event=>{
 const {request}=event;
 if(request.mode!=='navigate'||request.method!=='GET'||new URL(request.url).pathname!=='/')return;
 event.respondWith(openPhone(request));
});

async function openPhone(request){
 try{
  const response=await fetch(request,{signal:AbortSignal.timeout?.(8000)});
  if(response.ok)return response;
 }catch{}
 return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#131812"><title>Lunaflix · Home Wi-Fi</title>
<style>
body{margin:0;background:#131812;color:#f5f5eb;font:1rem/1.55 system-ui}
main{max-width:25rem;margin:18vh auto 0;padding:1.6rem}
strong{color:#d9ecac}h1{font:2.2rem/1.1 Georgia,serif}p{color:#bbc5b4}
a{display:inline-block;margin-top:1rem;background:#d9ecac;color:#182014;padding:.8rem 1.5rem;border-radius:2rem;text-decoration:none;font-weight:600}
</style></head><body><main><strong>Lunaflix</strong>
<h1>Can’t reach your library</h1>
<p>Lunaflix works on your home network. Connect to your home Wi-Fi, then try again.</p>
<p>Already home? Check that your PC is awake and Lunaflix is running.</p>
<a href="/">Try again</a></main></body></html>`,{
  headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
 });
}
