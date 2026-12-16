import {readFileSync} from 'node:fs';

export const appVersion=readFileSync(new URL('./version.txt',import.meta.url),'utf8').trim();
const source='https://raw.githubusercontent.com/LeoHaas99/Lunaflix/main/app/version.txt';

export function updateChecker(version,request=fetch){
 let pending,expires=0;
 async function check(){
  try{
   const response=await request(source,{signal:AbortSignal.timeout(6000)});
   if(!response.ok)throw new Error('Version unavailable');
   const latest=(await response.text()).trim();
   if(!/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(latest))throw new Error('Invalid version');
   const current=version.split('.').map(Number);
   const difference=latest.split('.').map((n,i)=>Number(n)-current[i]).find(n=>n!==0);
   return {version,latest,available:difference>0};
  }catch{
   expires=Date.now()+5*60_000;
   return {version,latest:null,available:false};
  }
 }
 return ()=>{
  if(Date.now()>=expires){
   expires=Date.now()+3600_000;
   pending=check();
  }
  return pending;
 };
}

export const checkUpdates=updateChecker(appVersion);
