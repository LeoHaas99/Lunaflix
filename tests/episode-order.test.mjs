import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {applyEpisodeAssignments,assignSeriesPart,id,numberRange,parseFile} from '../app/library.mjs';
import {episodeGuide,cachedEpisodeGuide} from '../app/episode-guide.mjs';
import {episodeCatalogue,health} from '../app/library-insights.mjs';
import {markerService} from '../app/episode-markers.mjs';
import {firstEpisode,nextEpisode} from '../app/public/continue.js';

const parse=(...parts)=>parseFile(path.join('TV',...parts),'TV','series',12);
test('miniseries parts sort numerically on disk and in an existing catalogue',()=>{
 const show='Example (1080p x265 HQ)';
 const files=[1,10,2].map(n=>parse(show,'Example Part '+n+' Title (1080p x265).mkv'));
 assert.deepEqual(files.map(f=>[f.season,f.episode,f.episodeTitle]),[[1,1,'Title'],[1,10,'Title'],[1,2,'Title']]);
 assert.equal(nextEpisode(files,files[0]),files[2]);
 const cached={...files[1],season:null,episode:null};
 assert.ok(assignSeriesPart(cached));
 assert.deepEqual(cached,files[1]);
 const episode=parse('Example','Example TV Series Episode 4 1080p BluRay.mkv');
 assert.equal(episode.episode,4);
 assert.equal(episode.episodeTitle,'');
 const nested=parse('Example','Ep 2  The Storm','Ep 2  The Storm.mkv');
 assert.equal(nested.episode,2);
 assert.equal(nested.episodeTitle,'The Storm');
 for(const file of [parse('Example','Ep 2 The Storm.mkv'),parse('Example','Other Part 2.mkv'),
   parse('Example','Season 3','Example Part 2.mkv'),parse('Example Season 3','Example Part 2.mkv')]){
  assert.equal(file.episode,null);
 }
 assert.equal(parse('Example','Example Part 2 S03E04.mkv').episode,4);
});

test('reviewed assignments survive range parsing and preserve history IDs, but ignore replacements',()=>{
 const file={...parse('Show','Show S02E01-E02.mkv'),mtimeMs:10,addedAt:20};
 numberRange(file);
 assert.equal(file.episodeEnd,2);
 const other={...file,size:13},newer={...file,mtimeMs:11},movie={...file,kind:'movie'};
 const entry={size:12,mtimeMs:10,season:0,episode:7,episodeTitle:'Extra',show:'Anthology'};
 const {episodeEnd,...original}=file;
 const apply=()=>applyEpisodeAssignments([file,other,newer,movie],{[file.id]:entry});
 apply();
 numberRange(file);
 apply();
 assert.deepEqual(file,{...original,season:0,episode:7,episodeTitle:'Extra',title:'Anthology',
   collection:'Anthology',groupId:id('series|Anthology|')});
 assert.deepEqual([other.episodeEnd,newer.episodeEnd,movie.episodeEnd],[2,2,2]);
});

const episode=(n,season=1)=>({kind:'series',groupId:'g',id:season+'-'+n,episode:n,season,size:100*season+n});
test('whole-show Play skips bonus material and an explicit Specials selection can still play',()=>{
 const special=episode(1,0),bonus=episode(0),premiere=episode(1);
 assert.equal(firstEpisode([special,bonus,premiere]),premiere);
 assert.equal(firstEpisode([special]),special);
});

test('split, combined and inserted episodes share a guide across playback, Continue and Health',async()=>{
 const entries={1:{title:'Start',duration:2400},2:{summary:'A',duration:800},3:{summary:'B',duration:900}};
 const slots=[{season:0,episode:5},{episode:1,title:'Start (1)',duration:1200},
   {episode:1,title:'Start (2)',duration:1190},{episode:2,episodeEnd:3,title:'Double'}];
 const db={'episodes.42.0':{entries:{5:{title:'Prelude'}}},'episodes.42.1':{entries},
   'episodeLayout.g.1':{tmdbId:42,slots}};
 const get=k=>db[k],match={media:'tv',tmdbId:42,poster:'p',backdrop:'b'},metadata={g:match};
 const guide=episodeGuide({metadata,status:()=>({configured:false})},get);
 const finale=episode(4),next=episode(1,2),files=[episode(1),episode(2),episode(3),finale,next];
 const result=await guide(finale);
 assert.deepEqual(result,{1:{title:'Prelude'},2:{title:'Start (1)',duration:1200},
   3:{title:'Start (2)',duration:1190},4:{title:'Double',duration:1700,summary:'A B'}});
 assert.deepEqual(cachedEpisodeGuide(get,'g',1,match),result);
 assert.deepEqual(entries[1],{title:'Start',duration:2400});
 assert.equal(cachedEpisodeGuide(get,'other',1,match),entries);
 assert.deepEqual(cachedEpisodeGuide(get,'g',1,{tmdbId:43}),{});
 const group={kind:'series',title:'Series',id:'g',files};
 const issues=()=>health([group],metadata,get,{states:{}},{},'2026-05-06').issues;
 assert.deepEqual(issues(),[]);
 const proceed=()=>nextEpisode(files,episodeCatalogue(files,metadata,get)[3]);
 const plan=markerService({items:()=>files,guide});
 async function planned(){
  const stop=new Error('stop before analysis');
  let target;
  await assert.rejects(plan(finale,({next})=>{target=next;throw stop;}),e=>e===stop);
  return target;
 }
 assert.equal(proceed(),next);
 assert.equal(await planned(),next);
 entries[4]={title:'Missing',airDate:'2026-01-05'};
 assert.equal(proceed(),undefined);
 assert.equal(await planned(),null);
 assert.match(issues()[0].detail,/Check E5/);
});

test('a local documentary guide needs no remote match and stays scoped to the selected series',async()=>{
 const entries={1:{title:'Documentary'}},get=k=>k==='localEpisodes.g.1'?entries:undefined;
 const metadata={g:{local:true,poster:'p',backdrop:'b'}};
 const guide=episodeGuide({metadata},get);
 assert.deepEqual(await guide(episode(1)),entries);
 assert.deepEqual(await guide({...episode(1),groupId:'other'}),{});
 const group={kind:'series',title:'Collection',id:'g',files:[episode(1)]};
 assert.deepEqual(health([group],metadata,get,{states:{}}).issues,[]);
});
