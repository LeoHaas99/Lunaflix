import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Downloads,verifiedTransfer,duplicateCandidates} from '../app/downloads.mjs';
import {guess,suggest} from '../app/importer.mjs';
import {numberRange,parseFile} from '../app/library.mjs';
async function fixture(fn){const root=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-downloads-'));try{const downloads=path.join(root,'Downloads'),hdd=path.join(root,'HDD');await fs.mkdir(downloads);await fs.mkdir(hdd);await fn(downloads,hdd);}finally{await fs.rm(root,{recursive:true,force:true});}}
test('verified video and subtitle transfers delete only their emptied ancestor folders',()=>fixture(async(downloads,hdd)=>{
 const pack=path.join(downloads,'Movie'),subs=path.join(pack,'Subs'),unrelated=path.join(downloads,'Unrelated empty');await fs.mkdir(subs,{recursive:true});await fs.mkdir(unrelated);
 const video=path.join(pack,'Movie.mkv'),sub=path.join(subs,'Movie.en.srt');await fs.writeFile(video,'video data');await fs.writeFile(sub,'subtitle');
 await verifiedTransfer(video,path.join(hdd,'Movie.mkv'),downloads);assert.equal(await fs.readFile(path.join(hdd,'Movie.mkv'),'utf8'),'video data');await assert.rejects(fs.stat(video));assert.ok((await fs.stat(pack)).isDirectory());
 await verifiedTransfer(sub,path.join(hdd,'Movie.en.srt'),downloads);await assert.rejects(fs.stat(pack));assert.ok((await fs.stat(unrelated)).isDirectory());assert.ok((await fs.stat(downloads)).isDirectory());
}));
test('conflicts and changed downloads keep originals; replacement verifies and swaps existing video',()=>fixture(async(downloads,hdd)=>{
 const source=path.join(downloads,'new.mkv'),target=path.join(hdd,'Movie.mkv');await fs.writeFile(source,'new video');await fs.writeFile(target,'old video');
 await assert.rejects(verifiedTransfer(source,target,downloads),/already exists/);assert.equal(await fs.readFile(source,'utf8'),'new video');assert.equal(await fs.readFile(target,'utf8'),'old video');
 const snapshot=await fs.stat(source);await fs.writeFile(source,'changed download');await assert.rejects(verifiedTransfer(source,target,downloads,{replace:target,snapshot}),/changed/);assert.equal(await fs.readFile(target,'utf8'),'old video');
 await verifiedTransfer(source,target,downloads,{replace:target});assert.equal(await fs.readFile(target,'utf8'),'changed download');await assert.rejects(fs.stat(source));assert.deepEqual(await fs.readdir(hdd),['Movie.mkv']);
}));
test('scan lists only present files and duplicates distinguish remakes and episodes',()=>fixture(async(downloads,hdd)=>{
 await fs.writeFile(path.join(downloads,'Arrival.2016.1080p.mkv'),'movie');await fs.writeFile(path.join(downloads,'other.txt'),'other');
 const item={id:'arrival',kind:'movie',title:'Arrival',year:2016,path:path.join(hdd,'(2016) Arrival.mkv'),size:99};
 const scan=await new Downloads(downloads).scan([item]);assert.equal(scan.files.length,1);assert.equal(scan.files[0].duplicates[0].id,'arrival');
 assert.equal(duplicateCandidates('Arrival.2020.mkv',[item]).length,0);
 const show={id:'ep',kind:'series',title:'Test Show',season:1,episode:2,path:'ep.mkv'};
 assert.equal(duplicateCandidates('Test.Show.S01E02.mkv',[show]).length,1);assert.equal(duplicateCandidates('Test.Show.S01E03.mkv',[show]).length,0);
 const parsed=parseFile(path.join(hdd,'(2016) Arrival [Version 2].mkv'),hdd,'movie',99);assert.equal(parsed.title,'Arrival');assert.equal(parsed.edition,'[Version 2]');
}));
test('an episode title touching the code still goes to TV review and matches its slot',()=>fixture(async downloads=>{
 const name='Futurama.S01E04Loves.Labours.Lost.in.Space.DVDRip.x264.mkv';
 await fs.writeFile(path.join(downloads,name),'episode');
 const existing={id:'ep',kind:'series',title:'Futurama',season:1,episode:4,path:'ep.mkv'};
 const {files:[file]}=await new Downloads(downloads).scan([existing,{...existing,id:'next',episode:5}]);
 assert.equal(file.kind,'series');
 assert.deepEqual(file.duplicates.map(f=>f.id),['ep']);
 const result=guess(file.name,file.kind);
 assert.equal(result.title,'Futurama');
 assert.equal(result.episode,'S01E04');
 assert.equal(result.episodeTitle,'Loves Labours Lost in Space');
 assert.equal(guess('TitleS01E04Title.mkv','series').episode,'');
 assert.equal(guess('Show.S01E0405Title.mkv','series').episode,'');
}));
test('dotted season and episode numbers produce a clean TV suggestion and match only that episode',()=>fixture(async(downloads,hdd)=>{
 const name='Example Show - S02.E01 - First Light 2160p UHD BDRip DV HDR10 x265.mkv';
 await fs.writeFile(path.join(downloads,name),'episode');
 const existing={id:'first',kind:'series',title:'Example Show',season:2,episode:1,path:'first.mkv'};
 const {files:[file]}=await new Downloads(downloads).scan([existing,{...existing,id:'next',episode:2}]);
 assert.equal(file.kind,'series');
 assert.deepEqual(file.duplicates.map(f=>f.id),['first']);
 const art={status:()=>({configured:false})};
 const result=await suggest(name,file.kind,art);
 assert.equal(result.name,'Example Show S02E01 - First Light.mkv');
 for(const filename of [name,result.name]){
  const item=parseFile(path.join(hdd,'Example Show','Season 02',filename),hdd,'series',7);
  assert.deepEqual([item.title,item.season,item.episode,item.episodeTitle],['Example Show',2,1,'First Light']);
 }
 for(const separator of ['.',' ','_','-']){
  assert.equal(guess('Show.s1'+separator+'e03Title.mkv','series').episode,'S01E03');
 }
 const combined=parseFile(path.join(hdd,'Example Show - S02.E01E02.mkv'),hdd,'series',7);
 numberRange(combined);
 assert.deepEqual([combined.title,combined.episode,combined.episodeEnd],['Example Show',1,2]);
 assert.equal(guess('TitleS02.E01.mkv','series').episode,'');
 assert.equal(guess('Show.S02.E0123.mkv','series').episode,'');
}));
test('scan skips marked qBittorrent media until completion and separates episode filenames',()=>fixture(async downloads=>{
 const names=['Film.2024.mkv','Show_S02E03_Title.mkv','Other.Show.2x04.mkv','TitleS01E02.mkv','Another.mkv.!qB','Another.en.srt.!QB'];
 await Promise.all(names.map(name=>fs.writeFile(path.join(downloads,name),'data')));
 const season=path.join(downloads,'Test Show','Season 02');
 await fs.mkdir(season,{recursive:true});
 await fs.writeFile(path.join(season,'Episode 05 - The Return.mkv'),'data');
 await fs.writeFile(path.join(season,'Bonus Film.2024.mkv'),'data');
 const scanner=new Downloads(downloads);
 const first=await scanner.scan([]);
 assert.deepEqual(first.files.filter(f=>f.kind==='movie').map(f=>f.name).sort(),['Bonus Film.2024.mkv','Film.2024.mkv','TitleS01E02.mkv']);
 assert.deepEqual(first.files.filter(f=>f.kind==='series').map(f=>f.name).sort(),['Episode 05 - The Return.mkv','Other.Show.2x04.mkv','Show_S02E03_Title.mkv']);
 const episode=first.files.find(f=>f.name.startsWith('Episode'));
 assert.deepEqual(guess(episode.name,'series',episode.webkitRelativePath),{title:'Test Show',year:'',extension:'.mkv',episodeTitle:'The Return',episode:'S02E05'});
 assert.deepEqual(first.warnings,['Skipped 2 unfinished qBittorrent media files.']);
 await fs.rename(path.join(downloads,'Another.mkv.!qB'),path.join(downloads,'Another.mkv'));
 const second=await scanner.scan([]);
 assert.ok(second.files.some(f=>f.name==='Another.mkv'&&f.kind==='movie'));
 assert.deepEqual(second.warnings,['Skipped 1 unfinished qBittorrent media file.']);
}));
