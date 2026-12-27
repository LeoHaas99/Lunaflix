import {playbackTitle,playbackTracks} from './player.mjs';

// MPC-BE's history is shared by Windows user. Only a session explicitly opened by
// Lunaflix can attribute a later native resume point to a viewer.
export class ProfilePlayback {
 constructor(profiles,reader,{items,settings,isRunning,launch,onStart=()=>{},onSaved=()=>{}}){
  Object.assign(this,{profiles,reader,items,settings,isRunning,launch,onStart,onSaved});this.queue=Promise.resolve();
 }
 serial(work){const result=this.queue.then(work);this.queue=result.catch(()=>{});return result;}
 async read(){return this.reader.snapshot(this.items(),this.settings());}
 async initialize(){
  if(this.profiles.data.seeded||!this.items().length)return;
  const snapshot=await this.read();
  const legacyPlaying=snapshot.found&&await this.isRunning().catch(()=>false);
  if(this.profiles.seed(snapshot,this.items(),legacyPlaying))this.warmLibrary();
 }
 warmLibrary(){
  if(this.warming)return;
  const ids=new Set(this.profiles.data.people.flatMap(p=>Object.entries(p.positions).filter(([id,v])=>v.position>=120&&!this.reader.cache[id]?.duration).map(([id])=>id)));
  const files=this.items().filter(f=>ids.has(f.id));
  if(files.length)this.warming=(async()=>{for(let i=0;i<files.length;i+=100)await this.reader.warm(files.slice(i,i+100));})().catch(()=>{}).finally(()=>{this.warming=null;});
 }
 ready(){return this.profiles.data.seeded?Promise.resolve():this.serial(()=>this.initialize());}
 async collect(){
  if(!this.profiles.data.sessions.length&&!this.profiles.data.legacyBaseline)return true;
  const raw=await this.read();if(!raw.readable)return false;
  if(this.profiles.data.legacyBaseline){this.profiles.finishLegacy(raw);this.warmLibrary();}
  if(!this.profiles.data.sessions.length)return true;
  const tracked=new Set(this.profiles.data.sessions.map(s=>s.id));
  await this.reader.warm(this.items().filter(f=>tracked.has(f.id)&&raw.positions[f.id]?.position>=120));
  const sessions=this.profiles.data.sessions;
  if(!this.profiles.settle(raw,this.items(),this.reader.cache))return false;
  const saved=sessions.filter(s=>this.profiles.get(s.profileId).positions[s.id]?.rank===s.rank);
  if(saved.length)this.onSaved(saved.map(({id,profileId})=>({id,profileId})));
  return true;
 }
 closed(){return this.serial(async()=>{if((this.profiles.data.sessions.length||this.profiles.data.legacyBaseline)&&!await this.isRunning())await this.collect();});}
 async collectIfIdle(){
  await this.initialize();
  return !await this.isRunning()&&await this.collect();
 }
 start(p,item,{fullscreen=false,fromStart=false,launcher=null,appearance=null,tvText=null}={}){return this.serial(async()=>{
  if(this.settings().dualActive)throw Error('Dual TV is starting. Choose Play again when it is ready.');
  this.profiles.get(p.id); // A queued deletion may have run first.
  await this.initialize();
  const previous=this.profiles.data.sessions;
  if(previous.length){
   if(!await this.isRunning()){
    if(!await this.collect())throw Error('MPC-BE history is busy. Try again in a moment.');
   }else if(previous.some(s=>s.profileId!==p.id)){
    throw Error('Close MPC-BE to finish the other profile’s playback first.');
   }else if(previous.some(s=>s.id===item.id)){
    throw Error('This file is already open in MPC-BE.');
   }
  }
  const raw=await this.read();
  if(!raw.readable)throw Error('MPC-BE history is busy. Try again in a moment.');
  this.profiles.finishLegacy(raw);
  const start=fromStart?0:this.profiles.startTime(p,item.id,this.reader.cache);
  // Remember ownership before the player can write and before a restart can lose it.
  const prior=p.states[item.id]?.lastPlayed,oldPrompts=p.prompts.filter(e=>e.id===item.id),oldSessions=this.profiles.data.sessions.filter(s=>s.id===item.id);
  const playbackRank=this.profiles.started(p,item,start,raw.positions[item.id]);
  try{
   const config=this.settings();
   const overlay=config.playerOverlay===false?null:{title:playbackTitle(item),appearance,tvText};
   const tracks=playbackTracks(this.profiles,p,item,playbackRank);
   const playerWindow=await this.launch(config.player,item.path,fullscreen||config.fullscreen,start,launcher,overlay,tracks,p.experience?.dim!==false);
   this.onStart();return {playerWindow,playbackRank};
  }catch(e){
   // Roll back only this launch. Other viewers may have changed their own state meanwhile.
   if(prior)p.states[item.id].lastPlayed=prior;else delete p.states[item.id].lastPlayed;
   this.profiles.data.sessions=this.profiles.data.sessions.filter(s=>s.id!==item.id).concat(oldSessions);
   p.prompts.push(...oldPrompts.filter(e=>!p.prompts.some(x=>x.key===e.key)));
   this.profiles.save();throw e;
  }
 });}
 reset(p,item){return this.serial(async()=>{
  await this.initialize();
  const sessions=this.profiles.data.sessions;
  if(sessions.length){
   if(!await this.isRunning())await this.collect();
   else if(sessions.some(s=>s.id===item.id&&s.profileId===p.id))throw Error('Close this file in MPC-BE before resetting its position.');
  }
  const id=item.id;
  if(this.profiles.data.owners[id]===p.id){
   const raw=await this.read(),native=raw.positions[id];
   if(!raw.readable)throw Error('MPC-BE history could not be read. Try again in a moment.');
   if(native&&native.position>0&&native.position===p.positions[id]?.position){
    this.reader.value.positions[id]=native;
    await this.reader.reset(item);
   }
  }
  this.profiles.reset(p,id);
 });}
}
