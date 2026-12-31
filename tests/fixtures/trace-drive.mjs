// Preload in a disposable server process. Missing-file fallbacks can mask a
// wake-up, so count the attempts, even when Windows would cache the result.
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';

const media=path.resolve(process.env.REELROOM_DATA,'../media');
const calls=[],timers=[];
for(const api of [fs,fs.promises]){
 for(const name of ['existsSync','statSync','lstatSync','readFileSync','stat','lstat','access','realpath','readdir','readFile','mkdir','open','statfs','createReadStream']){
  const original=api[name];
  if(!original)continue;
  api[name]=function(file,...args){
   if(typeof file==='string'&&(file===media||file.startsWith(media+path.sep)||name==='statfs')){
    calls.push([name,path.relative(media,file)]);
   }
   return original.call(this,file,...args);
  };
 }
}
const spawn=childProcess.spawn;
childProcess.spawn=function(program,args,...rest){
 if(args?.some(arg=>arg.endsWith('Read-Durations.ps1')))calls.push(['durations']);
 return spawn.call(this,program,args,...rest);
};
syncBuiltinESMExports();
// Exercise both the old reconnect interval and the Downloads interval without
// making the suite sleep for half a minute.
const interval=globalThis.setInterval;
globalThis.setInterval=(fn,ms,...args)=>{
 if(ms===15000||ms===30000)timers.push(fn);
 return interval(fn,ms,...args);
};
process.on('message',async tick=>{
 if(tick)for(const fn of timers)await fn();
 process.send(calls.splice(0));
});
