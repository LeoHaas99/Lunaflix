import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pairSubtitle,subtitleName,subtitleNamesForVideo} from '../app/public/subtitles.js';
import {planImport} from '../app/import-jobs.mjs';

test('numbered English subtitles for one episode get distinct approved destinations',()=>{
 const sourceId='Snowpiercer.S03E10.1080p.mp4',name='(2020) Snowpiercer S03E10.mp4';
 const tracks=['2_English.srt','3_English.srt'].map(original=>{
  const pair=pairSubtitle(original,['Snowpiercer.S03E09.1080p.mp4',sourceId],'Subs/Snowpiercer.S03E10.1080p/'+original);
  assert.equal(pair.index,1);
  return {original,suffix:pair.suffix};
 });
 const names=subtitleNamesForVideo(name,tracks);
 assert.deepEqual(names,['(2020) Snowpiercer S03E10.English.srt','(2020) Snowpiercer S03E10.English.2.srt']);
 const files=[{sourceId,name},...tracks.map(({original},i)=>({sourceId:original,name:names[i],videoSourceId:sourceId}))];
 const entries=new Map(files.map(f=>[f.sourceId,{path:path.resolve('downloads',f.sourceId),duplicates:[]}]));
 const plan=planImport({kind:'series',folder:'Snowpiercer/Season 03',files},path.resolve('hdd'),{entries,completed:new Map()},[]);
 assert.deepEqual(plan.slice(1).map(f=>path.basename(f.target)),names);
});

test('numbering respects explicit variants, case and subtitle formats',()=>{
 const tracks=['.en','.EN','.en.2','.en','',''].map((suffix,i)=>({suffix,original:i===3?'a.ass':'a.SRT'}));
 assert.deepEqual(subtitleNamesForVideo('Film.mkv',tracks),['Film.en.srt','Film.EN.3.srt','Film.en.2.srt','Film.en.ass','Film.srt','Film.2.srt']);
});
import {destination,receive} from '../app/importer.mjs';
test('pairs movie languages, episode variants and leaves ambiguous matches for review',()=>{
 assert.deepEqual(pairSubtitle('Arrival.2016.en.forced.srt',['Arrival.2016.mkv']),{index:0,suffix:'.en.forced'});
 assert.deepEqual(pairSubtitle('Other.Release.S02E03.de.srt',['Show.S02E02.mkv','Show.S02E03.mkv']),{index:1,suffix:'.de'});
 assert.deepEqual(pairSubtitle('Show.S02E03.de.srt',['Show - S02.E02 - Home.mkv','Show - S02.E03 - Away.mkv']),{index:1,suffix:'.de'});
 assert.equal(pairSubtitle('Show.S02.E04.srt',['Show.S02E03.mkv']).index,-1);
 assert.equal(pairSubtitle('Other.S02E03.srt',['A.S02E03.mkv','B.S02E03.mkv']).index,-1);
 assert.equal(pairSubtitle('Show.S02E04.srt',['Show.S02E03.mkv']).index,-1);
 assert.equal(pairSubtitle('1492.srt',['(1979) Alien.mkv','(1992) 1492 Conquest of Paradise.mkv']).index,1);
 assert.equal(subtitleName('(2016) Arrival.mkv','.en.forced','old.SRT'),'(2016) Arrival.en.forced.srt');
 assert.deepEqual(pairSubtitle('Festival.2005.Directors.Cut.1080p.BluRay.x264.AC3.English.srt',['(1991) Harbor.mkv','(2005) Festival DC.mkv']),{index:1,suffix:'.English'});
 assert.deepEqual(pairSubtitle('English.srt',['(1991) Harbor.mkv','(2005) Festival DC.mkv'],'Subtitles/Festival.2005/English.srt'),{index:1,suffix:'.English'});
});
test('copies paired subtitles unchanged, refuses mismatches, missing videos and overwrites',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-subs-'));
 try{
  const video='(2008) Show S02E03.mkv',folder='Show/Season 02';
  await assert.rejects(destination(root,'series',folder,'(2008) Show S02E03.en.srt',video));
  const media=await destination(root,'series',folder,video);await receive(Readable.from(['video']),media,5);
  const target=await destination(root,'series',folder,'(2008) Show S02E03.en.srt',video);
  const content=Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nGrüße!\n');
  await receive(Readable.from([content]),target,content.length);
  assert.deepEqual(await fs.readFile(target),content);
  await assert.rejects(receive(Readable.from([content]),target,content.length),/already exists/);
  await assert.rejects(destination(root,'series',folder,'(2008) Wrong.en.srt',video),/must match/);
  await assert.rejects(destination(root,'series',folder,'(2008) Show.en.srt','../video.mkv'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
