import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {playbackColors} from './public/theme.js';
const helper=fileURLToPath(new URL('./Show-Player.ps1',import.meta.url));
export function playbackTitle(item) {
 const title=item.title||path.win32.parse(item.path).name;
 if(item.kind!=='series')return title;
 const episode=item.episode==null?'':`S${String(item.season??0).padStart(2,'0')} E${String(item.episode).padStart(2,'0')}`;
 return [title,episode,item.episodeTitle].filter(Boolean).join('  ·  ');
}
export function playerCommand(player,media,fullscreen,startSeconds=null,launcher=null,overlay=null,kind=null) {
 const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Player',player,'-Media',media];
 if(['desktop','tv'].includes(launcher))args.push('-OriginRole',launcher);
 if(launcher==='tv'&&kind==='movie')args.push('-Movie');
 if(fullscreen)args.push('-Fullscreen');
 if(Number.isFinite(startSeconds)&&startSeconds>=0)args.push('-StartMilliseconds',String(Math.round(startSeconds*1000)));
 // Keep punctuation and Unicode literal across both Windows command lines.
 if(overlay){
  const {title,appearance,tvText}=overlay;
  const {bg,panel,accent}=playbackColors(appearance);
  const size=['large','extra'].includes(tvText)?tvText:'desktop';
  args.push('-OverlayTitle',Buffer.from(title.slice(0,512)).toString('base64'),
            '-OverlayStyle',[bg.slice(1),panel.slice(1),accent.slice(1),size].join('-'));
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
