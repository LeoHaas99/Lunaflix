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
