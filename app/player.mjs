import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const helper=fileURLToPath(new URL('./Show-Player.ps1',import.meta.url));
export function playerCommand(player,media,fullscreen,startSeconds=null,launcher=null) {
 return {exe:path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Player',player,'-Media',media,...(['desktop','tv'].includes(launcher)?['-OriginRole',launcher]:[]),...(fullscreen?['-Fullscreen']:[]),...(Number.isFinite(startSeconds)&&startSeconds>=0?['-StartMilliseconds',String(Math.round(startSeconds*1000))]:[])]};
}
export async function launchPlayer(player,media,fullscreen,startSeconds=null,launcher=null) {
 const command=playerCommand(player,media,fullscreen,startSeconds,launcher);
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
