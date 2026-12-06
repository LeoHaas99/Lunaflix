import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
export async function playerRunning(){
 const {stdout}=await exec('tasklist.exe',['/FO','CSV','/NH','/FI','IMAGENAME eq mpc-be*'],{windowsHide:true,timeout:5000});
 return /"mpc-be(?:64)?\.exe"/i.test(stdout);
}
export function finished(position){return !!position&&Number.isFinite(position.duration)&&position.duration>0&&position.position>=120&&position.duration-position.position<=Math.max(120,position.duration*.05);}
export class WatchConfirmations{
 constructor(get,put){this.pending=get('watchConfirmations',[]);this.put=put;}
 save(){this.put('watchConfirmations',this.pending);}
 started(item,position){this.pending=this.pending.filter(p=>p.id!==item.id);this.pending.push({id:item.id,key:item.id+':'+Date.now(),baseline:position?.position??null,ready:false});this.save();}
 update(positions,items,states,running){
  for(const entry of this.pending){const p=positions[entry.id],item=items.find(f=>f.id===entry.id);if(!item)continue;
   if(states[item.id]?.watched??states[item.groupId]?.watched??item.importedWatched){entry.discard=true;continue;}
   if(!p||p.position>=120&&!p.duration)continue;
   if(running){if(p&&p.position!==entry.baseline)entry.changed=true;continue;}
   if(entry.ready)continue;
   entry.ready=finished(p)&&(entry.changed||p.position!==entry.baseline)&&!(states[item.id]?.watched??states[item.groupId]?.watched??item.importedWatched);
   if(!entry.ready)entry.discard=true;
  }
  this.pending=this.pending.filter(p=>!p.discard&&items.some(f=>f.id===p.id));this.save();
  return running?[]:this.pending.filter(p=>p.ready).map(p=>({id:p.id,key:p.key}));
 }
 acknowledge(key){const entry=this.pending.find(p=>p.key===key&&p.ready);if(!entry)throw Error('This confirmation is no longer available.');this.pending=this.pending.filter(p=>p.key!==key);this.save();return entry;}
}
