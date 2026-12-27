import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {languageCode} from './public/audio.js';
import {playbackColors} from './public/theme.js';
const helper=fileURLToPath(new URL('./Show-Player.ps1',import.meta.url));
// The hidden receiver can outlive the PowerShell launcher. Bind a single
// local pipe to this viewer and show. Only a language travels back.
export function playbackAudio(profiles,viewer,item){
 const original=languageCode(item.originalLanguage)||'und';
 if(item.kind!=='series'||!item.groupId||process.platform!=='win32')return original;
 const preferred=languageCode(viewer.states[item.groupId]?.audioLanguage)||'und';
 const channel=randomBytes(16).toString('hex');
 const listener=createServer(socket=>{
  clearTimeout(timeout);
  listener.close();
  socket.on('error',()=>socket.destroy());
  let buffer='';
  socket.setEncoding('utf8');
  socket.on('data',chunk=>{
   const parts=(buffer+chunk).split('\n');
   buffer=parts.pop();
   if(buffer.length>3)return socket.destroy();
   for(const code of parts){
    if(!/^[a-z]{2,3}$/.test(code))return socket.destroy();
    try{profiles.setAudioLanguage(viewer,item,code);}catch{socket.destroy();return;}
   }
  });
 });
 // An unavailable helper must never block playback or leave a listener behind.
 const timeout=setTimeout(()=>listener.close(),30000).unref();
 listener.on('error',()=>clearTimeout(timeout));
 listener.listen('\\\\.\\pipe\\Lunaflix.Audio.'+channel).unref();
 return [original,preferred,channel].join('-');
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
export function playerCommand(player,media,fullscreen,startSeconds=null,launcher=null,overlay=null,audio=null) {
 const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Player',player,'-Media',media];
 if(['desktop','tv'].includes(launcher))args.push('-OriginRole',launcher);
 if(audio)args.push('-Audio',audio);
 if(fullscreen)args.push('-Fullscreen');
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
