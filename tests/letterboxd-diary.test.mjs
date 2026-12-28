import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveDiary,diaryKey} from '../app/letterboxd-diary.mjs';
import {insights} from '../app/library-insights.mjs';
import {statistics} from '../app/viewing.mjs';

const history=[
 {title:'A New Story',year:'2001',date:'2025-12-31',rewatch:true},
 {title:'A New Story',year:'2001',date:'2026-01-03'},
 {title:'Unknown',year:'2005',date:'2026-01-03'}
];
const movie={title:'A New Story',year:'2001',kind:'movie',id:'film',directors:['Smith'],files:[{id:'a',duration:7200},{id:'b',duration:6900}]};
const viewer={id:'one',editions:{film:'b'},states:{film:{watched:false}},positions:{a:{position:500,duration:7200}},viewingDays:{
 '2026-01-03':{film:{title:'A New Story',kind:'movie',seconds:4600}}
}};

test('runtime matching needs an unambiguous title and year, also using cached originals and runtimes',()=>{
 const cached=()=>[{title:{tmdbId:12,title:'Different',originalTitle:'Unknown',releaseDate:'2005-01-01',backdrop:'saved-still'},runtime:80}];
 const items=history;
 const rows=resolveDiary(items,[movie],{},cached,viewer);
 assert.equal(rows[0].groupId,'film');
 assert.equal(rows[0].duration,6900);
 assert.equal(rows[2].duration,4800);
 assert.equal(rows[2].backdrop,'saved-still');
 assert.equal(rows[0].backdrop,undefined);
 assert.equal(resolveDiary([history[2]],[],{},()=>[...cached(),{title:{...cached()[0].title,tmdbId:13}}],viewer)[0].backdrop,undefined);
 assert.equal(rows[2].groupId,undefined);
 assert.equal(resolveDiary(items,[movie,{...movie,id:'other'}],{},cached,viewer)[0].duration,0);
 assert.equal(resolveDiary(items,[{...movie,year:'2003'}],{},cached,viewer)[0].groupId,undefined);
 assert.equal(resolveDiary(items,[{...movie,title:'Unknown',year:'2005'}],{film:{tmdbId:12}},cached,viewer)[2].groupId,'film');
});

test('combined statistics use measured playback for an overlap and preserve every dated entry',()=>{
 const entries=resolveDiary(history,[movie],{},()=>[],viewer);
 const report=(year=2026,month=1)=>statistics(viewer,[movie],{},()=>null,year,month,entries);
 const combined=report();
 assert.equal(combined.count,2);
 assert.equal(combined.types.movie,4600);
 assert.equal(combined.diary.entries.length,2);
 assert.equal(combined.diary.overlaps,1);
 assert.equal(combined.diary.unknown,1);
 assert.equal(combined.diary.estimated,0);
 assert.deepEqual(combined.diary.days,{'2026-01-03':2});
 assert.deepEqual(combined.rankings.directors,[['Smith',4600]]);
 assert.equal(statistics(viewer,[movie],{},()=>null,2026,1,entries.map(e=>({...e,overlapped:false}))).types.movie,11500);
 assert.equal(report(2025,0).types.movie,6900);
 assert.equal(report(2025,1).count,0);
 assert.equal(report(2025,0).watched,0);
 const only=statistics({states:{}},[],{},()=>null,2026,1,[entries[2]]);
 assert.deepEqual(only.calendar,{'2026-01-03':0});
 assert.equal(only.count,1);
 assert.deepEqual(only.rankings.titles,[]);
});

test('statistics omit Letterboxd ratings, likes and review status without changing viewing history',async()=>{
 const source=[
  {...history[0],rating:4.5,liked:true,reviewed:true,uri:'https://letterboxd.com/example/'},
  {...history[2],rating:3,liked:false,reviewed:false}
 ];
 const saved=structuredClone(source);
 const read=insights({groups:()=>[movie],get:key=>key===diaryKey(viewer.id)?{entries:source}:null,
  art:{metadata:{}},info:{cached:()=>null}});
 const report=await read('statistics',{year:0},viewer);
 const [matched,unmatched]=report.diary.entries;
 assert.equal(matched.groupId,movie.id);
 assert.equal(unmatched.groupId,undefined);
 for(const key of ['rating','liked','reviewed']){
  assert.ok(report.diary.entries.every(e=>!Object.hasOwn(e,key)));
 }
 assert.equal(matched.rewatch,true);
 assert.equal(matched.uri,source[0].uri);
 assert.deepEqual(source,saved);
});

test('previous viewing records stay local to the profile, read only and independent of later plays',async()=>{
 const saved={entries:[
  {title:'Alternate title',year:'2001',date:'2026-01-03',tmdbId:4,runtime:7200,overlapped:false},
  {title:'Special',year:'2009',date:'2026-01-02',runtime:3520}
 ]};
 const before=structuredClone(saved),p=structuredClone(viewer);
 const metadata={film:{tmdbId:4,releaseDate:'2002-03-04'}};
 const api=insights({groups:()=>[movie],get:key=>key===diaryKey(p.id)?saved:null,art:{metadata},info:{cached:()=>null},items:()=>[]});
 const result=await api('statistics',{year:2026},p);
 assert.equal(result.diary.total,2);
 assert.equal(result.types.movie,7200+3520+4600);
 assert.equal((await api('statistics',{year:2026},{id:'two',states:{}})).diary.total,0);
 assert.equal((await api('statistics',{year:2027},p)).types.movie,0);
 assert.deepEqual(saved,before);
 assert.deepEqual(p,viewer);
 const alternateYear=resolveDiary([{title:movie.title,year:movie.year}],[movie],metadata,()=>[],viewer);
 assert.equal(alternateYear[0].groupId,movie.id);
});
