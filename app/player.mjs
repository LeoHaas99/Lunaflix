import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {languageCode} from './public/audio.js';
import {playbackColors} from './public/theme.js';
const helper=fileURLToPath(new URL('./Show-Player.ps1',import.meta.url));
// The hidden receiver can outlive the PowerShell launcher. Bind a single
// duplex pipe to this viewer and file. Never accept a path or a target ID from the player.
export function playbackTracks(profiles,viewer,item){
 const original=languageCode(item.originalLanguage)||'und';
 if(!item.groupId||process.platform!=='win32')return original;
 const state=viewer.states[item.groupId];
 const audio=languageCode(state?.audioLanguage)||'und';
 const subtitle=state?.subtitleLanguage==='off'?'off':languageCode(state?.subtitleLanguage)||'und';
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
   if(buffer.length>64)return socket.destroy(); // "subtitle:off"
   for(const line of parts){
    if(/^tick:\d{1,7}:\d{1,7}$/.test(line)){
     const [,position,total]=line.split(':').map(Number);
     try{if(position<=total&&total>0)item.sample?.(position,total);}catch{/* Keep transport controls available if saving fails. */}
     continue;
    }
    if(/^next:(now|manual|[1-9]|1[0-5])$/.test(line)){
     if(!advanced&&target){
      advanced=true;
      const delay=line==='next:now'?0:line==='next:manual'||!viewer.experience?.autoplay?null:Number(line.slice(5));
      item.advance?.(target,delay).catch(()=>{});
     }
     continue;
    }
    const match=/^(audio|subtitle):([a-z]{2,3})$/.exec(line);
    if(!match)return socket.destroy();
    try{profiles.setTrackLanguage(viewer,item,match[1],match[2]);}catch{socket.destroy();return;}
   }
  });
 });
 // An unavailable helper must never block playback or leave a listener behind.
 const timeout=setTimeout(()=>listener.close(),30000).unref();
 listener.on('error',()=>clearTimeout(timeout));
 listener.listen('\\\\.\\pipe\\Lunaflix.Tracks.'+channel).unref();
 return [original,audio,subtitle,channel].join('-');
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
