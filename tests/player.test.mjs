import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {playbackTitle,playerCommand} from '../app/player.mjs';
import {playbackColors,presets} from '../app/public/theme.js';

test('overlay titles preserve punctuation across the PowerShell boundary',()=>{
 const item={kind:'series',title:'Été & Winter',season:3,episode:11,episodeTitle:'"Encore" | Part 2'};
 const title=playbackTitle(item);
 assert.equal(title,'Été & Winter  ·  S03 E11  ·  "Encore" | Part 2');
 assert.equal(playbackTitle({title:'Arrival',kind:'movie'}),'Arrival');
 const {args}=playerCommand('mpc-be64.exe','episode.mkv',true,0,'tv',{title,appearance:presets.abyss,tvText:'extra'});
 assert.equal(args[args.indexOf('-OverlayStyle')+1],'03060c-080f1c-7fa5d8-extra');
 const encoded=args[args.indexOf('-OverlayTitle')+1];
 assert.match(encoded,/^[A-Za-z0-9+/]+={0,2}$/);
 assert.equal(Buffer.from(encoded,'base64').toString(),title);
 assert.equal(args[args.indexOf('-StartMilliseconds')+1],'0');
 assert.equal(args[args.indexOf('-OriginRole')+1],'tv');
 assert.ok(!playerCommand('mpc-be64.exe','movie.mkv',true).args.some(a=>a.startsWith('-Overlay')));
});

test('only movies launched from the TV can request the LG refresh, independent of overlay and text size',()=>{
 for(const launcher of ['tv','desktop',null]){
  for(const kind of ['movie','series',undefined]){
   for(const overlay of [null,{title:'Film',tvText:'extra'}]){
    const {args}=playerCommand('mpc-be64.exe','file.mkv',true,15,launcher,overlay,kind);
    assert.equal(args.includes('-Movie'),launcher==='tv'&&kind==='movie');
    assert.equal(args.includes('-OverlayTitle'),!!overlay);
   }
  }
 }
});

test('LG streaming belongs to the launching window and is cleared when reused',{skip:process.platform!=='win32'},()=>{
 const script=String.raw`
  $ErrorActionPreference='Stop'
  . .\app\App-Window.ps1
  Add-Type -AssemblyName System.Windows.Forms
  $form=New-Object System.Windows.Forms.Form
  try {
   $window=$form.Handle
   foreach($client in 'LG','Living room webOS TV'){
    [ReelroomAppWindow]::MarkLgStream($window,'tv','Lunaflix TV',$client)
    if(![ReelroomAppWindow]::IsLgStream($window)){throw 'LG stream not marked'}
    [ReelroomAppWindow]::MarkLgStream($window,'tv','Lunaflix TV','Laptop')
    if([ReelroomAppWindow]::IsLgStream($window)){throw 'Stale LG marker'}
   }
   [ReelroomAppWindow]::MarkLgStream($window,'desktop','Lunaflix','LG')
   if([ReelroomAppWindow]::IsLgStream($window)){throw 'Desktop marked'}
   [ReelroomAppWindow]::MarkLgStream($window,'tv',$null,$null)
   if([ReelroomAppWindow]::IsLgStream($window)){throw 'Local TV marked'}
  }finally{$form.Dispose()}
 `;
 execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],
  {cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,timeout:15000});
});

test('video controls retain theme tints with dark surfaces and readable accents',()=>{
 const channels=hex=>hex.slice(1).match(/../g).map(c=>parseInt(c,16));
 const custom={bg:'#ffffff',panel:'#ffff00',accent:'#000000'};
 for(const theme of [...Object.values(presets),custom]){
  const {bg,panel,accent}=playbackColors(theme);
  assert.ok(Math.max(...channels(bg))<=32);
  assert.ok(Math.max(...channels(panel))<=56);
  const [r,g,b]=channels(accent).map(c=>c<=10?c/3294.6:((c/255+.055)/1.055)**2.4);
  assert.ok(r*.2126+g*.7152+b*.0722>=.36,theme.name);
 }
 assert.equal(playbackColors(presets.forest).accent,presets.forest.accent);
 const [red,,blue]=channels(playbackColors(presets.paper).accent);
 assert.ok(red>blue,'Paper retains a warm accent');
 assert.deepEqual(playbackColors({bg:'invalid'}),playbackColors(presets.forest));
 const {args}=playerCommand('mpc-be64.exe','movie.mkv',true,0,null,{title:'Film',appearance:custom,tvText:'invalid'});
 assert.match(args.at(-1),/^[a-f0-9]{6}-[a-f0-9]{6}-[a-f0-9]{6}-desktop$/);
});

test('Windows player builds and lays out playback notifications without opening MPC-BE',{skip:process.platform!=='win32'},t=>{
 const base=fileURLToPath(new URL('..',import.meta.url));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lunaflix-player-'));
 const exe=path.join(temp,'PlayerChecks.exe');
 const clip=path.join(temp,'Preview & seeking – 01.mkv');
 t.after(()=>{fs.rmSync(exe,{force:true});fs.rmSync(clip,{force:true});fs.rmdirSync(temp);});
 const framework=['Framework64','Framework'].map(dir=>path.join(process.env.WINDIR,'Microsoft.NET',dir,'v4.0.30319'))
  .find(dir=>fs.existsSync(path.join(dir,'csc.exe')));
 const refs=['WindowsBase','PresentationCore','PresentationFramework'].map(name=>'/r:'+path.join(framework,'WPF',name+'.dll'));
 const options={cwd:base,windowsHide:true,timeout:20000};
 execFileSync(path.join(framework,'csc.exe'),['/nologo','/codepage:65001','/main:PlayerChecks','/out:'+exe,
  '/r:System.Xaml.dll',...refs,'/resource:native\\Player.xaml,Player.xaml','native\\Player.cs','native\\MpcSession.cs',
  'native\\PlayerView.cs','native\\PlayerRemote.cs','native\\PlayerMouse.cs','native\\PlayerPreview.cs',
  '/resource:app\\public\\pointers.svg,pointers.svg','native\\PlayerCursor.cs',
  '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','native\\AirRemote.cs','native\\BlackScreen.cs',
  'native\\BlackScreenInput.cs','native\\PlayerBlackScreen.cs','native\\MoonlightRefresh.cs',
  'tests\\PlayerChecks.cs'],options);
 const ffmpeg=process.env.PATH.split(path.delimiter).filter(dir=>path.isAbsolute(dir))
  .map(dir=>path.join(dir,'ffmpeg.exe')).find(file=>fs.existsSync(file));
 const args=[];
 if(ffmpeg){
  execFileSync(ffmpeg,['-nostdin','-loglevel','error',
   ...['red','blue','lime'].flatMap(color=>['-f','lavfi','-i','color='+color+':size=320x180:rate=10:duration=4']),
   '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0','-g','10','-c:v','mpeg4',clip],options);
  args.push(ffmpeg,clip);
 }
 execFileSync(exe,args,options);
});
