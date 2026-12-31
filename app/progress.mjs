import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
export function parseHistory(buffer){
 const text=Buffer.isBuffer(buffer)?buffer.toString(buffer[0]===255&&buffer[1]===254?'utf16le':'utf8'):buffer;
 const entries=[];let entry;
 for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)){
  if(/^\[.+\]$/.test(line.trim())){entry={position:0,rank:entries.length};entries.push(entry);}
  else if(entry){const at=line.indexOf('=');if(at<0)continue;const key=line.slice(0,at).trim(),value=line.slice(at+1).trim();
   if(key==='Path')entry.path=value;
   if(key==='Position'){const m=value.match(/^(\d+):([0-5]\d):([0-5]\d)$/);if(m)entry.position=+m[1]*3600 + +m[2]*60 + +m[3];}
  }
 }
 return entries.filter(e=>e.path);
}
export function inProgress(position,duration){return Number.isFinite(duration)&&position>=120&&duration-position>Math.max(120,duration*.05);}
const normalize=p=>path.win32.normalize(p).toLowerCase();
// Keep the entry and its ordering: zeroing the newest episode must not reveal an older one.
export function resetHistoryPosition(buffer,mediaPath){
 const encoding=buffer[0]===255&&buffer[1]===254?'utf16le':'utf8';
 const text=buffer.toString(encoding);
 let matched=false;
 const result=text.replace(/(^\s*\[[^\]\r\n]+\][^\r\n]*(?:\r?\n|$))([\s\S]*?)(?=^\s*\[[^\]\r\n]+\]|$(?![\s\S]))/gm,(section,header,body)=>{
  const file=body.match(/^Path\s*=([^\r\n]*)/m)?.[1]?.trim();
  if(!file||normalize(file)!==normalize(mediaPath))return section;
  matched=true;
  return header+body.replace(/^(Position\s*=)[^\r\n]*/gm,(_,prefix)=>prefix+'00:00:00');
 });
 if(!matched)throw Error('This file is no longer in MPC-BE history. Refresh and try again.');
 return Buffer.from(result,encoding);
}
function writeHistory(file,before,after){return new Promise((resolve,reject)=>{
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./Reset-Playback.ps1',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let output='';child.stdout.on('data',b=>output+=b);child.stderr.resume();child.stdin.on('error',()=>{});
 child.once('error',reject);child.once('close',code=>{try{const result=JSON.parse(output.replace(/^\uFEFF/,''));if(code||!result.ok)throw Error(result.error||'Could not reset MPC-BE history.');resolve();}catch(e){reject(e);}});
 child.stdin.end(JSON.stringify({file,before:before.toString('base64'),after:after.toString('base64')}));
});}
function durations(files){return new Promise((resolve,reject)=>{
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./Read-Durations.ps1',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let output='';const timer=setTimeout(()=>{child.kill();reject(Error('Duration lookup timed out'));},90000);
 child.stdout.on('data',b=>output+=b);child.stderr.resume();child.stdin.on('error',()=>{});
 child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('close',code=>{clearTimeout(timer);try{if(code)throw Error('Duration lookup failed');resolve(JSON.parse(output.replace(/^\uFEFF/,'')));}catch(e){reject(e);}});
 child.stdin.end(JSON.stringify(files));
});}
export class PlaybackProgress{
 constructor(get,put){this.aliases=get('movedPaths',{});this.cache=get('mediaDurations',{});this.put=put;this.value={positions:{},message:'Reading MPC-BE playback history…'};this.busy=false;this.last=0;}
 async reset(item){
  if(this.busy)throw Error('Playback history is updating. Try again in a moment.');
  if(!this.historyFile)throw Error('MPC-BE history is not available yet.');
  this.busy=true;
  try{
   const before=await fs.readFile(this.historyFile);
   const after=resetHistoryPosition(before,this.value.positions[item.id]?.historyPath||item.path);
   await writeHistory(this.historyFile,before,after);
   if(this.value.positions[item.id])this.value.positions[item.id]={...this.value.positions[item.id],position:0,inProgress:false};
   this.last=0;
  }finally{this.busy=false;}
 }
 async snapshot(items,settings){
  const portable=path.join(path.dirname(settings.player),'history.mpc_lst');
  const roaming=path.join(process.env.APPDATA||'','MPC-BE','history.mpc_lst');
  const ini=settings.player.replace(/\.exe$/i,'.ini');
  const candidates=await fs.access(ini).then(()=>[portable,roaming],()=>[roaming,portable]);
  let entries,error;this.historyFile=null;
  for(const file of candidates){
   try{entries=parseHistory(await fs.readFile(file));this.historyFile=file;break;}
   catch(e){if(e.code!=='ENOENT')error=e;}
  }
  const byPath=new Map(items.map(f=>[normalize(f.path),f])),positions={};
  for(const e of entries||[]){
   const f=byPath.get(normalize(this.aliases[e.path]||e.path));if(!f||positions[f.id])continue;
   const duration=this.cache[f.id]?.duration||null;
   positions[f.id]={historyPath:e.path,position:e.position,duration,rank:e.rank,inProgress:inProgress(e.position,duration)};
  }
  return {positions,readable:!!entries||!error,found:!!entries,message:entries?'Saved MPC-BE positions · Updates when the player closes.':error?'Playback history could not be read.':'No MPC-BE history yet.'};
 }
 durationFor(file){
  const cached=this.cache[file.id];
  return cached&&cached.size===file.size&&cached.duration>0?cached.duration:null;
 }
 rememberDuration(file,duration){
  if(!Number.isFinite(duration)||duration<=0||this.durationFor(file)===duration)return;
  this.cache[file.id]={size:file.size,duration};
  this.put('mediaDurations',this.cache);
 }
 async warm(files){
  const pending=files.filter(f=>!this.durationFor(f)).slice(0,100);
  if(!pending.length)return;
  const values=await durations(pending.map(e=>({id:e.id,path:e.path}))).catch(()=>({}));
  let changed=false;
  for(const f of pending){const duration=Number(values[f.id]);if(duration>0){this.cache[f.id]={size:f.size,duration};changed=true;}}
  if(changed)this.put('mediaDurations',this.cache);
 }
 async refresh(items,settings){
  if(this.busy||Date.now()-this.last<15000)return;this.busy=true;this.last=Date.now();
  try{
   const data=await this.snapshot(items,settings);
   await this.warm(items.filter(f=>data.positions[f.id]?.position>=120));
   for(const [id,p] of Object.entries(data.positions)){p.duration=this.cache[id]?.duration||null;p.inProgress=inProgress(p.position,p.duration);}
   this.value={positions:data.positions,message:data.message};
  }finally{this.busy=false;}
 }
}
