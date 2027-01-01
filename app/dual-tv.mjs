import {overlayArguments,playbackTitle,playbackTracks} from './player.mjs';
import {nativeUhdHdr} from './movie-formats.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

// The helper owns the two windows and the temporary Sunshine instance. EOF on
// its parent pipe is also a request to restore normal operation.
export function dualHost(base,receive,closed){
 const exe=join(base,'dual','Lunaflix-Dual.exe');
 if(!existsSync(exe))throw Error('Install the optional Dual TV components with Install.ps1 -DualTV.');
 const child=spawn(exe,[],{cwd:join(base,'dual'),windowsHide:true,stdio:['pipe','pipe','ignore']});
 const lines=createInterface({input:child.stdout});
 let ended=false;
 const finish=()=>{if(!ended){ended=true;closed();}};
 child.once('close',finish);
 child.once('exit',()=>{
  // A grandchild with an inherited output handle can delay 'close' on Windows.
  setTimeout(()=>{if(!ended){child.stdout.destroy();finish();}},1000).unref();
 });
 child.once('error',finish);
 child.stdin.on('error',()=>child.stdin.destroy());
 lines.on('line',line=>{
  try{receive(JSON.parse(line));}catch{child.stdin.end();}
 });
 return message=>{
  if(!child.stdin.writable)throw Error('Dual TV is shutting down.');
  if(message)child.stdin.write(JSON.stringify(message)+'\n');
  else child.stdin.end();
 };
}

// This belongs to the installed copy, not a profile or library backup.
// An empty flag carries no credentials, movie paths or old session keys.
export const signInFlag=base=>installationFlag(join(base,'dual','resume-at-sign-in'));
export const localRtxFlag=base=>installationFlag(join(base,'dual','prefer-local-rtx'));
function installationFlag(file){
 return {
  pending:()=>existsSync(file),
  set:on=>{if(on)writeFileSync(file,'',{flag:'a'});else rmSync(file,{force:true});}
 };
}

async function needsLocalRtx(probe,file){
 // Unknown formats keep the owner's existing priority policy. A failed
 // probe must never stop MPC-BE from opening a playable file.
 try{return !nativeUhdHdr(await probe(file));}
 catch{return true;}
}

export class DualTV {
 constructor({profiles,cache,notify,host,running,settings=()=>({}),signIn,localRtx,probe}){
  Object.assign(this,{profiles,cache,notify,host,running,settings,signIn,localRtx,probe});
  this.slots=new Map();
  this.state='off';
  this.error='';
 }
 status(){
  return {state:this.state,error:this.error,connected:!!this.connected,rate:this.state==='on'?this.rate:undefined,
   local:this.slots.has('local'),remote:this.slots.has('remote'),preferLocalRtx:!!this.localRtx?.pending(),
   calibrating:!!this.calibrating,hdrProfile:this.state==='on'?this.hdrProfile:undefined};
 }
 async resume(available){
  // The background shortcut runs at sign-in. Duplicate launches, a manual
  // End and a failed or declined start must never produce a prompt loop.
  if(this.state!=='off'||!this.signIn?.pending())return;
  try{
   this.signIn.set(false);
   if(!await available())throw Error('Finish playback in MPC-BE first.');
   await this.enable(true);
  }catch(error){
   if(this.state==='off')this.error='Could not resume Dual TV. '+error.message;
   throw error;
  }
 }
 async enable(atSignIn=false){
  if(this.state!=='off')throw Error('Dual TV is already active or changing modes.');
  this.state='starting';this.error='';
  try{
   if(await this.running())throw Error('Close MPC-BE before starting Dual TV.');
   const key=this.key=randomUUID();
   this.send=this.host(m=>{if(this.key===key)this.receive(m);},()=>{
    if(this.key!==key)return;
    if(this.state!=='stopping'&&!this.error)this.error='The Dual TV helper exited unexpectedly. Check Sunshine before reconnecting.';
    this.key=null;this.send=null;this.state='off';this.connected=false;
    this.resetCalibration();
    for(const room of [...this.slots.keys()])this.release(room);
   });
   this.send({action:'start',key,atSignIn});
  }catch(error){this.state='off';this.error=error.message;throw error;}
 }
 disable(){
  if(this.state!=='on')throw Error('Wait for Dual TV to finish starting.');
  if(this.slots.size||this.connected)throw Error('Close both movies and disconnect Moonlight before ending Dual TV.');
  this.signIn?.set(false);
  this.state='stopping';this.send(null);
 }
 resetCalibration(){
  this.calibrating=false;
  this.calibrationTicket=null;
  this.calibrationRequest?.finish('Dual TV closed or disconnected during the change.');
 }
 setCalibration(calibrating){
  if(this.state!=='on')throw Error('Start Dual TV before HDR calibration.');
  if(this.calibrationRequest)throw Error('Wait for the Moonlight display to finish switching.');
  if(calibrating&&this.slots.has('remote'))throw Error('Close the Moonlight video before calibration.');
  const ticket=this.calibrationTicket=randomUUID();
  // Confirm the window has actually switched before updating the checkbox.
  return new Promise((resolve,reject)=>{
   const finish=error=>{
    clearTimeout(timeout);
    this.calibrationRequest=null;
    if(error)reject(Error(error));else resolve();
   };
   const timeout=setTimeout(()=>finish('Moonlight did not confirm the change. Check Dual TV status.'),8000);
   this.calibrationRequest={finish};
   try{this.send({action:'calibration',calibrating,ticket});}catch(error){finish(error.message);}
  });
 }
 room(launcher,key){
  if(this.state!=='on')throw Error('Dual TV is unavailable. Open Settings on the connected LG.');
  if(launcher==='moonlight'){
   if(!this.connected||key!==this.key)throw Error('Reconnect to Lunaflix in Moonlight.');
   if(this.calibrating||this.calibrationRequest)throw Error('Finish HDR calibration on the connected LG first.');
   return 'remote';
  }
  if(key!=null||launcher==='tv')throw Error('Open Lunaflix from Start on the connected LG or reconnect in Moonlight.');
  return 'local';
 }
 uses(profileId,id){
  return [...this.slots.values()].some(s=>s.profile.id===profileId&&(!id||s.item.id===id));
 }
 play(profile,item,{launcher,roomKey,fromStart,tvText}){
  const room=this.room(launcher,roomKey);
  if(this.slots.has(room))throw Error('Close this TV’s movie before starting another.');
  if(this.uses(profile.id,item.id))throw Error('Choose another profile to keep separate positions for the same video.');
  const {player,appearance,ffmpeg}=this.settings();
  const overlay=overlayArguments({title:playbackTitle(item),appearance,tvText});
  const ticket=randomUUID();
  const start=fromStart===true?0:this.profiles.startTime(profile,item.id,this.cache());
  const slot={ticket,item,profile};
  this.slots.set(room,slot);
  return new Promise((resolve,reject)=>{
   Object.assign(slot,{resolve,reject});
   const timeout=setTimeout(()=>{
    if(this.slots.get(room)!==slot||slot.started)return;
    try{this.send({action:'stop',room,ticket});}catch{}
    this.release(room,'This TV’s player did not start.');
   },30000);
   slot.timeout=timeout;
   const launch=preferLocalRtx=>{
    // A slow probe can outlive its slot or the entire Dual TV session.
    if(this.slots.get(room)!==slot||this.state!=='on')return;
    try{this.send({action:'play',room,ticket,path:item.path,player,ffmpeg,...overlay,episode:item.kind==='series',
     tracks:playbackTracks(this.profiles,profile,item),fade:profile.experience?.dim!==false,start:Math.floor(start),preferLocalRtx});}
    catch(error){this.release(room,error.message);}
   };
   if(room==='local'&&this.localRtx?.pending())needsLocalRtx(this.probe,item.path).then(launch);
   else launch(false);
  });
 }
 release(room,error){
  const slot=this.slots.get(room);if(!slot)return;
  clearTimeout(slot.timeout);this.slots.delete(room);
  if(!slot.started)slot.reject(Error(error||'The player closed before the video started.'));
  else this.notify(room,slot.profile.id,error,slot.item.id);
 }
 receive(m){
  if(m.event==='ready'&&this.state==='starting'){
   this.rate=m.rate;this.hdrProfile=m.hdrProfile;this.state='on';
   try{this.signIn?.set(true);}catch{this.error='Dual TV is on, but Windows could not save the sign-in preference.';}
   return;
  }
  if(m.event==='hdr'&&this.state==='on'){this.hdrProfile=m.hdrProfile;return;}
  if(m.event==='calibration'&&this.state==='on'){
   // A late reply after a timeout is still useful unless a disconnect or
   // another request has superseded it.
   if(!m.ticket||m.ticket!==this.calibrationTicket)return;
   this.calibrationTicket=null;
   this.calibrating=m.calibrating===true;
   this.calibrationRequest?.finish(m.error);
   return;
  }
  if(m.event==='shutdown'){this.state='stopping';this.resetCalibration();return;}
  if(m.event==='connection'){this.connected=m.connected===true;if(!this.connected)this.resetCalibration();return;}
  if(m.event==='failed'){
   if(this.state==='on')try{this.signIn?.set(false);}catch{}
   this.error=m.error;this.state='stopping';this.resetCalibration();return;
  }
  const s=this.slots.get(m.room);
  if(!s||s.ticket!==m.ticket)return;
  if(m.event==='error'){this.release(m.room,m.error);return;}
  if(!['progress','closed'].includes(m.event))return;
  const stopped=m.event==='closed';
  if(Number.isFinite(m.position)&&Number.isFinite(m.duration)&&m.duration>0&&m.position>=0){
   const duration=Math.ceil(m.duration);
   this.profiles.recordBrowserPlayback(s.profile,s.item,Math.min(duration,Math.floor(m.position)),duration,
    stopped&&m.ended===true,stopped,s.ticket);
   if(!s.started){
    clearTimeout(s.timeout);s.started=true;
    s.resolve({ok:true,playerWindow:{dual:true},playbackRank:s.profile.positions[s.item.id].rank});
   }
  }
  if(stopped)this.release(m.room);
 }
}
