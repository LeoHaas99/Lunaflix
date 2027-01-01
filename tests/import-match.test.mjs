import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Artwork} from '../app/tmdb.mjs';
import {DirectorReview} from '../app/director-review.mjs';
import {suggest,suggestMovieMatch} from '../app/importer.mjs';
import {planImport,copyImportFile} from '../app/import-jobs.mjs';
import {scanRoot} from '../app/library.mjs';
import {filmFolderChoices,importNames} from '../app/public/film-destination.js';

test('an unsorted import uses a manual movie match for the folder, subtitles, credits and later scans',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'lunaflix-match-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const root=path.join(dir,'Movies'),downloads=path.join(dir,'Downloads');
 await fs.mkdir(path.join(root,'Ana Lopez'),{recursive:true});await fs.mkdir(downloads);
 const entries=new Map();
 for(const name of ['Unclear.mkv','Unclear.en.srt','Other.mkv']){
  const file=path.join(downloads,name);await fs.writeFile(file,'fixture '+name);
  entries.set(name,{path:file,root:downloads,st:await fs.stat(file)});
 }
 const store={tmdbCredential:'fixture'},get=(key,d)=>store[key]??d,put=(key,v)=>store[key]=structuredClone(v);
 let items=[];
 const art=new Artwork(dir,get,put,()=>items);
 const review=new DirectorReview(get,put,art),read=async id=>(await review.creditOptions(id)).directors;
 const film={id:42,title:'After: Dark',release_date:'1999-06-01',original_language:'en'};
 const remake={...film,id:43,release_date:'2024-01-01'};
 art.api=async(route,params)=>{
  if(route==='search/movie')return {results:params.query==='Unclear'?[]:[film,remake]};
  if(route==='movie/42')return film;
  if(route==='movie/43')return remake;
  if(route==='movie/42/credits')return {crew:[{id:7,name:'Ben Ray',job:'Director'},{id:8,name:'Ana López',job:'Director'}]};
  if(route==='movie/43/credits')return {crew:[]};
  throw Error('Unexpected route '+route);
 };
 const source=entries.get('Unclear.mkv');
 assert.deepEqual((await suggest('Unclear.mkv','movie',art,read)).directors,[]);
 assert.deepEqual((await art.searchTitles('movie','After Dark')).map(r=>r.year),['1999','2024']);
 assert.equal((await art.searchTitles('movie','https://www.themoviedb.org/movie/42-after-dark'))[0].id,42);
 await assert.rejects(art.searchTitles('movie','https://www.themoviedb.org/tv/42'),/movie match/);
 await assert.rejects(suggestMovieMatch(source,'42',art,read),/Invalid TMDB/);
 const result=await suggestMovieMatch(source,42,art,read);
 assert.equal(result.name,'(1999) After Dark.mkv');
 const folder=filmFolderChoices(result.directors,['Ana Lopez']).suggested;
 assert.equal(folder,'Ana Lopez');
 const other=await suggestMovieMatch(source,43,art,read);
 assert.match(other.directorNote,/no director/);
 assert.equal(filmFolderChoices(other.directors,[]).suggested,'');
 assert.deepEqual(art.metadata,{});assert.deepEqual(review.links(),{});
 assert.deepEqual(await fs.readdir(path.join(root,folder)),[]);

 const video={sourceId:'Unclear.mkv',action:'add',name:'(1999) My title.mkv',folder,matchId:42,directorLinks:{tmdbId:42,selected:['person:7']}};
 const subtitle={sourceId:'Unclear.en.srt',videoSourceId:video.sourceId,name:'(1999) My title.en.srt'};
 const plan=(files,kind='movie')=>planImport({kind,folder,files},root,{entries},items);
 assert.throws(()=>plan([{...video,sourceId:'Other.mkv'}]),/Review the TMDB/);
 assert.throws(()=>plan([{...video,matchId:99}]),/Review the TMDB/);
 assert.throws(()=>plan([{...video,matchId:43}]),/directors again/);
 assert.throws(()=>plan([video,{...subtitle,matchId:42}]),/only to added films/);
 assert.throws(()=>plan([video],'series'),/only to added films/);
 const [file,sub]=plan([video,subtitle]);
 assert.equal(file.importMatch.record.tmdbId,42);
 assert.equal(sub.target,path.join(root,folder,subtitle.name));
 await copyImportFile(file);
 art.saveMatch(file.importMatch.groupId,file.importMatch.record);
 review.saveImport(file.directorLinks.groupId,file.directorLinks.record);
 await copyImportFile(sub);
 items=(await scanRoot(root,'movie')).items;
 assert.equal(items.length,1);
 const {groupId}=items[0];
 assert.equal(groupId,file.importMatch.groupId);
 assert.deepEqual(review.links()[groupId],['Ben Ray']);
 const reopened=new Artwork(dir,get,put,()=>items,async()=>{throw Error('Unexpected rematch');});
 reopened.secret='fixture';await reopened.run(true);
 assert.equal(reopened.job.total,0);
 assert.equal(reopened.metadata[groupId].manual,true);
 assert.equal(reopened.metadata[groupId].tmdbId,42);
});

test('changing one match respects current names and versions on the other rows',()=>{
 const reserve=importNames('movie',[],['(1999) After Dark.mp4','(1999) After Dark [Version 2].mkv']);
 assert.equal(reserve('(1999) After Dark.mkv','add'),'(1999) After Dark [Version 3].mkv');
 assert.equal(reserve('(2024) After Dark.mkv','add'),'(2024) After Dark.mkv');
});

test('single-director matches work without shelf links and conflicting selections cannot share a library card',async()=>{
 const root=path.resolve('fixture-movies'),entries=new Map();
 const art={manualMatch:async(media,tmdbId)=>({media,tmdbId,title:'A Film',releaseDate:'2001-01-01',manual:true})};
 const files=[];
 for(const id of [1,2]){
  const sourceId='source'+id,source={path:path.resolve('fixture-downloads',sourceId+'.mp4'),st:{size:1}};
  entries.set(sourceId,source);
  const {directors,name}=await suggestMovieMatch(source,id,art,async()=>[{key:'person:'+id,name:'Director '+id,folder:'Director '+id}]);
  files.push({sourceId,matchId:id,name,folder:filmFolderChoices(directors,[]).suggested});
 }
 const plan=files=>planImport({kind:'movie',files},root,{entries},[]);
 const [file]=plan([files[0]]);
 assert.equal(file.directorLinks,null);
 assert.equal(file.importMatch.record.tmdbId,1);
 assert.equal(file.target,path.join(root,'Director 1','(2001) A Film.mp4'));
 assert.throws(()=>plan(files),/different TMDB films/);
 assert.equal(plan([files[0],{...files[1],name:'(2001) A Different Film.mp4'}]).length,2);
});
