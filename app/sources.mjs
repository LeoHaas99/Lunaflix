import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes} from 'node:crypto';
import {isVideo,isSubtitle} from './public/subtitles.js';
export class ImportSources{
 constructor(){this.entries=new Map();this.ids=new Map();}
 remember(file){const key=path.resolve(file).toLowerCase();if(this.ids.has(key))return this.ids.get(key);if(this.entries.size>=30000)throw Error('Too many folders browsed. Reopen Lunaflix to start a new import session.');const id=randomBytes(12).toString('hex');this.ids.set(key,id);this.entries.set(id,path.resolve(file));return id;}
 async browse(folder){
  folder=folder||os.homedir();if(!path.isAbsolute(folder))throw Error('Enter a full folder path.');
  const real=await fs.realpath(folder),list=await fs.readdir(real,{withFileTypes:true});
  const entries=[];
  for(const e of list){if(e.isSymbolicLink()||!(e.isDirectory()||e.isFile()&&(isVideo(e.name)||isSubtitle(e.name))))continue;
   entries.push({id:this.remember(path.join(real,e.name)),name:e.name,folder:e.isDirectory(),path:path.join(real,e.name)});
  }
  const drives=[];if(process.platform==='win32')for(const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){const drive=letter+':\\';if(await fs.access(drive).then(()=>true,()=>false))drives.push(drive);}
  return {path:real,id:this.remember(real),parent:path.dirname(real),drives,entries:entries.sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name))};
 }
 async select(ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>300)throw Error('Select up to 300 files or folders.');
  const found=new Map();let visited=0;
  const walk=async(file,base,depth=0)=>{
   if(depth>30||++visited>30000)throw Error('This folder is too large. Select a smaller folder.');
   const st=await fs.lstat(file);if(st.isSymbolicLink())return;
   if(st.isDirectory()){for(const e of await fs.readdir(file))await walk(path.join(file,e),base,depth+1);}
   else if(st.isFile()&&(isVideo(file)||isSubtitle(file))){
    const real=await fs.realpath(file),id=this.remember(real);found.set(id,{sourceId:id,name:path.basename(real),size:st.size,webkitRelativePath:path.relative(base,real).replaceAll('\\','/')});
    if(found.size>300)throw Error('More than 300 media files found. Select a smaller folder.');
   }
  };
  for(const id of ids){const file=this.entries.get(id);if(!file)throw Error('Selection expired. Please select the files again.');await walk(file,path.dirname(file));}
  return [...found.values()];
 }
 async source(id){const file=this.entries.get(id);if(!file)throw Error('Selection expired. Choose the source again.');const st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink()||!(isVideo(file)||isSubtitle(file)))throw Error('Source is no longer available.');return {path:file,size:st.size,stream:()=>createReadStream(file)};}
}
