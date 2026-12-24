import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {guess,suggest,destination,receive,component} from '../app/importer.mjs';
import {parseFile} from '../app/library.mjs';

test('a matched import repairs block capitals even when TMDB and the download agree',async()=>{
 const title='THE STRANGE MIS-ADVENTURES OF JANE DOE';
 const film={id:42,title,original_title:title,release_date:'2026-01-01'};
 const art={status:()=>({configured:true}),api:async()=>({results:[film]})};
 const name=title.replaceAll(' ','.')+'.2026.2160p.mkv';
 const result=await suggest(name,'movie',art,async()=>[{name:'Director'}]);
 assert.equal(result.title,'The Strange Mis-Adventures of Jane Doe');
 assert.equal(result.name,'(2026) The Strange Mis-Adventures of Jane Doe.mkv');
 assert.equal(result.tmdbId,42);
 assert.equal(result.directors.length,1);
 for(const fallback of [
  {status:()=>({configured:false})},
  {...art,api:async()=>({results:[]})},
  {...art,api:async()=>({results:[film,{...film,id:43}]})},
  {...art,api:async()=>{throw Error('Offline');}}
 ])assert.equal((await suggest(name,'movie',fallback)).name,'(2026) '+title+'.mkv');
});

test('matched titles preserve TMDB styling, Windows-safe filenames and episode details',async()=>{
 const lookup=result=>({status:()=>({configured:true}),api:async()=>({results:[result]})});
 const movie=await suggest('SPIDER.MAN.NO.WAY.HOME.2021.mkv','movie',
  lookup({title:'Spider-Man: No Way Home',release_date:'2021-12-17'}));
 assert.equal(movie.name,'(2021) Spider-Man No Way Home.mkv');
 const show=await suggest('THE.LAST.OF.US.S02E03.My.Episode.1080p.mkv','series',
  lookup({name:'THE LAST OF US',first_air_date:'2023-01-15'}));
 assert.equal(show.name,'(2023) The Last of Us S02E03 - My Episode.mkv');
});

test('suggestions preserve movie titles, years, and episode numbers',async()=>{
 assert.equal(guess('Arrival.2016.1080p.BluRay.mkv','movie').title,'Arrival');
 assert.equal(guess('(1968) 2001 A Space Odyssey.mkv','movie').title,'2001 A Space Odyssey');
 const art={status:()=>({configured:true}),api:async()=>({results:[{name:'Breaking Bad',first_air_date:'2008-01-20'}]})};
 const result=await suggest('Breaking.Bad.S02E03.1080p.mkv','series',art);
 assert.equal(result.name,'(2008) Breaking Bad S02E03.mkv');
 const parsed=parseFile(path.resolve('library/Breaking Bad',result.name),path.resolve('library'),'series',3);
 assert.equal(parsed.title,'Breaking Bad');assert.equal(parsed.season,2);assert.equal(parsed.episode,3);
});
test('imports block traversal, reserved filenames and series root',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'reelroom-import-'));
 try{for(const bad of ['../bad','CON','a:stream','trailing.','/absolute'])assert.throws(()=>component(bad));
 await assert.rejects(destination(root,'series','','(2008) Show.mkv'));
 await assert.rejects(destination(root,'movie','../outside','(2016) Arrival.mkv'));
 await assert.rejects(destination(root,'movie','','Arrival.mkv'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('copy preserves source bytes, refuses overwrite and cleans incomplete transfers',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'reelroom-import-'));
 try{
 const file=await destination(root,'movie','Unsorted','(2016) Arrival.mkv');
 await receive(Readable.from([Buffer.from('movie')]),file,5);
 assert.equal(await fs.readFile(file,'utf8'),'movie');
 await assert.rejects(receive(Readable.from([Buffer.from('other')]),file,5),/already exists/);
 assert.equal(await fs.readFile(file,'utf8'),'movie');
 await assert.rejects(receive(Readable.from([Buffer.from('bad')]),file+'2.mkv',7),/incomplete/);
 assert.deepEqual(await fs.readdir(path.dirname(file)),['(2016) Arrival.mkv']);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('series imports preserve episode titles while stripping release information',async()=>{
 const art={status:()=>({configured:false})};
 const result=await suggest('Its.Always.Sunny.in.Philadelphia.S03E01.The.Gang.Finds.A.Dumpster.Baby.480p.WEB-DL.AAC2.0.H.264.mkv','series',art);
 assert.equal(result.episodeTitle,'The Gang Finds A Dumpster Baby');
 assert.equal(result.name,'Its Always Sunny in Philadelphia S03E01 - The Gang Finds A Dumpster Baby.mkv');
 const parsed=parseFile(path.resolve('library/Always Sunny',result.name),path.resolve('library'),'series',3);
 assert.equal(parsed.episodeTitle,'The Gang Finds A Dumpster Baby');
 assert.equal(guess('Show.2x03.Episode.Title.1080p.mkv','series').episodeTitle,'Episode Title');
 assert.equal(guess('Show.S03E01.1080p.WEB-DL.mkv','series').episodeTitle,'');
 const matched=await suggest('Show.S03E01.Original.Episode.Title.720p.mkv','series',{status:()=>({configured:true}),api:async()=>({results:[{name:'Show',first_air_date:'2005-01-01'}]})});
 assert.equal(matched.name,'(2005) Show S03E01 - Original Episode Title.mkv');
});
