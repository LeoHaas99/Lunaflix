import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {languageCode,savedTrack} from './public/audio.js';
import {playbackColors} from './public/theme.js';
const helper=fileURLToPath(new URL('./Show-Player.ps1',import.meta.url));
// Pair each outgoing player with its own window, viewer and TV room.
// Release automatically if the originating page was closed.
export function episodeHandoffs(){
 const pending=new Map();
 return {
  wait(key,profile,room,ms=2500){
   return new Promise(resolve=>{
    pending.get(key)?.finish();
    const finish=()=>{clearTimeout(timer);if(pending.get(key)?.finish===finish)pending.delete(key);resolve();};
    const timer=setTimeout(finish,ms);
    pending.set(key,{profile,room,finish,timer});
   });
  },
  release(key,profile,room,response){
   const request=pending.get(key);
   if(!request||request.profile!==profile||request.room!==room)return false;
   if(response&&!response.destroyed){
    // A direct advance owns the cover through the entire launch, including
    // history settlement, a slow drive, or a failed player start.
    clearTimeout(request.timer);
    pending.delete(key);
    response.once('close',request.finish);
   }else request.finish();
   return true;
  }
 };
}
// The hidden receiver can outlive the PowerShell launcher. Bind a single
// duplex pipe to this viewer and file. Never accept a path or a target ID from the player.
export function playbackTracks(profiles,viewer,item,playbackRank){
 const original=languageCode(item.originalLanguage)||'und';
 if(!item.groupId||process.platform!=='win32')return original;
 const state=viewer.states[item.groupId];
 function preference(kind){
  const value=state?.[kind+'Language'];
  if(kind==='subtitle'&&value==='off')return 'off';
  const language=languageCode(value)||'und',track=savedTrack(viewer.states,item,kind);
  return track?language+'.'+track.number+'.'+track.count:language;
 }
 const channel=randomBytes(16).toString('hex');
 const listener=createServer(socket=>{
  clearTimeout(timeout);
  listener.close();
  socket.on('error',()=>socket.destroy());
  let buffer='',target=null,advanced=false;
  if(item.markers)void item.markers(item,plan=>{
   if(socket.destroyed)return;
   target=plan.next;
   socket.write([...(plan.intro||[0,0]),plan.credit||0,Number(!!plan.safe),target?.season||0,target?.episode||0,Number(viewer.experience?.autoplay===true)].join('|')+'\n');
  }).catch(()=>{});
  socket.setEncoding('utf8');
  socket.on('data',chunk=>{
   const parts=(buffer+chunk).split('\n');
   buffer=parts.pop();
   if(buffer.length>64)return socket.destroy();
   for(const line of parts){
    if(/^(tick|ended):\d{1,7}:\d{1,7}$/.test(line)){
     const [,position,total]=line.split(':').map(Number);
     if(position>total||!total)continue;
     try{
      if(item.kind==='movie'&&playbackRank!==undefined){
       profiles.nativeProgress(viewer,item,playbackRank,position,total,line.startsWith('ended:'));
      }else if(line.startsWith('tick:'))item.sample?.(position,total);
     }catch{/* Keep transport controls available if saving fails. */}
     continue;
    }
    const next=/^(next|covered):(now|manual|[1-9]|1[0-5])$/.exec(line);
    if(next){
     if(!advanced){
      advanced=true;
      const covered=next[1]==='covered',mode=next[2],episode=target;
      const delay=mode==='now'?0:mode==='manual'||!viewer.experience?.autoplay?null:Number(mode);
      Promise.resolve().then(()=>episode&&item.advance?.(episode,delay,covered)).catch(()=>{}).finally(()=>{
       if(covered&&socket.writable)socket.write('release\n');
      });
     }
     continue;
    }
    const match=/^(audio|subtitle):([a-z]{2,3})(?:\.([1-9]\d{0,3})\.([1-9]\d{0,3}))?$/.exec(line);
    if(!match)return socket.destroy();
    const choice=match[3]?{number:Number(match[3]),count:Number(match[4])}:undefined;
    try{profiles.setTrackLanguage(viewer,item,match[1],match[2],choice);}catch{socket.destroy();return;}
   }
  });
 });
 // An unavailable helper must never block playback or leave a listener behind.
 const timeout=setTimeout(()=>listener.close(),30000).unref();
 listener.on('error',()=>clearTimeout(timeout));
 listener.listen('\\\\.\\pipe\\Lunaflix.Tracks.'+channel).unref();
 return [original,preference('audio'),preference('subtitle'),channel].join('-');
}
export function playbackTitle(item) {
 const title=item.title||path.win32.parse(item.path).name;
 if(item.kind!=='series')return title;
 const episode=item.episode==null?'':`S${String(item.season??0).padStart(2,'0')} E${String(item.episode).padStart(2,'0')}`;
 return [title,episode,item.episodeTitle].filter(Boolean).join('  ·  ');
}
export function overlayArguments({title,appearance,tvText}){
 const {bg,panel,accent}=playbackColors(appearance);
 const size=['large','extra'].includes(tvText)?tvText:'desktop';
 return {label:Buffer.from(title.slice(0,512)).toString('base64'),
  style:[bg.slice(1),panel.slice(1),accent.slice(1),size].join('-')};
}
export function playerCommand(player,media,fullscreen,startSeconds=null,launcher=null,overlay=null,tracks=null,fade=false) {
 const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Player',player,'-Media',media];
 if(['desktop','tv'].includes(launcher))args.push('-OriginRole',launcher);
 if(tracks)args.push('-Tracks',tracks);
 if(fullscreen)args.push('-Fullscreen');
 if(fade)args.push('-Fade');
 if(Number.isFinite(startSeconds)&&startSeconds>=0)args.push('-StartMilliseconds',String(Math.round(startSeconds*1000)));
 // Keep punctuation and Unicode literal across both Windows command lines.
 if(overlay){
  const {label,style}=overlayArguments(overlay);
  args.push('-OverlayTitle',label,'-OverlayStyle',style);
 }
 return {exe:path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),args};
}
export async function launchPlayer(...args) {
 const command=playerCommand(...args);
 return new Promise((resolve,reject)=>{
  const helper=spawn(command.exe,command.args,{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',error='';
  helper.stdout.on('data',chunk=>output+=chunk);helper.stderr.on('data',chunk=>error+=chunk);
  helper.once('error',reject);
  helper.once('close',code=>{
   if(code!==0) return reject(Error(error.trim()||'Could not display MPC-BE.'));
   try {const result=JSON.parse(output.trim());if(!result.visible)throw Error('Player window not visible');resolve(result);}catch(e){reject(e);}
  });
 });
}
