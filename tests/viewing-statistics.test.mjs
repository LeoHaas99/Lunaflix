import test from 'node:test';
import assert from 'node:assert/strict';
import {statistics} from '../app/viewing.mjs';
import {insights} from '../app/library-insights.mjs';
import {montage,viewingPeriod} from '../app/public/statistics.js';

const first={id:'a',kind:'movie',year:1960,files:[{id:'v1'}],directors:['Director A']};
const remake={...first,id:'b',year:2005,files:[{id:'v2'}],directors:['Director B']};
const record=seconds=>({kind:'movie',title:'The same name',seconds});
const viewer={id:'main',states:{},viewingDays:{
 '2024-02-29':{a:record(100),b:record(250)},
 '2024-02-28':{a:record(200)},
 '2024-03-01':{b:record(300),show:{title:'A show',seconds:40,kind:'series'}}
}};

test('rankings keep remakes, their art and each day of viewing tied to the correct ID',()=>{
 const info=()=>({cast:[{name:'One person',image:'photo'},{name:'One person'}],genres:['Drama']});
 const diary=[{id:'a',groupId:'a',date:'2024-02-28',title:'First',duration:3400},
  {id:'a',groupId:'a',date:'2024-02-29',title:'First',duration:900,overlapped:false}];
 const report=statistics(viewer,[first,remake],{},info,2024,2,diary);
 assert.deepEqual(report.titles.map(t=>[t.id,t.seconds]),[['a',1200],['b',250]]);
 assert.deepEqual(report.titles[0].days,{'2024-02-29':1000,'2024-02-28':200});
 assert.deepEqual(report.credits.directors['Director B'].ids,['b']);
 assert.deepEqual(report.rankings.actors,[['One person',1450]]);
 assert.deepEqual(report.credits.actors['One person'],{image:'photo',ids:['a','b']});
 assert.deepEqual(report.credits.decades['1960s'].ids,['a']);
 assert.deepEqual(report.types,{movie:1450,series:0});
 assert.equal(report.diary.overlaps,1);
 assert.equal(report.diary.entries[0].seconds,200);
 assert.equal(report.diary.entries[1].seconds,undefined);
 assert.deepEqual(report.diary.playback.map(row=>[row.id,row.seconds]),[['a',100],['b',250]]);
 assert.equal(report.diary.estimated,900);
 assert.deepEqual(montage(report.titles,{b:{backdrop:'B'},a:{backdrop:'A'}}),['A','B']);
});

test('streaks span leap days, month boundaries and clock changes, and respect the period',()=>{
 const report=statistics(viewer,[first,remake],{},()=>null,2024,0);
 const {months,longest}=viewingPeriod(report.calendar);
 assert.equal(longest,3);
 assert.deepEqual(months[1],{number:2,seconds:550,days:2});
 assert.deepEqual(months[2],{number:3,seconds:340,days:1});
 assert.equal(report.titles.find(t=>t.id==='show').kind,'series');
 assert.ok(report.diary.playback.some(e=>e.date==='2024-03-01'&&e.id==='show'&&e.seconds===40));
 const april=statistics(viewer,[],{},()=>null,2024,4);
 assert.deepEqual(april.titles,[]);
 assert.equal(viewingPeriod(april.calendar).longest,0);
 assert.equal(viewingPeriod({'2024-03-31':0,'2024-04-01':4200,'2024-04-03':2}).longest,2);
});

test('genre charts reuse matching Home metadata without a provider lookup or a second genre credit',async()=>{
 const metadata={a:{tmdbId:1},b:{tmdbId:2}};
 const cache={'home.1':{title:{tmdbId:1},genres:[18,18,28,9999]},'home.2':{title:{tmdbId:2},genres:[18]}};
 const read=insights({art:{metadata},get:k=>cache[k],groups:()=>[first,remake],
  info:{cached:meta=>meta?.tmdbId===2?{genres:['Comedy']}:null}});
 const report=await read('statistics',{year:2024,month:2},viewer);
 assert.deepEqual(report.rankings.genres,[['Drama',300],['Action',300],['Comedy',250]]);
 assert.deepEqual(report.credits.genres.Drama.ids,['a']);
 cache['home.1'].title.tmdbId=3;
 assert.deepEqual((await read('statistics',{year:2024,month:2},viewer)).rankings.genres,[['Comedy',250]]);
});

test('the montage prefers three different stills beyond the ranked row and tolerates missing images',()=>{
 const titles=Array.from({length:9},(_,id)=>({id}));
 const art={0:{backdrop:'A'},1:{backdrop:'B'},5:{backdrop:'C'},7:{backdrop:'C'},8:{backdrop:'D'}};
 assert.deepEqual(montage(titles,art),['C','D','A']);
 assert.deepEqual(montage(titles,{}),[]);
});
