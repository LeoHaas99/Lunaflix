import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pairSubtitle,subtitleName} from '../app/public/subtitles.js';
import {destination,receive} from '../app/importer.mjs';
test('pairs movie languages, episode variants and leaves ambiguous matches for review',()=>{
 assert.deepEqual(pairSubtitle('Arrival.2016.en.forced.srt',['Arrival.2016.mkv']),{index:0,suffix:'.en.forced'});
 assert.deepEqual(pairSubtitle('Other.Release.S02E03.de.srt',['Show.S02E02.mkv','Show.S02E03.mkv']),{index:1,suffix:'.de'});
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
