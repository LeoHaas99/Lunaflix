export function watchUpdates(){
 const notice=document.getElementById('update-notice');
 const status=document.getElementById('update-status');
 let initialVersion,lastCheck=0;
 async function refresh(){
  if(document.hidden||Date.now()-lastCheck<300_000)return;
  lastCheck=Date.now();
  try{
   const response=await fetch('/api/updates',{cache:'no-store'});
   if(!response.ok)throw new Error();
   const {version,latest,available}=await response.json();
   initialVersion??=version;
   const message=initialVersion!==version
    ? 'Lunaflix '+version+' is ready. Reopen the app to load it.'
    : available?'Lunaflix '+latest+' is available. Run the latest Install.cmd on your PC.':'';
   notice.textContent=message;
   notice.hidden=!message;
   status.textContent='Lunaflix '+initialVersion+' · '+(message||(latest?'Up to date':'Unable to check for updates.'));
  }catch{
   status.textContent='Unable to check for updates.';
  }
 }
 document.addEventListener('visibilitychange',refresh);
 setInterval(refresh,300_000);
 void refresh();
}
