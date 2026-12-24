import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {applyMovieVersionLinks,assignMovieDates,assignSeriesPart,movieVersionLink,parseFile,showTitle} from '../app/library.mjs';
import {nextEpisode} from '../app/public/continue.js';
import {playerCommand} from '../app/player.mjs';
test('player launches through explicit window helper with literal paths',()=>{const media="E:\\Filme\\(2001) A Knight's Tale & Friends.mkv";const cmd=playerCommand('C:\\Program Files\\MPC-BE\\mpc-be64.exe',media,true);assert.equal(cmd.args[cmd.args.indexOf('-Media')+1],media);assert.ok(cmd.args.includes('-Fullscreen'));assert.ok(!playerCommand('player','media',false).args.includes('-Fullscreen'));assert.equal(cmd.args.includes('-Command'),false);});
const root=path.resolve('fixture');
test('movie variants share a group and keep distinct files',()=>{const a=parseFile(path.join(root,'Director','(1982) Blade Runner The Final Cut.mkv'),root,'movie',1);const b=parseFile(path.join(root,'Director','(1982) Blade Runner.mkv'),root,'movie',2);assert.equal(a.groupId,b.groupId);assert.notEqual(a.id,b.id);assert.equal(a.edition,'The Final Cut');});
test('a saved version link repairs just the chosen file, preserving its file ID, edition and original movie date',()=>{
 const parse=(name,size)=>parseFile(path.join(root,name),root,'movie',size);
 const film={...parse('(1982) One Two.mp4',100),addedAt:10};
 const edition={...parse('(1982) One, Two [Version 2].mkv',200),addedAt:50};
 const other=parse('(1982) One, Two.mkv',200);
 const links={[edition.id]:movieVersionLink(film,edition.size)};
 const files=structuredClone([edition,film,other]);
 assert.equal(applyMovieVersionLinks(files,links),true);
 assignMovieDates(files);
 assert.deepEqual(files[0],{...edition,title:film.title,groupId:film.groupId,addedAt:film.addedAt});
 assert.deepEqual(files[1],film);
 assert.equal(files[2].groupId,other.groupId);
 assert.equal(applyMovieVersionLinks(files,links),false);
 assert.equal(applyMovieVersionLinks([{...edition,size:300},{...edition,kind:'series'}],links),false);
 const third=parse('(1983) Alternate title [Version 3].mkv',300);
 assert.equal(applyMovieVersionLinks([third],{[third.id]:movieVersionLink(files[0],third.size)}),true);
 assert.equal(third.groupId,film.groupId);
 assert.equal(third.year,film.year);
});
test('watched folders and title numbers are preserved',()=>{const a=parseFile(path.join(root,'_sorted watched','Kubrick','(1968) 2001 A Space Odyssey.mkv'),root,'movie',1);assert.equal(a.title,'2001 A Space Odyssey');assert.equal(a.year,'1968');assert.equal(a.importedWatched,true);assert.equal(a.collection,'Kubrick');});
test('episodes get numeric season and episode',()=>{const a=parseFile(path.join(root,'Fallout','S1','Fallout.S01E02.The.Target.1080p.WEB.mkv'),root,'series',1);assert.equal(a.season,1);assert.equal(a.episode,2);assert.equal(a.episodeTitle,'The Target');});
test('War and Remembrance follows its part numbers across the jump to double digits',()=>{
 const parts=[1,10,11,12,2,3,4,5,6,7,8,9];
 const files=parts.map(n=>{
  const label=n===2?'27.01.1942 - 06.05.1942':'Chapter '+n;
  const name=`War and Remembrance ${n} -  ${label}`;
  const file=parseFile(path.join(root,'War.and.Remembrance.1988',name,name+'.mkv'),root,'series',1);
  assert.equal(file.title,'War and Remembrance');
  assert.deepEqual([file.season,file.episode,file.episodeTitle],[1,n,label]);
  return file;
 });
 let current=files[0];
 for(let n=2;n<=12;n++){
  current=nextEpisode(files,current);
  assert.equal(current?.episode,n);
 }
 assert.equal(nextEpisode(files,current),undefined);
});
test('plain part numbers require the show title and do not override explicit seasons',()=>{
 const parse=(name,kind='series')=>parseFile(path.join(root,'Example',name+'.mkv'),root,kind,1);
 assert.equal(parse('Example 2 - Finale').episode,2);
 assert.equal(parse('Other 2 - Finale').episode,null);
 assert.equal(parse('Example 1988 - Trailer').episode,null);
 assert.equal(parse('Example 2 - Finale','movie').episode,null);
 assert.equal(parse('Season 2/Example 3 - Finale').season,null);
 assert.equal(parseFile(path.join(root,'Example Season 2','Example 3 - Finale.mkv'),root,'series',1).season,null);
 const explicit=parse('Example 2 - S03E04 Finale');
 assert.deepEqual([explicit.season,explicit.episode],[3,4]);
});
test('cached parts get the same numbering as a fresh scan without changing playback IDs',()=>{
 const file=path.join(root,'Example','Example 10 - Finale.mkv');
 const scanned=parseFile(file,root,'series',1);
 const cached={...scanned,season:null,episode:null,episodeTitle:'Example 10 - Finale'};
 assert.equal(assignSeriesPart(cached),true);
 assert.deepEqual(cached,scanned);
 assert.equal(assignSeriesPart(cached),false);
});
test('bonus clips excluded and release folder cleaned',()=>{assert.equal(parseFile(path.join(root,'Extras','Trailer.mkv'),root,'movie',1),null);assert.equal(showTitle('Babylon Berlin (2017) Season 1 S01 (1080p)'), 'Babylon Berlin');});
