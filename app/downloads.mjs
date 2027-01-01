import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {episodeCode,guess,receive} from './importer.mjs';
import {isVideo,isSubtitle} from './public/subtitles.js';
import {notifyVerifiedImport} from './import-notices.mjs';
const normalize=s=>s.toLowerCase().replace(/\b(?:extended|edition|directors? cut|the final cut|dc|remastered|version \d+)\b/g,'').replace(/[^a-z0-9]/g,'');
export const downloadKind=(name,relativePath)=>isVideo(name)&&episodeCode(path.parse(name).name,relativePath)?'series':'movie';
export function duplicateCandidates(name,items,relativePath,kind=downloadKind(name,relativePath)){
 const info=guess(name,kind,relativePath),title=normalize(info.title);
 const ep=episodeCode(info.episode);
 return items.filter(i=>{
  if(i.kind!==kind||kind==='movie'&&info.year&&i.year&&String(i.year)!==info.year)return false;
  if(ep&&(Number(i.season)!==+ep.season||Number(i.episode)!==+ep.episode))return false;
  const other=normalize(i.title);if(title===other)return true;
  if(Math.min(title.length,other.length)<7)return false;
  const grams=s=>new Set(Array.from({length:s.length-1},(_,j)=>s.slice(j,j+2))),a=grams(title),b=grams(other);
  return 2*[...a].filter(x=>b.has(x)).length/(a.size+b.size)>=.88;
 }).map(i=>({id:i.id,groupId:i.groupId,title:i.title,year:i.year,path:i.path,name:path.basename(i.path),size:i.size}));
}
export const same=(a,b)=>a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ino===b.ino&&a.dev===b.dev;
export const inside=(root,file)=>{const relative=path.relative(root,file);return relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);};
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
export async function verifiedTransfer(source,target,root,{replace=null,replaceSnapshot=null,snapshot=null,onProgress,staged=null,notify=notifyVerifiedImport}={}){
 const realRoot=await fs.realpath(root);
 const realSource=await fs.realpath(source).catch(e=>{
  if(staged&&e.code==='ENOENT')return null;
  throw e;
 });
 if(!inside(realRoot,realSource||source)||(realSource||source).toLowerCase()===path.resolve(target).toLowerCase())throw Error('Source must be inside Downloads and different from the destination.');
 const before=realSource?await fs.lstat(source):snapshot;
 if(realSource&&(!before.isFile()||snapshot&&!same(snapshot,before)))throw Error('Source changed since scanning. Rescan Downloads.');
 if(inside(realRoot,path.resolve(target)))throw Error('Choose an HDD destination outside Downloads.');
 if(staged&&realSource&&(before.ctimeMs!==snapshot.ctimeMs||realSource!==path.resolve(source)))throw Error('Download changed. Refresh the inbox.');
 if(!replace||path.resolve(replace).toLowerCase()!==path.resolve(target).toLowerCase()){try{await fs.lstat(target);throw Error('Destination already exists. Choose another version name or Replace.');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const previous=replace?await fs.lstat(replace):null;if(previous&&(!previous.isFile()||previous.isSymbolicLink()))throw Error('Replacement target is not a regular file.');
 if(replaceSnapshot&&!same(replaceSnapshot,previous))throw Error('The version selected for replacement has changed. Review it again.');
 const temp=staged?.path||path.join(path.dirname(target),'.lunaflix-verified-'+randomUUID()+'.partial');
 let backup=null,installed=false;
 try{
  let digest;
  if(staged){
   const st=await fs.lstat(temp);
   if(!st.isFile()||!same(staged.st,st)||st.ctimeMs!==staged.st.ctimeMs||st.size!==before.size||await fs.realpath(temp)!==temp)
    throw Error('The inbox copy changed. Refresh the inbox.');
  }else{
   digest=await receive(createReadStream(source),temp,before.size,bytes=>onProgress?.('Copying',bytes));
   const handle=await fs.open(temp,'r+');try{await handle.sync();}finally{await handle.close();}
   if(await hashFile(temp,bytes=>onProgress?.('Verifying copy',bytes))!==digest||!same(before,await fs.stat(source)))throw Error('Verification failed or the download is still changing. Original kept.');
  }
  if(replace){if(!same(previous,await fs.lstat(replace)))throw Error('Existing video changed. Please review again.');backup=replace+'.lunaflix-replaced-'+randomUUID();await fs.rename(replace,backup);}
  // A link on the library volume publishes the exact verified file, exclusively.
  // Never silently start another multi-GB copy for a staged import.
  try{await fs.link(temp,target);}catch(e){
   if(e.code==='EEXIST')throw Error('Destination already exists. Choose another version name or Replace.');
   if(staged)throw Error('The inbox and destination must be on the same drive with hard link support.');
   await fs.copyFile(temp,target,1);
  }
  installed=true;
  const verified=staged?same(staged.st,await fs.lstat(target)):await hashFile(target,bytes=>onProgress?.('Verifying final file',bytes))===digest;
  if(!verified)throw Error('Final verification failed. Original kept.');
  let warning='';
  // Only publish a final, verified video. A failed handoff must never undo
  // the copy. Revalidate Downloads again after the client releases the file.
  if(isVideo(source)){
   const current=await fs.lstat(source).catch(()=>null);
   if((!realSource&&!current)||(current&&same(before,current)&&current.ctimeMs===before.ctimeMs)){
    const published=await fs.lstat(target);
    try{await notify(realSource||source,before);}
    catch{warning='Imported, but the download manager could not be notified.';}
    const confirmed=await fs.lstat(target).catch(()=>null);
    if(!confirmed||!same(published,confirmed)||published.ctimeMs!==confirmed.ctimeMs){
     // A different file may now own this path. Keep all recovery copies
     // and do not run the rollback that would unlink the new occupant.
     installed=false;
     const recovery=backup?' Previous version recovery file: '+backup:'';
     backup=null;
     throw Error('The library file changed during notification. Original kept.'+recovery);
    }
   }
  }
  if(realSource){
   const after=await fs.lstat(source).catch(()=>null);
   if(!after||!same(before,after)||before.ctimeMs!==after.ctimeMs||(await fs.realpath(source))!==realSource)warning='Imported, but the source changed and was kept in Downloads.';
   else{try{await fs.unlink(source);await pruneTransferredFolders(realRoot,realSource);}catch{warning='Copied and verified, but Downloads cleanup could not finish. The remaining source was kept.';}}
  }
  if(backup){await fs.unlink(backup).catch(()=>{warning+=' Previous version retained as a recovery file on the HDD.';});backup=null;}
  if(staged)await fs.unlink(temp).catch(()=>{warning+=' Could not remove the inbox link.';});
  return {ok:true,warning,target};
 }catch(e){
  if(backup){if(installed)await fs.unlink(target).catch(()=>{});try{await fs.rename(backup,replace);}catch{throw Error('Original source kept. Previous version recovery file: '+backup);}}
  else if(installed)await fs.unlink(target).catch(()=>{});
  throw e;
 }finally{if(!staged)await fs.unlink(temp).catch(()=>{});}
}
export class Downloads{
 constructor(override=null){this.override=override;this.entries=new Map();this.completed=new Map();this.busy=false;}
 async root(){
  if(this.override)return fs.realpath(this.override);
  let folder=path.join(os.homedir(),'Downloads');
  if(process.platform==='win32')folder=await new Promise(resolve=>{const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./Downloads-Path.ps1',import.meta.url))],{windowsHide:true,stdio:['ignore','pipe','ignore']});let output='';child.stdout.on('data',b=>output+=b);child.on('error',()=>resolve(folder));child.on('close',code=>resolve(code===0&&output.trim()?output.replace(/^\uFEFF/,'').trim():folder));});
  return fs.realpath(folder);
 }
 async scan(items,{quietBefore,onlyPack}={}){
  const root=await this.root(),files=[],warnings=[],blocked=new Set();let count=0,unfinished=0;
  const pack=file=>path.relative(root,file).split(path.sep)[0];
  const walk=async(dir,depth=0)=>{
   if(depth>30||++count>30000)throw Error('Downloads is too large to scan in one pass.');
   let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(dir===root)throw e;blocked.add(pack(dir));if(e.code!=='ENOENT')warnings.push('Could not read '+path.relative(root,dir));return;}
   for(const entry of entries){if(entry.isSymbolicLink())continue;const file=path.join(dir,entry.name);
    const base=file.replace(/\.(?:!qB|!ut|part|partial|crdownload|download|aria2|tmp)$/i,'');
    if(onlyPack&&depth===0&&pack(base)!==onlyPack)continue;
    if(base!==file){blocked.add(pack(base));if(entry.isDirectory())continue;}
    if(entry.isDirectory())await walk(file,depth+1);
    else if(entry.isFile()){
     // qBittorrent removes this suffix after the file finishes.
     const finalName=entry.name.replace(/\.!qB$/i,'');
     if(!isVideo(finalName)&&!isSubtitle(finalName))continue;
     if(finalName!==entry.name){unfinished++;continue;}
     let st;try{st=await fs.lstat(file);}catch(e){if(e.code==='ENOENT'){blocked.add(pack(file));continue;}throw e;}
     if(!st.isFile()||!st.size||Math.max(st.mtimeMs,st.ctimeMs)>quietBefore)blocked.add(pack(file));
     if(!st.isFile()||!st.size)continue;
     const sourceId=createHash('sha256').update([file,st.size,st.mtimeMs,st.ctimeMs,st.dev,st.ino].join(':')).digest('hex').slice(0,24);
     const relativePath=path.relative(root,file).replaceAll('\\','/');
     const kind=downloadKind(entry.name,relativePath);
     const duplicates=isVideo(file)?duplicateCandidates(entry.name,items,relativePath,kind):[];
     const movieDuplicates=kind==='series'?duplicateCandidates(entry.name,items,relativePath,'movie'):[];
     // Keep a reviewed film match when an unchanged download is scanned from another window.
     this.entries.set(sourceId,Object.assign(this.entries.get(sourceId)||{},{path:file,root,st,duplicates:[...duplicates,...movieDuplicates]}));
     files.push({sourceId,name:entry.name,size:st.size,webkitRelativePath:relativePath,duplicates,movieDuplicates,kind});
     if(files.length>3000)throw Error('More than 3000 media files in Downloads. Please reduce the scan size.');
    }
   }
  };await walk(root);
  if(quietBefore!==undefined){
   if(blocked.size)warnings.push('Waiting for '+blocked.size+' unfinished or recently changed '+(blocked.size===1?'download.':'downloads.'));
   return {path:root,files:files.filter(f=>!blocked.has(f.webkitRelativePath.split('/')[0])),warnings,blocked};
  }
  if(unfinished)warnings.push(`Skipped ${unfinished} unfinished qBittorrent media ${unfinished===1?'file':'files'}.`);
  return {path:root,files,warnings};
 }
}
