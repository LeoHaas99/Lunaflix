import path from 'node:path';
import fs from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createHash,randomUUID} from 'node:crypto';
import {Downloads,downloadKind,duplicateCandidates,hashFile,inside,same} from './downloads.mjs';
import {inboxGroups} from './public/inbox-review.js';
import {isVideo,pairSubtitle} from './public/subtitles.js';

const snapshot=({dev,ino,size,mtimeMs,ctimeMs})=>({dev,ino,size,mtimeMs,ctimeMs});
const sample=file=>/(^|\/)samples?\//i.test(file.webkitRelativePath)||
 /(?:^|[._ -])sample(?:[._ -](?:\d+|[a-z]{2,3}))?$/i.test(path.parse(file.name).name);
const unchanged=async(file,st,{singleLink=false}={})=>{
 const current=await fs.lstat(file).catch(()=>null);
 return current?.isFile()&&(!singleLink||current.nlink===1)&&same(st,current)&&current.ctimeMs===st.ctimeMs&&await fs.realpath(file)===file;
};

async function inspectInboxFile(target,record,root){
 const st=await fs.lstat(target);
 if(!st.isFile()||st.nlink!==1||await fs.realpath(target)!==target||record&&!same(st,record.st))return;
 const source=record?.source;
 const original=source&&source.root===root&&inside(root,source.path)&&await unchanged(source.path,source.st).catch(()=>false);
 if(record&&st.ctimeMs!==record.st.ctimeMs){
  // Metadata changes can advance ctime without a write. Trust the new timestamp
  // only if both files stay unchanged throughout a full content comparison.
  if(!original||st.size!==source.st.size)return;
  const [copyHash,sourceHash]=await Promise.all([hashFile(target),hashFile(source.path)]);
  if(copyHash!==sourceHash||!await unchanged(source.path,source.st)||!await unchanged(target,st,{singleLink:true}))return;
 }
 return {st,original};
}

const folderFor=library=>path.join(path.dirname(library),'Lunaflix Inbox');
const packName=file=>file.webkitRelativePath.split('/')[0];

// Keep each download folder intact. Loose films only take subtitles that
// actually match them, even if there's just one video in Downloads.
function inboxBatches(files,needsMatch){
 const groups=Map.groupBy(files,f=>f.webkitRelativePath.includes('/')?packName(f):'');
 const batches=[];
 for(const [folder,group] of groups){
  const videos=group.filter(f=>isVideo(f.name)),names=videos.map(v=>v.name);
  const movies=new Map(videos.filter(needsMatch).map(v=>[v,[]]));
  const paired=new Set();
  for(const file of group){
   if(!movies.size)break;
   if(isVideo(file.name))continue;
   const {index,suffix}=pairSubtitle(file.name,names,file.webkitRelativePath,{automatic:true});
   if(index<0){
    // An unassigned track in a release folder needs its video for manual review.
    if(folder)movies.clear();
    continue;
   }
   if(movies.has(videos[index])){
    movies.get(videos[index]).push({file,suffix,original:file.name});
    paired.add(file);
   }
  }
  if(folder)batches.push({files:group,movies});
  else for(const file of group){
   if(paired.has(file))continue;
   const tracks=movies.get(file);
   batches.push({files:tracks?[file,...tracks.map(t=>t.file)]:[file],movies});
  }
 }
 return batches;
}

async function inboxPath(settings,downloads,kind,create=true){
 const library=await fs.realpath(kind==='series'?settings.series:settings.movies);
 const folder=folderFor(library);
 for(const root of [downloads,library,settings.movies,settings.series]){
  if(!path.relative(root,folder)||inside(root,folder)||inside(folder,root))throw Error('The inbox must be separate from Downloads and the library.');
 }
 if(create){
  try{await fs.mkdir(folder);}catch(e){if(e.code!=='EEXIST')throw e;}
 }
 if(!(await fs.lstat(folder)).isDirectory()||await fs.realpath(folder)!==folder)throw Error('The inbox cannot be a link or junction.');
 return folder;
}

// One writer per PC. The index survives restarts. No entry is importable until
// the entire download folder, including subtitles, has passed verification.
export class Inbox{
 constructor({downloads,settings,get,put,quietMs=60000,autoImport,reserved=()=>false}){
  this.downloads=downloads;
  this.scanner=new Downloads(downloads.override);
  this.settings=settings;
  this.quietMs=quietMs;
  this.autoImport=autoImport;
  this.reserved=reserved;
  this.records=get('downloadInbox',{});
  this.save=()=>put('downloadInbox',this.records);
  this.ignored=new Set(get('ignoredDownloads',[]));
  this.saveIgnored=()=>put('ignoredDownloads',[...this.ignored]);
  this.ready=new Map();
  this.failures=new Map();
  this.warnings=[];
  this.revision=0;
 }
 start(){
  void this.check();
  this.timer=setInterval(()=>this.check(),30000).unref();
 }
 check({refresh=false}={}){
  if(this.cleaning)return;
  if(!this.work)this.work=this.run(refresh).catch(e=>{this.warnings=[e.message];}).finally(()=>{this.work=null;this.current=null;});
  return this.work;
 }
 available(){
  return [...this.ready.values()].filter(file=>!this.reserved(this.downloads.entries.get(file.sourceId).path));
 }
 status(available=this.available()){
  const groups=inboxGroups(available);
  const reviewMovies=groups.filter(group=>group.kind==='movie').length;
  const reviewSeries=groups.length-reviewMovies;
  return {current:this.current,checking:!!this.work,ready:available.length,reviewMovies,reviewSeries,revision:this.revision,warnings:this.warnings};
 }
 list(items){
  const files=[];
  for(const file of this.available()){
   const source=this.downloads.entries.get(file.sourceId);
   const {name,webkitRelativePath:relative,kind}=file;
   const duplicates=isVideo(name)?duplicateCandidates(name,items,relative,kind):[];
   const movieDuplicates=kind==='series'?duplicateCandidates(name,items,relative,'movie'):[];
   source.duplicates=[...duplicates,...movieDuplicates];
   files.push({...file,duplicates,movieDuplicates});
  }
  return {path:this.folders?.join(' · '),files,warnings:this.warnings,inbox:this.status(files)};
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
 needsMatch(file){
  const prior=this.records[file.sourceId];
  return this.autoImport&&file.kind==='movie'&&isVideo(file.name)&&(!prior||prior.autoPending);
 }
 async cleanupPlan(){
  const settings={...this.settings()},root=await this.scanner.root(),folders=new Set(),warnings=new Set();
  // Both libraries must stay outside every cleanup folder, including junction targets.
  for(const key of ['movies','series']){
   try{settings[key]=await fs.realpath(settings[key]);}
   catch(error){
    if(error.code!=='ENOENT')throw error;
    warnings.add('The '+(key==='movies'?'movie':'series')+' drive or folder is unavailable.');
   }
  }
  const candidates=new Map(),byPath=new Map(Object.entries(this.records).map(([id,r])=>[r.path,{id,...r}]));
  for(const kind of ['movie','series']){
   try{folders.add(await inboxPath(settings,root,kind,false));}
   catch(error){
    if(error.code!=='ENOENT')warnings.add(error.message);
   }
  }
  for(const folder of folders){
   for(const entry of await fs.readdir(folder,{withFileTypes:true})){
    if(!entry.isFile())continue;
    const target=path.join(folder,entry.name),record=byPath.get(target);
    const partial=/^\.lunaflix-([a-f0-9]{24})\.partial$/.exec(entry.name);
    if(!record&&!partial)continue;
    const id=record?.id??partial[1];
    if(partial&&id===this.current?.sourceId)continue;
    const checked=await inspectInboxFile(target,record,root).catch(()=>null);
    if(!checked){
     warnings.add('Changed or linked inbox files were left out.');
     continue;
    }
    const {st,original}=checked,source=record?.source;
    const state=partial?'partial':original?'copy':'only';
    const name=record?.file.webkitRelativePath||entry.name;
    // Bind selection to this file and its warning. Losing the original requires a new review.
    const key=createHash('sha256').update(JSON.stringify([target,snapshot(st),id,state])).digest('hex');
    candidates.set(key,{id,target,st,source,entry:{key,name,size:st.size,state}});
   }
  }
  return {candidates,warnings:[...warnings]};
 }
 async reviewCleanup(){
  const {candidates,warnings}=await this.cleanupPlan();
  const files=Array.from(candidates.values(),c=>c.entry).sort((a,b)=>b.size-a.size);
  const ignored=[];
  for(const key of this.ignored){
   const source=this.scanner.entries.get(key);
   if(source)ignored.push({key,name:path.relative(source.root,source.path),size:source.st.size});
  }
  return {files,ignored,warnings};
 }
 async cleanup(action,keys,confirmOnly=false){
  if(!['remove','restore'].includes(action)||!Array.isArray(keys)||!keys.length||new Set(keys).size!==keys.length)
   throw new RangeError('Select the inbox files to change.');
  if(this.work||this.cleaning)throw new RangeError('Lunaflix is preparing downloads. Try again when it finishes.');
  if(action==='restore'){
   if(keys.some(key=>!this.ignored.has(key)))throw new RangeError('Review skipped downloads again.');
   for(const key of keys)this.ignored.delete(key);
   this.saveIgnored();
   void this.check();
   return {restored:keys.length};
  }
  this.cleaning=true;
  try{
   const {candidates}=await this.cleanupPlan();
   if(keys.some(key=>!candidates.has(key)))throw new RangeError('The inbox changed. Review the files again.');
   if(confirmOnly!==true&&keys.some(key=>candidates.get(key).entry.state==='only'))
    throw new RangeError('Confirm that you may be deleting the only copy.');
   const skipped=[];
   let removed=0,bytes=0;
   for(const key of keys){
    const {id,target,st,source,entry}=candidates.get(key);
    try{
     if(entry.state==='copy'&&!await unchanged(source.path,source.st))throw Error('Original changed.');
     if(!await unchanged(target,st,{singleLink:true}))throw Error('Inbox file changed.');
     await fs.unlink(target);
    }catch{skipped.push(entry.name);continue;}
    if(entry.state!=='partial'){
     this.hide(id);
     delete this.records[id];
    }
    if(entry.state==='copy'||entry.state==='partial'&&this.scanner.entries.has(id)&&!this.records[id])this.ignored.add(id);
    removed++;
    bytes+=st.size;
   }
   this.saveIgnored();
   this.save();
   return {removed,bytes,skipped};
  }finally{this.cleaning=false;}
 }
 async run(refresh){
  // Keep the last complete list of skipped downloads visible during a refresh.
  const scanner=new Downloads(this.scanner.override);
  const scan=await scanner.scan([],{quietBefore:Date.now()-this.quietMs});
  this.scanner=scanner;
  this.scanner.override=scan.path;
  this.warnings=scan.warnings;
  // IDs include the source path and file snapshot. Replacements are new downloads.
  const previous=this.ignored.size;
  for(const id of this.ignored)if(!this.scanner.entries.has(id))this.ignored.delete(id);
  if(this.ignored.size!==previous)this.saveIgnored();
  // Older indexes also contain copies that disappeared before the last
  // restart. With no original, only offer copies we know were present.
  let changed=false;
  for(const [id,record] of Object.entries(this.records)){
   const {source,file}=record;
   if(sample(file)){delete this.records[id];changed=true;continue;}
   // Keep verified copies usable even after the original leaves Downloads.
   // An episode previously mistaken for a film must never resume film matching.
   if(file.kind==='movie'&&downloadKind(file.name,file.webkitRelativePath)==='series'){
    file.kind='series';
    delete record.autoPending;
    changed=true;
   }
   if(source.root!==scan.path||this.scanner.entries.has(id)||scan.blocked.has(file.webkitRelativePath.split('/')[0]))continue;
   const missing=await fs.lstat(source.path).then(()=>false,e=>e.code==='ENOENT');
   if(!missing)continue;
   if(refresh){
    const confirmed=await unchanged(record.path,record.st);
    if(record.confirmed!==confirmed){record.confirmed=confirmed;changed=true;}
   }
   if(record.confirmed||record.autoPending&&record.confirmed!==false){
    this.scanner.entries.set(id,source);
    scan.files.push(file);
   }
  }
  if(changed)this.save();
  const folders=new Map();
  const eligible=scan.files.filter(f=>!sample(f)&&!this.ignored.has(f.sourceId)&&!this.downloads.completed.has(f.sourceId));
  const batches=inboxBatches(eligible,f=>this.needsMatch(f));
  const available=new Set(scan.files.map(f=>f.sourceId));
  for(const id of this.ready.keys())if(!available.has(id))this.hide(id);
  // Restore previously verified titles before starting another long copy.
  const pending=files=>files.some(f=>!this.records[f.sourceId]);
  const failures=this.failures;
  this.failures=new Map();
  for(const {files,movies} of batches.sort((a,b)=>pending(a.files)-pending(b.files))){
   const batch=files.map(f=>f.sourceId).sort().join(',');
   if(!refresh&&failures.has(batch)){
    this.failures.set(batch,failures.get(batch));
    this.warnings.push(failures.get(batch));
    continue;
   }
   try{
    // Downloads IDs include file identity and timestamps. Restore unchanged
    // reviews directly from the index, including after a restart. The transfer
    // revalidates the actual copy before publishing or removing any original.
    if(refresh||pending(files)||files.some(f=>this.records[f.sourceId].autoPending)){
     await this.stageBatch(files,folders,scan.path,available);
    }
    const arriving=[];
    for(const file of files){
     const id=file.sourceId,source=this.scanner.entries.get(id);
     if(this.downloads.completed.has(id)||this.ready.has(id)||!this.records[id])continue;
     this.downloads.entries.set(id,{...source,staged:this.records[id]});
     arriving.push(file);
    }
    // Decide before offering the same files for manual import. A lookup
    // failure leaves the verified batch available for review.
    for(const file of arriving){
     const record=this.records[file.sourceId];
     if(!record?.autoPending||!this.autoImport)continue;
     const tracks=movies.get(file);
     if(tracks&&tracks.every(t=>this.records[t.file.sourceId])){
      this.current={sourceId:file.sourceId,name:file.name,phase:'Matching film',bytes:0,size:file.size};
      try{await this.autoImport(file,tracks);}
      catch(error){this.warnings.push(file.name+' — '+error.message);}
      finally{this.current=null;}
     }
     delete record.autoPending;
     this.save();
    }
    for(const file of arriving){
     const id=file.sourceId;
     if(this.downloads.completed.has(id)||!this.records[id])continue;
     this.ready.set(id,file);
     this.revision++;
    }
   }catch(error){
    for(const file of files)this.hide(file.sourceId);
    const warning=files[0].name+' — '+error.message+' Retry with Check Downloads.';
    this.warnings.push(warning);
    this.failures.set(batch,warning);
   }
  }
  this.folders=[...new Set(Object.values(this.records).map(record=>path.dirname(record.path)))];
 }
 async stageBatch(files,folders,root,available){
  // When the last episode is dismissed, keep its remaining subtitles on the TV drive.
  let kind=files.find(f=>isVideo(f.name))?.kind;
  if(!kind){
   const prior=files.map(f=>this.records[f.sourceId]).find(Boolean);
   const seriesInbox=prior&&await fs.realpath(this.settings().series).then(folderFor,()=>null);
   kind=prior&&path.dirname(prior.path)===seriesInbox?'series':'movie';
  }
  if(!folders.has(kind))folders.set(kind,await inboxPath(this.settings(),root,kind));
  const folder=folders.get(kind);
  let copied=false;
  for(const file of files){
   const id=file.sourceId,source=this.scanner.entries.get(id),record=this.records[id];
   if(this.downloads.completed.has(id))continue;
   const checked=record&&path.dirname(record.path)===folder&&await inspectInboxFile(record.path,record,root).catch(()=>null);
   if(checked){
    if(!record.confirmed||checked.st.ctimeMs!==record.st.ctimeMs){
     record.st=snapshot(checked.st);
     record.confirmed=true;
     this.save();
    }
    continue;
   }
   this.hide(id);
   await this.stage(file,source,folder);
   copied=true;
  }
  if(!copied)return;
  // Files and incomplete markers can arrive while a large copy is running.
  for(const pack of new Set(files.map(packName))){
   const latest=await new Downloads(root).scan([],{quietBefore:Date.now()-this.quietMs,onlyPack:pack});
   if(latest.blocked.has(pack)||latest.files.some(f=>!available.has(f.sourceId)))
    throw Error('Folder changed. Waiting for the next check.');
  }
 }
 async stage(file,source,folder){
  if(!await unchanged(source.path,source.st))throw Error('Download changed. Waiting for the next check.');
  const id=file.sourceId;
  const partial=path.join(folder,'.lunaflix-'+id+'.partial');
  const target=path.join(folder,id+'-'+file.name.slice(-145));
  const state=this.current={sourceId:id,name:file.name,phase:'Copying',bytes:0,size:source.st.size};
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
   const record={path:final,st:snapshot(await fs.lstat(final)),confirmed:true,file,source:{path:source.path,root:source.root,st:snapshot(source.st)}};
   // Remember an interrupted arrival, but never reprocess an old review on restart.
   if(this.needsMatch(file))record.autoPending=true;
   this.records[id]=record;
   this.save();
  }finally{
   if(created)await fs.unlink(partial).catch(()=>{});
   this.current=null;
  }
 }
}
