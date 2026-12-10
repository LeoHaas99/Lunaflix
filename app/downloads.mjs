import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {episodeCode,guess,receive} from './importer.mjs';
import {isVideo,isSubtitle} from './public/subtitles.js';
const normalize=s=>s.toLowerCase().replace(/\b(?:extended|edition|directors? cut|the final cut|dc|remastered|version \d+)\b/g,'').replace(/[^a-z0-9]/g,'');
export function duplicateCandidates(name,items,relativePath,kind=episodeCode(path.parse(name).name,relativePath)?'series':'movie'){
 const info=guess(name,kind,relativePath),title=normalize(info.title);
 const ep=episodeCode(info.episode);
 return items.filter(i=>{
  if(i.kind!==kind||kind==='movie'&&info.year&&i.year&&String(i.year)!==info.year)return false;
  if(ep&&(Number(i.season)!==+ep.season||Number(i.episode)!==+ep.episode))return false;
  const other=normalize(i.title);if(title===other)return true;
  if(Math.min(title.length,other.length)<7)return false;
  const grams=s=>new Set(Array.from({length:s.length-1},(_,j)=>s.slice(j,j+2))),a=grams(title),b=grams(other);
  return 2*[...a].filter(x=>b.has(x)).length/(a.size+b.size)>=.88;
 }).map(i=>({id:i.id,title:i.title,year:i.year,path:i.path,name:path.basename(i.path),size:i.size}));
}
const same=(a,b)=>a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ino===b.ino&&a.dev===b.dev;
const inside=(root,file)=>{const relative=path.relative(root,file);return relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);};
export async function hashFile(file,onBytes){
 const hash=createHash('sha256');let bytes=0;
 for await(const chunk of createReadStream(file)){hash.update(chunk);bytes+=chunk.length;onBytes?.(bytes);}
 return hash.digest('hex');
}
export async function pruneTransferredFolders(root,file){
 let dir=path.dirname(file);
 while(inside(root,dir)){
  const st=await fs.lstat(dir).catch(()=>null);if(!st||!st.isDirectory()||st.isSymbolicLink())break;
  try{
   if((await fs.realpath(dir))!==dir)break;
   await fs.rmdir(dir);
  }catch(e){if(['ENOENT','ENOTEMPTY','EEXIST','EACCES','EPERM'].includes(e.code))break;throw e;}
  dir=path.dirname(dir);
 }
}
export async function verifiedTransfer(source,target,root,{replace=null,replaceSnapshot=null,snapshot=null,onProgress}={}){
 const realRoot=await fs.realpath(root),realSource=await fs.realpath(source);
 if(!inside(realRoot,realSource)||realSource.toLowerCase()===path.resolve(target).toLowerCase())throw Error('Source must be inside Downloads and different from the destination.');
 const before=await fs.lstat(source);if(before.isSymbolicLink()||!before.isFile()||snapshot&&!same(snapshot,before))throw Error('Source changed since scanning. Rescan Downloads.');
 if(inside(realRoot,path.resolve(target)))throw Error('Choose an HDD destination outside Downloads.');
 if(!replace||path.resolve(replace).toLowerCase()!==path.resolve(target).toLowerCase()){try{await fs.lstat(target);throw Error('Destination already exists. Choose another version name or Replace.');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const previous=replace?await fs.lstat(replace):null;if(previous&&(!previous.isFile()||previous.isSymbolicLink()))throw Error('Replacement target is not a regular file.');
 if(replaceSnapshot&&!same(replaceSnapshot,previous))throw Error('The version selected for replacement has changed. Review it again.');
 const temp=path.join(path.dirname(target),'.lunaflix-verified-'+randomUUID()+'.partial');
 let backup=null,installed=false;
 try{
  const digest=await receive(createReadStream(source),temp,before.size,bytes=>onProgress?.('Copying',bytes));
  const handle=await fs.open(temp,'r+');try{await handle.sync();}finally{await handle.close();}
  if(await hashFile(temp,bytes=>onProgress?.('Verifying copy',bytes))!==digest||!same(before,await fs.stat(source)))throw Error('Verification failed or the download is still changing. Original kept.');
  if(replace){if(!same(previous,await fs.lstat(replace)))throw Error('Existing video changed. Please review again.');backup=replace+'.lunaflix-replaced-'+randomUUID();await fs.rename(replace,backup);}
  try{try{await fs.link(temp,target);}catch(e){if(e.code==='EEXIST')throw e;await fs.copyFile(temp,target,1);}installed=true;}catch(e){if(backup){await fs.rename(backup,replace);backup=null;}if(e.code==='EEXIST')throw Error('Destination already exists. Choose another version name or Replace.');throw e;}
  // Verify the final path too before removing any source data.
  if(await hashFile(target,bytes=>onProgress?.('Verifying final file',bytes))!==digest)throw Error('Final verification failed. Original kept.');
  let warning='';
  if(!same(before,await fs.lstat(source))||(await fs.realpath(source))!==realSource)warning='Copied, but the source changed and was kept in Downloads.';
  else{try{await fs.unlink(source);await pruneTransferredFolders(realRoot,realSource);}catch{warning='Copied and verified, but Downloads cleanup could not finish. The remaining source was kept.';}}
  if(backup){await fs.unlink(backup).catch(()=>{warning+=' Previous version retained as a recovery file on the HDD.';});backup=null;}
  return {ok:true,warning,target};
 }catch(e){
  if(backup){if(installed)await fs.unlink(target).catch(()=>{});try{await fs.rename(backup,replace);}catch{throw Error('Original source kept. Previous version recovery file: '+backup);}}
  else if(installed)await fs.unlink(target).catch(()=>{});
  throw e;
 }finally{await fs.unlink(temp).catch(()=>{});}
}
export class Downloads{
 constructor(override=null){this.override=override;this.entries=new Map();this.completed=new Map();this.busy=false;}
 async root(){
  if(this.override)return fs.realpath(this.override);
  let folder=path.join(os.homedir(),'Downloads');
  if(process.platform==='win32')folder=await new Promise(resolve=>{const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./Downloads-Path.ps1',import.meta.url))],{windowsHide:true,stdio:['ignore','pipe','ignore']});let output='';child.stdout.on('data',b=>output+=b);child.on('error',()=>resolve(folder));child.on('close',code=>resolve(code===0&&output.trim()?output.replace(/^\uFEFF/,'').trim():folder));});
  return fs.realpath(folder);
 }
 async scan(items){
  const root=await this.root(),files=[],warnings=[];let count=0,unfinished=0;
  const walk=async(dir,depth=0)=>{
   if(depth>30||++count>30000)throw Error('Downloads is too large to scan in one pass.');
   let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(e.code!=='ENOENT')warnings.push('Could not read '+path.relative(root,dir));return;}
   for(const entry of entries){if(entry.isSymbolicLink())continue;const file=path.join(dir,entry.name);
    if(entry.isDirectory())await walk(file,depth+1);
    else if(entry.isFile()){
     // qBittorrent removes this suffix after the file finishes.
     const finalName=entry.name.replace(/\.!qB$/i,'');
     if(!isVideo(finalName)&&!isSubtitle(finalName))continue;
     if(finalName!==entry.name){unfinished++;continue;}
     let st;try{st=await fs.stat(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}if(!st.size)continue;
     const sourceId=createHash('sha256').update(file+':'+st.size+':'+st.mtimeMs).digest('hex').slice(0,24);
     const relativePath=path.relative(root,file).replaceAll('\\','/');
     const video=isVideo(file),kind=video&&episodeCode(path.parse(entry.name).name,relativePath)?'series':'movie';
     const duplicates=video?duplicateCandidates(entry.name,items,relativePath,kind):[];
     const movieDuplicates=kind==='series'?duplicateCandidates(entry.name,items,relativePath,'movie'):[];
     // Keep a reviewed film match when an unchanged download is scanned from another window.
     this.entries.set(sourceId,Object.assign(this.entries.get(sourceId)||{},{path:file,root,st,duplicates:[...duplicates,...movieDuplicates]}));
     files.push({sourceId,name:entry.name,size:st.size,webkitRelativePath:relativePath,duplicates,movieDuplicates,kind});
     if(files.length>3000)throw Error('More than 3000 media files in Downloads. Please reduce the scan size.');
    }
   }
  };await walk(root);
  if(unfinished)warnings.push(`Skipped ${unfinished} unfinished qBittorrent media ${unfinished===1?'file':'files'}.`);
  return {path:root,files,warnings};
 }
}
