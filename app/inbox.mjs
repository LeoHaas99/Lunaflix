import path from 'node:path';
import fs from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createHash,randomUUID} from 'node:crypto';
import {Downloads,duplicateCandidates,hashFile,inside,same} from './downloads.mjs';
import {isVideo} from './public/subtitles.js';

const snapshot=({dev,ino,size,mtimeMs,ctimeMs})=>({dev,ino,size,mtimeMs,ctimeMs});
const sample=file=>/(^|\/)samples?\//i.test(file.webkitRelativePath)||
 /(?:^|[._ -])sample(?:[._ -](?:\d+|[a-z]{2,3}))?$/i.test(path.parse(file.name).name);
const unchanged=async(file,st)=>{
 const current=await fs.lstat(file).catch(()=>null);
 return current?.isFile()&&same(st,current)&&current.ctimeMs===st.ctimeMs&&await fs.realpath(file)===file;
};

async function inboxPath(settings,downloads,kind){
 const library=await fs.realpath(kind==='series'?settings.series:settings.movies);
 const folder=path.join(path.dirname(library),'Lunaflix Inbox');
 for(const root of [downloads,library,settings.movies,settings.series]){
  if(!path.relative(root,folder)||inside(root,folder)||inside(folder,root))throw Error('The inbox must be separate from Downloads and the library.');
 }
 try{await fs.mkdir(folder);}catch(e){if(e.code!=='EEXIST')throw e;}
 if(!(await fs.lstat(folder)).isDirectory()||await fs.realpath(folder)!==folder)throw Error('The inbox cannot be a link or junction.');
 return folder;
}

// One writer per PC. The index survives restarts. No entry is importable until
// the entire download folder, including subtitles, has passed verification.
export class Inbox{
 constructor({downloads,settings,get,put,quietMs=60000}){
  this.downloads=downloads;
  this.scanner=new Downloads(downloads.override);
  this.settings=settings;
  this.quietMs=quietMs;
  this.records=get('downloadInbox',{});
  this.save=()=>put('downloadInbox',this.records);
  this.ready=new Map();
  this.warnings=[];
  this.revision=0;
 }
 start(){
  void this.check();
  this.timer=setInterval(()=>this.check(),30000).unref();
 }
 check(){
  if(!this.work)this.work=this.run().catch(e=>{this.warnings=[e.message];}).finally(()=>{this.work=null;this.current=null;});
  return this.work;
 }
 status(){
  return {current:this.current,checking:!!this.work,ready:this.ready.size,revision:this.revision,warnings:this.warnings};
 }
 list(items){
  const files=[];
  for(const file of this.ready.values()){
   const source=this.downloads.entries.get(file.sourceId);
   const {name,webkitRelativePath:relative,kind}=file;
   const duplicates=isVideo(name)?duplicateCandidates(name,items,relative,kind):[];
   const movieDuplicates=kind==='series'?duplicateCandidates(name,items,relative,'movie'):[];
   source.duplicates=[...duplicates,...movieDuplicates];
   files.push({...file,duplicates,movieDuplicates});
  }
  return {path:this.folders?.join(' · '),files,warnings:this.warnings,inbox:this.status()};
 }
 imported(id){
  this.ready.delete(id);
  this.revision++;
  delete this.records[id];
  this.save();
 }
 hide(id){
  if(this.ready.delete(id))this.revision++;
  this.downloads.entries.delete(id);
 }
 async run(){
  this.scanner.entries.clear();
  const scan=await this.scanner.scan([],{quietBefore:Date.now()-this.quietMs});
  this.scanner.override=scan.path;
  this.warnings=scan.warnings;
  // A user can remove the original after the copy is complete. Restore the
  // verified inbox entry without treating a changed original as the old one.
  let changed=false;
  for(const [id,record] of Object.entries(this.records)){
   const {source,file}=record;
   if(sample(file)){delete this.records[id];changed=true;continue;}
   if(source.root!==scan.path||this.scanner.entries.has(id)||scan.blocked.has(file.webkitRelativePath.split('/')[0]))continue;
   const missing=await fs.lstat(source.path).then(()=>false,e=>e.code==='ENOENT');
   if(missing&&await unchanged(record.path,record.st)){
    this.scanner.entries.set(id,source);
    scan.files.push(file);
   }
  }
  if(changed)this.save();
  const packs=new Map(),folders=new Map();
  for(const file of scan.files){
   if(sample(file)||this.downloads.completed.has(file.sourceId))continue;
   const pack=file.webkitRelativePath.split('/')[0];
   if(!packs.has(pack))packs.set(pack,[]);
   packs.get(pack).push(file);
  }
  const available=new Set(scan.files.map(f=>f.sourceId));
  for(const id of this.ready.keys())if(!available.has(id))this.hide(id);
  // Restore previously verified titles before starting another long copy.
  const pending=files=>files.some(f=>!this.records[f.sourceId]);
  for(const [pack,files] of [...packs].sort((a,b)=>pending(a[1])-pending(b[1]))){
   const kind=files.find(f=>isVideo(f.name))?.kind||'movie';
   try{
    if(!folders.has(kind))folders.set(kind,await inboxPath(this.settings(),scan.path,kind));
    const folder=folders.get(kind);
    this.folders=[...new Set(folders.values())];
    let copied=false;
    for(const file of files){
     const id=file.sourceId,source=this.scanner.entries.get(id),record=this.records[id];
     if(this.downloads.completed.has(id))continue;
     if(record&&path.dirname(record.path)===folder&&await unchanged(record.path,record.st))continue;
     this.hide(id);
     await this.stage(file,source,folder);
     copied=true;
    }
    if(copied){
     // Files and incomplete markers can arrive while a large copy is running.
     const latest=await new Downloads(scan.path).scan([],{quietBefore:Date.now()-this.quietMs,onlyPack:pack});
     if(latest.blocked.has(pack)||latest.files.some(f=>!available.has(f.sourceId)))
      throw Error('Folder changed. Waiting for the next check.');
    }
    for(const file of files){
     const id=file.sourceId,source=this.scanner.entries.get(id);
     if(this.downloads.completed.has(id)||this.ready.has(id)||!this.records[id])continue;
     this.downloads.entries.set(id,{...source,staged:this.records[id]});
     this.ready.set(id,file);
     this.revision++;
    }
   }catch(error){
    for(const file of files)this.hide(file.sourceId);
    this.warnings.push(files[0].name+' — '+error.message);
   }
  }
 }
 async stage(file,source,folder){
  if(!await unchanged(source.path,source.st))throw Error('Download changed. Waiting for the next check.');
  const id=file.sourceId;
  const partial=path.join(folder,'.lunaflix-'+id+'.partial');
  const target=path.join(folder,id+'-'+file.name.slice(-145));
  const state=this.current={name:file.name,phase:'Copying',bytes:0,size:source.st.size};
  // A stopped server can leave only its own incomplete file here.
  const old=await fs.lstat(partial).catch(()=>null);
  if(old?.isFile()&&old.nlink===1)await fs.unlink(partial);
  const free=await fs.statfs(folder);
  if(free.bavail*free.bsize<source.st.size+1024**3)throw Error('Not enough space in the inbox.');
  const hash=createHash('sha256');
  let created=false;
  const output=createWriteStream(partial,{flags:'wx',flush:true});
  output.once('open',()=>{created=true;});
  try{
   await pipeline(createReadStream(source.path),async function* (input){
    for await(const chunk of input){hash.update(chunk);state.bytes+=chunk.length;yield chunk;}
   },output);
   state.phase='Verifying';state.bytes=0;
   if(state.size!==output.bytesWritten||await hashFile(partial,n=>state.bytes=n)!==hash.digest('hex')||!await unchanged(source.path,source.st))
    throw Error('Verification failed or download changed. Original kept.');
   let final=target;
   try{await fs.link(partial,target);}catch(e){
    if(e.code!=='EEXIST')throw e;
    final=path.join(folder,randomUUID()+'-'+file.name.slice(-145));
    await fs.link(partial,final);
   }
   await fs.unlink(partial);
   created=false;
   this.records[id]={path:final,st:snapshot(await fs.lstat(final)),file,source:{path:source.path,root:source.root,st:snapshot(source.st)}};
   this.save();
  }finally{
   if(created)await fs.unlink(partial).catch(()=>{});
   this.current=null;
  }
 }
}
