import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Downloads,verifiedTransfer,duplicateCandidates} from '../app/downloads.mjs';
import {guess} from '../app/importer.mjs';
import {parseFile} from '../app/library.mjs';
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
