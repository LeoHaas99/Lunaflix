import test from 'node:test';
import assert from 'node:assert/strict';
import {episodeGuide} from '../app/episode-guide.mjs';
import {episodeHeading,episodeRow,episodeScrollTop,episodeTitle,initialSeason,selectAfterPlayback} from '../app/public/episodes.js';

const file = {kind:'series',id:'ep',groupId:'show',season:2,episode:1,episodeTitle:'Pilot (',relative:'Show/Pilot.mkv',size:640000000};
const seasons = new Map([['0',[{id:'special'}]],['1',[{id:'old'}]],['2',[file]],['other',[{id:'extra'}]]]);
const watched = {old:{watched:true}};

test('episode focus waits for this playback and the watched prompt, then advances only once',()=>{
  const next = {...file,id:'next',episode:2}, files = [next,file];
  const choices = new Map([['selected','2'],['start','ep'],['episodeScroll',{later:160}]]);
  const playback = {positions:{ep:{rank:-1,position:1750,duration:1800}}};
  const advance = () => selectAfterPlayback(files, playback, choices);
  assert.equal(advance(),undefined,'no launch from details');
  choices.set('played',{id:'ep',rank:-2});
  assert.equal(advance(),undefined,'the previous viewing also reached the credits');
  playback.positions.ep.rank=-2;
  playback.confirmations=[{id:'ep',key:'confirm'}];
  assert.equal(advance(),undefined);
  assert.deepEqual(choices.get('episodeScroll'),{later:160});
  playback.confirmations=[];
  assert.equal(advance(),next);
  assert.equal(choices.get('start'),'next');
  assert.equal(choices.has('episodeScroll'),false);
  assert.equal(advance(),undefined,'a later refresh must leave the viewer in control');
});

test('the next available episode opens its season and respects the All seasons view',()=>{
  const finale = {...file,id:'finale',season:1,episode:12};
  for(const selected of ['1','all']){
    const choices = new Map([['played',{id:'finale',rank:-3}],['selected',selected],['2',false]]);
    const playback = {positions:{finale:{rank:-3,completed:true}}};
    assert.equal(selectAfterPlayback([file,finale],playback,choices),file);
    assert.equal(choices.get('selected'),selected==='all'?'all':'2');
    assert.equal(choices.get('2'),true);
    assert.equal(choices.get('start'),'ep');
  }
});

test('the last episode stays selected even if the season is now complete',()=>{
  const last = {...file,id:'last',episode:2};
  const choices = new Map([['played',{id:'last',rank:-4}],['selected','all'],['2',false]]);
  const playback = {positions:{last:{rank:-4,position:1790,duration:1800}}};
  assert.equal(selectAfterPlayback([last,file],playback,choices),last);
  assert.equal(choices.get('2'),true);
  assert.equal(choices.get('start'),'last');
});

test('an early exit leaves the open list in place',()=>{
  const next = {...file,id:'last',episode:2};
  const id = file.id;
  for(const position of [0,710]){
    const choices = new Map([['played',{id,rank:-4}],['start',id],['episodeScroll',{earlier:64}]]);
    const playback = {positions:{[id]:{rank:-4,position,duration:1800}}};
    assert.equal(selectAfterPlayback([file,next],playback,choices),undefined);
    assert.equal(choices.has('played'),false);
    assert.equal(choices.get('start'),id);
    assert.deepEqual(choices.get('episodeScroll'),{earlier:64});
  }
});

test('the season picker follows playback and retains an explicit season across redraws',()=>{
  assert.equal(initialSeason(seasons, null, watched), '2');
  assert.equal(initialSeason(seasons, file, {}), '2');
  assert.equal(initialSeason(seasons, {season:0}, watched), '0');
  assert.equal(initialSeason(seasons, {season:null}, watched), 'other');
  assert.equal(initialSeason(seasons, file, watched, '1'), '1');
  assert.equal(initialSeason(seasons, file, watched, 'all'), 'all');
  assert.equal(initialSeason(seasons, file, watched, '9'), '2');
  const html = episodeHeading(seasons, file, watched, new Map());
  assert.match(html, /value="2" selected/);
  assert.match(html, /Specials/);
  assert.match(html, /Other episodes/);
  assert.match(html, /All seasons/);
  assert.doesNotMatch(episodeHeading(new Map([['2',[file]]]),file,{},new Map()), /<select/);
});

test('opening a show starts with its resume or next-up file, even after a skipped episode',()=>{
  const second = {...file,id:'two',episode:2}, third = {...file,id:'three',episode:3};
  const show = new Map([['2',[file,second,third]]]), states = {ep:{watched:true}};
  const choices = new Map();
  const heading = episodeHeading(show,third,states,choices);
  assert.doesNotMatch(heading,/earlierEpisodes|Earlier episodes/);
  assert.equal(choices.get('start'),'three');
  // A refresh must keep the open list in place after scrolling to earlier rows.
  choices.set('episodeScroll',{earlier:200});
  episodeHeading(show,second,states,choices);
  assert.equal(choices.get('start'),'three');
  assert.deepEqual(choices.get('episodeScroll'),{earlier:200});
  choices.clear();
  episodeHeading(show,second,states,choices);
  assert.equal(choices.get('start'),'two');
});

test('episode scrolling accounts for a taller banner and keeps earlier rows in place when content loads',()=>{
  assert.equal(episodeScrollTop(600,0),600);
  assert.equal(episodeScrollTop(420,109,{later:0}),529);
  assert.equal(episodeScrollTop(580,0,{later:200}),780);
  assert.equal(episodeScrollTop(720,0,{earlier:400}),400);
  assert.equal(episodeScrollTop(360,0,{earlier:400}),360);
  assert.equal(episodeScrollTop(580,0,{earlier:0}),0);
});

test('without playback the selected season starts at its first unwatched episode or shows every episode',()=>{
  const next = {...file,id:'two',episode:2};
  const show = new Map([...seasons,['2',[file,next]]]);
  const start = states => {
    const choices = new Map();
    episodeHeading(show,null,states,choices);
    return choices.get('start');
  };
  assert.equal(start({}),'old');
  assert.equal(start({...watched,ep:{watched:true}}),'two');
  assert.equal(start({...watched,ep:{watched:true},two:{watched:true},special:{watched:true},extra:{watched:true}}),null);
});

test('episode rows keep local file controls, progress, unknown runtimes and next-up distinct',()=>{
  assert.equal(episodeTitle(file),'Pilot');
  assert.equal(episodeTitle({...file,episodeTitle:'Pilot (Part 1)'}),'Pilot (Part 1)');
  assert.equal(episodeTitle({...file,episodeTitle:''}),'Episode 1');
  const resume=episodeRow(file,false,{inProgress:true,position:300,duration:1320},String);
  assert.match(resume,/id="file-play-ep" data-id="ep"/);
  assert.match(resume,/episode-reset-ep/);
  assert.match(resume,/episode-watched-ep/);
  assert.match(resume,/17m left/);
  assert.match(resume,/value="300" max="1320"/);
  assert.match(resume,/id="episode-file-ep" hidden>0.6 GB · Show\/Pilot.mkv/);
  const next=episodeRow(file,false,{nextUp:true},String);
  assert.match(next,/Up next/);
  assert.doesNotMatch(next,/episode-reset|<progress|NaN/);
  const started=episodeRow(file,false,{inProgress:true,position:300},String);
  assert.match(started,/5m in/);
});

test('films placed after a finale use their own specials metadata, without altering either cached season',async()=>{
  const movies=["Bender's Big Score",'The Beast with a Billion Backs',"Bender's Game",'Into the Wild Green Yonder'];
  const finale={...file,season:5,episode:16};
  const extras=movies.map((episodeTitle,i)=>({...finale,episode:17+i,episodeTitle}));
  let items=[finale];
  const db=new Map(),requests=[];
  const art={
    metadata:{show:{media:'tv',tmdbId:615}},items:()=>items,status:()=>({configured:true}),
    async api(route){
      requests.push(route);
      if(route==='tv/615/season/5')return {season_number:5,episodes:[{episode_number:16,season_number:5,name:'Finale'}]};
      assert.equal(route,'tv/615/season/0');
      return {season_number:0,episodes:movies.map((name,i)=>({episode_number:[1,3,5,6][i],season_number:0,name,runtime:88}))};
    }
  };
  const load=episodeGuide(art,key=>db.get(key),(key,value)=>db.set(key,value));
  assert.deepEqual(Object.keys(await load(finale)),['16']);
  assert.deepEqual(requests,['tv/615/season/5']);
  items=[...extras.toReversed(),finale];
  const guide=await load(extras[3]);
  assert.deepEqual(Object.values(guide).map(e=>e.title),['Finale',...movies]);
  assert.equal(guide[20].duration,88*60);
  assert.deepEqual(Object.keys(db.get('episodes.615.5').entries),['16']);
  assert.deepEqual(Object.keys(await load({...file,season:0})),['1','3','5','6']);
  for(const other of [[],[{...extras[1],groupId:'other'}],[{...extras[1],episodeTitle:'Unrelated'}],
    [{...extras[1],episodeTitle:movies[0]}],[extras[1],extras[1]]]){
    items=[finale,extras[0],...other,extras[2]];
    assert.deepEqual(Object.keys(await load(finale)),['16','17']);
  }
  assert.equal(requests.length,2);
});

test('episode metadata is keyed by matched show and season, coalesces reads and falls back to cache',async()=>{
  let now=1,online=true,configured=true;
  const db=new Map(),requests=[];
  const art={
    metadata:{show:{media:'tv',tmdbId:123}},status:()=>({configured}),
    async api(route){
      requests.push(route);
      if(!online)throw Error('offline');
      return {season_number:2,episodes:[
        {episode_number:1,season_number:2,show_id:123,name:' Pilot ',overview:' Short recap ',runtime:22,still_path:'/frame.jpg'},
        {episode_number:2,season_number:2,show_id:123,still_path:'https://other.test/image.jpg'},
        {episode_number:3,season_number:5,show_id:123},
        {episode_number:4,season_number:2,show_id:456}
      ]};
    }
  };
  const load=episodeGuide(art,key=>db.get(key),(key,value)=>db.set(key,value),()=>now);
  for(const f of [{...file,season:null},{...file,groupId:'unknown'}])assert.deepEqual(await load(f),{});
  const [entries,second]=await Promise.all([load(file),load({...file,episode:2})]);
  assert.deepEqual(requests,['tv/123/season/2']);
  assert.deepEqual(entries,second);
  assert.deepEqual(Object.keys(entries),['1','2']);
  assert.deepEqual(entries[1],{title:'Pilot',summary:'Short recap',duration:1320,still:'https://image.tmdb.org/t/p/w300/frame.jpg'});
  assert.equal(entries[2].still,null);
  assert.deepEqual(await load(file),entries);
  assert.equal(requests.length,1);
  now+=8*86400000;
  online=false;
  assert.deepEqual(await load(file),entries);
  assert.deepEqual(await load(file),entries);
  assert.equal(requests.length,2);
  art.metadata.show.tmdbId=456;
  assert.deepEqual(await load(file),{});
  assert.equal(requests.at(-1),'tv/456/season/2');
  configured=false;
  assert.deepEqual(await load({...file,season:0}),{});
  assert.equal(requests.length,3);
});
