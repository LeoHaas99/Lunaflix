import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';

export class Backups {
 constructor(db,data,destination){this.db=db;this.data=data;this.destination=destination;this.state={enabled:!!destination,running:false,lastSuccess:null,error:''};this.ready=null;}
 async init(){try{const saved=JSON.parse(await fs.readFile(path.join(this.data,'backup-status.json'),'utf8'));this.state.lastSuccess=saved.lastSuccess||null;this.hash=saved.hash;}catch{}}
 status(){return {...this.state,destination:this.destination||null};}
 start(){if(!this.destination||this.state.running)return;this.state.running=true;this.state.error='';this.ready=this.run().catch(e=>{this.state.error='Backup failed: '+e.message;}).finally(()=>{this.state.running=false;});}
 async run(){
  const temporary=path.join(this.data,'backup-'+randomUUID()+'.sqlite');
  try{
   await backup(this.db,temporary);
   const snapshot=new DatabaseSync(temporary);
   try{snapshot.exec("PRAGMA secure_delete=ON; DELETE FROM kv WHERE key='tmdbCredential'; VACUUM;");const check=snapshot.prepare('PRAGMA integrity_check').get();if(Object.values(check)[0]!=='ok')throw Error('Database integrity check failed.');}finally{snapshot.close();}
   const bytes=await fs.readFile(temporary),hash=createHash('sha256').update(bytes).digest('hex');
   await fs.mkdir(path.join(this.destination,'snapshots'),{recursive:true});
   await fs.mkdir(path.join(this.destination,'artwork'),{recursive:true});
   const covers=await fs.readdir(path.join(this.data,'artwork')).catch(()=>[]);
   for(const name of covers){if(!/^(movie|tv)-\d+-(poster|backdrop)\.(jpg|png)$/.test(name))continue;const from=path.join(this.data,'artwork',name),to=path.join(this.destination,'artwork',name);try{await fs.access(to);}catch{const partial=to+'.partial';await fs.copyFile(from,partial);await fs.rename(partial,to);}}
   if(hash!==this.hash){const name=new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite';const target=path.join(this.destination,'snapshots',name);await fs.copyFile(temporary,target+'.partial');await fs.rename(target+'.partial',target);this.hash=hash;}
   await fs.writeFile(path.join(this.destination,'RESTORE.txt'),'Lunaflix app-data backup\r\n\r\nMedia files are not included.\r\nClose Lunaflix and stop its local server before restoring.\r\nKeep a copy of the current data folder first.\r\nCopy the desired snapshots/*.sqlite file to %LOCALAPPDATA%\\Lunaflix\\data\\library.sqlite.\r\nCopy artwork into %LOCALAPPDATA%\\Lunaflix\\data\\artwork.\r\nLaunch Lunaflix and reconnect TMDB in Settings; its token is deliberately excluded.\r\nCheck media paths in Settings if restoring on another computer.\r\nSnapshots are kept until you remove them. OneDrive must finish syncing for an off-device copy.\r\n');
   this.state.lastSuccess=new Date().toISOString();await fs.writeFile(path.join(this.data,'backup-status.json'),JSON.stringify({lastSuccess:this.state.lastSuccess,hash:this.hash}));
  }finally{await fs.unlink(temporary).catch(()=>{});}
 }
}
