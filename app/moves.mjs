import {constants} from 'node:fs';
import {hashFile} from './downloads.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {component} from './importer.mjs';
export async function moveMovies(root,files,folder){
 const base=await fs.realpath(root),parts=folder?folder.split('/'):[];
 for(const part of parts)component(part);
 const inside=p=>{const rel=path.relative(base,p);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
 let targetDir=base;
 for(const part of parts){targetDir=path.join(targetDir,part);await fs.mkdir(targetDir).catch(e=>{if(e.code!=='EEXIST')throw e;});const st=await fs.lstat(targetDir);if(st.isSymbolicLink()||!st.isDirectory()||!inside(await fs.realpath(targetDir)))throw Error('Invalid destination folder.');}
 const moves=new Map();
 const attachmentDirs=new Set(),cleanAfter=new Set();
 const optionalDir=async p=>{try{const s=await fs.lstat(p);if(s.isSymbolicLink())throw Error('A linked attachment directory cannot be moved.');return s.isDirectory();}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 async function planExtras(from,to){
  if(!inside(from)||!inside(to)||!inside(await fs.realpath(from)))throw Error('Invalid attachment path.');
  attachmentDirs.add(to);cleanAfter.add(from);
  for(const e of await fs.readdir(from,{withFileTypes:true})){
   const a=path.join(from,e.name),b=path.join(to,e.name);
   if(e.isSymbolicLink())throw Error('A linked extra cannot be moved.');
   if(e.isDirectory())await planExtras(a,b);else if(e.isFile())moves.set(a,b);else throw Error('Unsupported movie attachment.');
  }
 }
 for(const file of files){
  if(!inside(await fs.realpath(file.path))||(await fs.lstat(file.path)).isSymbolicLink())throw Error('Movie must be inside the library.');
  const dir=path.dirname(file.path),stem=path.basename(file.path,path.extname(file.path)).toLowerCase();
  moves.set(file.path,path.join(targetDir,path.basename(file.path)));
  for(const subdir of ['', 'Subtitles','Subs']){
   const fromDir=path.join(dir,subdir);let entries;try{if((await fs.lstat(fromDir)).isSymbolicLink())continue;entries=await fs.readdir(fromDir,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')continue;throw e;}
   for(const entry of entries){const lower=entry.name.toLowerCase(),ext=path.extname(lower),name=lower.slice(0,-ext.length);if(entry.isFile()&&/\.(srt|ass|ssa|vtt|sub|idx|ac3|eac3|dts|mka|aac|flac)$/.test(ext)&&(name===stem||name.startsWith(stem+'.')))moves.set(path.join(fromDir,entry.name),path.join(targetDir,entry.name));}
  }
  if(dir.toLowerCase()!==targetDir.toLowerCase()){
   const extras=path.join(dir,'Extras'),name=path.basename(file.path,path.extname(file.path)),bundle=path.join(extras,name);
   if(await optionalDir(extras)&&await optionalDir(bundle)){
    const targetExtras=path.join(targetDir,'Extras');attachmentDirs.add(targetExtras);
    await planExtras(bundle,path.join(targetExtras,name));cleanAfter.add(extras);
   }
  }
 }
 const plan=[...moves].filter(([a,b])=>a.toLowerCase()!==b.toLowerCase()),targets=new Set();
 for(const [from,to]of plan){if(targets.has(to.toLowerCase()))throw Error('Two files would share a destination name.');targets.add(to.toLowerCase());try{await fs.lstat(to);throw Error('Destination already contains '+path.basename(to));}catch(e){if(e.code!=='ENOENT')throw e;}}
 async function linkOrCopy(from,to){
  try{await fs.link(from,to);}catch(e){if(!['ENOTSUP','EOPNOTSUPP','EPERM','EXDEV','ENOSYS'].includes(e.code))throw e;await fs.copyFile(from,to,constants.COPYFILE_EXCL);try{if(await hashFile(from)!==await hashFile(to))throw Error('File verification failed.');}catch(error){await fs.unlink(to);throw error;}}
 }
 const linked=[],removed=[],created=[];
 const emptyOnly=async d=>{try{await fs.rmdir(d);}catch(e){if(!['ENOENT','ENOTEMPTY','EEXIST','EBUSY','EPERM'].includes(e.code))throw e;}};
 try{
  for(const d of [...attachmentDirs].sort((a,b)=>a.length-b.length)){
   if(!inside(d)||!inside(await fs.realpath(path.dirname(d)))&&path.dirname(d)!==base)throw Error('Invalid destination for extras.');
   try{await fs.mkdir(d);created.push(d);}catch(e){if(e.code!=='EEXIST')throw e;}
   if(!await optionalDir(d)||!inside(await fs.realpath(d)))throw Error('Invalid destination for extras.');
  }
  for(const [from,to]of plan){await linkOrCopy(from,to);linked.push([from,to]);}for(const [from,to]of plan){await fs.unlink(from);removed.push([from,to]);}
 }catch(e){for(const [from,to]of removed.reverse())await linkOrCopy(to,from);for(const [,to]of linked)await fs.unlink(to);for(const d of created.reverse())await emptyOnly(d);throw e;}
 for(const d of [...cleanAfter].sort((a,b)=>b.length-a.length))await emptyOnly(d);
 return {moves:plan.map(([from,to])=>({from,to})),files:files.map(f=>({from:f.path,to:path.join(targetDir,path.basename(f.path))}))};
}
