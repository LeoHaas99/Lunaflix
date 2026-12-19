import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {playbackTitle,playerCommand} from '../app/player.mjs';

test('overlay titles preserve punctuation across the PowerShell boundary',()=>{
 const item={kind:'series',title:'Été & Winter',season:3,episode:11,episodeTitle:'"Encore" | Part 2'};
 const title=playbackTitle(item);
 assert.equal(title,'Été & Winter  ·  S03 E11  ·  "Encore" | Part 2');
 assert.equal(playbackTitle({title:'Arrival',kind:'movie'}),'Arrival');
 const {args}=playerCommand('mpc-be64.exe','episode.mkv',true,0,'tv',title);
 const encoded=args[args.indexOf('-OverlayTitle')+1];
 assert.match(encoded,/^[A-Za-z0-9+/]+={0,2}$/);
 assert.equal(Buffer.from(encoded,'base64').toString(),title);
 assert.equal(args[args.indexOf('-StartMilliseconds')+1],'0');
 assert.equal(args[args.indexOf('-OriginRole')+1],'tv');
 assert.ok(!playerCommand('mpc-be64.exe','movie.mkv',true).args.includes('-OverlayTitle'));
});

test('Windows player builds and lays out playback notifications without opening MPC-BE',{skip:process.platform!=='win32'},t=>{
 const base=fileURLToPath(new URL('..',import.meta.url));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lunaflix-player-'));
 const exe=path.join(temp,'PlayerChecks.exe');
 t.after(()=>{fs.rmSync(exe,{force:true});fs.rmdirSync(temp);});
 const framework=['Framework64','Framework'].map(dir=>path.join(process.env.WINDIR,'Microsoft.NET',dir,'v4.0.30319'))
  .find(dir=>fs.existsSync(path.join(dir,'csc.exe')));
 const refs=['WindowsBase','PresentationCore','PresentationFramework'].map(name=>'/r:'+path.join(framework,'WPF',name+'.dll'));
 const options={cwd:base,windowsHide:true,timeout:20000};
 execFileSync(path.join(framework,'csc.exe'),['/nologo','/codepage:65001','/main:PlayerChecks','/out:'+exe,
  '/r:System.Xaml.dll',...refs,'/resource:native\\Player.xaml,Player.xaml','native\\Player.cs','native\\MpcSession.cs',
  'native\\PlayerView.cs','tests\\PlayerChecks.cs'],options);
 execFileSync(exe,[],options);
});
