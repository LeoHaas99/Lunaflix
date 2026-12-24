import test from 'node:test';
import assert from 'node:assert/strict';
import {movieVersions} from '../app/public/movie-versions.js';
import {featureMetadata, formatBadges} from '../app/public/cinema.js';
import {continueFor} from '../app/public/continue.js';
import {playbackTarget} from '../app/public/phone-library.js';

const encode = {id:'a', formatLabel:'4K · HDR10 · DD 5.1', size:5_500_000_000, duration:7200};
const remux = {id:'b', formatLabel:'4K · Blu-ray Remux · DTS-HD MA 5.1', size:79_400_000_000, duration:9000};
const group = {kind:'movie', files:[encode, remux]};

test('Play prefers the remux at the same resolution even if a different copy has HDR or a custom name',()=>{
  const files=[{...encode,edition:'8K Remux'}, {...remux,edition:'My cut'}];
  assert.deepEqual(movieVersions(files),[files[1],files[0]]);
  assert.equal(files[0].id,'a');
  assert.deepEqual(formatBadges({...group,files}),['4K']);
  assert.equal(featureMetadata(group,{}),'2h 30m');
  const progress=continueFor(group,{a:{rank:0,inProgress:true,duration:7200,position:3600}});
  assert.equal(progress.file,encode);
  assert.deepEqual(formatBadges(group,progress),['4K','HDR10']);
  assert.equal(featureMetadata(group,{},progress),'1h left');
});

test('movie quality compares resolution, remux, HDR and audio before file size',()=>{
  const labels=['8K','2160p · Remux','4K · Dolby Vision','4K · HDR10 · TrueHD Atmos','4K · HDR10','4K · ALAC','4K','1080p · Blu-ray Remux','720p'];
  const files=labels.map((edition,id)=>({edition,id,size:id+1}));
  assert.deepEqual(movieVersions([...files].reverse()),files);
});

test('different cuts use average bitrate when possible and consistent size ordering when runtimes are incomplete',()=>{
  const shorter={id:'a',size:1000,duration:500},longer={id:'b',size:1300,duration:1000};
  assert.equal(movieVersions([longer,shorter])[0],shorter);
  assert.equal(movieVersions([shorter,{...longer,duration:null}])[0].id,'b');
  assert.equal(movieVersions([{id:'b'},{id:'a'}])[0].id,'a');
});

test('phone Play and Replay choose the best playable source while Resume follows the latest playable progress',()=>{
  const files=group.files.map(({size,...file})=>({...file,sourceBytes:size,playable:true}));
  const target=(positions,conversion=false)=>playbackTarget({...group,files},{positions},conversion)?.file;
  const progress={a:{inProgress:true,rank:-2},b:{inProgress:true,rank:-1}};
  assert.equal(target({}),files[1]);
  assert.equal(target({b:{completed:true,rank:-1}}),files[1]);
  assert.equal(target(progress),files[0]);
  files[1].playable=false;
  assert.equal(target({}),files[0]);
  assert.equal(target({},true),files[1]);
  assert.equal(target(progress,true),files[0]);
  files[0].playable=false;
  assert.equal(target({}),undefined);
});
