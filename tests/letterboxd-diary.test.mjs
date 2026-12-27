import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDiary,mergeDiary,resolveDiary,diaryImport,diaryKey} from '../app/letterboxd-diary.mjs';
import {insights} from '../app/library-insights.mjs';
import {statistics} from '../app/viewing.mjs';

const header='Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date';
const csv='\uFEFF'+header+'\r\n2026-01-05,"A ""New"", Story",2001,https://boxd.it/abc1,4.5,Yes,"One,\ntwo",2025-12-31\r\n2026-01-06,"A ""New"", Story",2001,https://boxd.it/abc2,5,Yes,,2026-01-03\r\n2026-01-06,Unknown,2005,,,,,2026-01-03\r\n';
const movie={title:'A New Story',year:'2001',kind:'movie',id:'film',directors:['Smith'],files:[{id:'a',duration:7200},{id:'b',duration:6900}]};
const viewer={id:'one',editions:{film:'b'},states:{film:{watched:false}},positions:{a:{position:500,duration:7200}},viewingDays:{
 '2026-01-03':{film:{title:'A New Story',kind:'movie',seconds:4600}}
}};
const current='Name,Year,Letterboxd URI,Rating,Rewatch,Watched Date,Liked,Reviewed\n"A ""New"", Story",2001,https://letterboxd.com/test/film/a-new-story/2/,4.5,Yes,2026-01-03,Yes,Yes';

test('diary uses the viewing date, handles quoted values and drops private export columns',()=>{
 const entries=parseDiary(csv);
 assert.equal(entries.length,3);
 assert.deepEqual(entries[0],{date:'2025-12-31',title:'A "New", Story',year:'2001',uri:'https://boxd.it/abc1',rating:4.5,rewatch:true});
 assert.equal(entries[2].rating,null);
 const [web]=parseDiary(current);
 assert.ok(web.liked&&web.reviewed&&web.rewatch);
 assert.equal(parseDiary(current.replace(web.uri,'javascript:alert(1)'))[0].uri,undefined);
 for(const bad of ['Name,Year\nNo,2001',csv.replace('2025-12-31','2025-02-30'),csv.replace('4.5','3.7'),csv+'"broken',header]){
  assert.throws(()=>parseDiary(bad));
 }
});

test('merging updates ratings, preserves likes across CSV formats and distinguishes rewatches',()=>{
 const first=parseDiary(current);
 const result=mergeDiary(first,parseDiary(csv));
 assert.equal(result.added,2);
 assert.equal(result.entries.length,3);
 assert.equal(result.entries[0].rating,5);
 assert.ok(result.entries[0].liked);
 assert.deepEqual(mergeDiary(result.entries,parseDiary(csv)),{entries:result.entries,added:0});
 const twice=[...first,{...first[0],uri:'https://boxd.it/other'}];
 assert.equal(mergeDiary([],twice).entries.length,2);
 assert.equal(mergeDiary(twice,twice).added,0);
 assert.equal(mergeDiary([],[first[0],first[0]]).entries.length,1);
});

test('runtime matching needs an unambiguous title and year, also using cached originals and runtimes',()=>{
 const cached=()=>[{title:{tmdbId:12,title:'Different',originalTitle:'Unknown',releaseDate:'2005-01-01'},runtime:80}];
 const items=parseDiary(csv);
 const rows=resolveDiary(items,[movie],{},cached,viewer);
 assert.equal(rows[0].groupId,'film');
 assert.equal(rows[0].duration,6900);
 assert.equal(rows[2].duration,4800);
 assert.equal(rows[2].groupId,undefined);
 assert.equal(resolveDiary(items,[movie,{...movie,id:'other'}],{},cached,viewer)[0].duration,0);
 assert.equal(resolveDiary(items,[{...movie,year:'2003'}],{},cached,viewer)[0].groupId,undefined);
 assert.equal(resolveDiary(items,[{...movie,title:'Unknown',year:'2005'}],{film:{tmdbId:12}},cached,viewer)[2].groupId,'film');
});

test('combined statistics use measured playback for an overlap and preserve every dated entry',()=>{
 const entries=resolveDiary(parseDiary(csv),[movie],{},()=>[],viewer);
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

test('preview is read-only and a validated local import cannot change other profiles or playback',async()=>{
 const values=new Map(),get=(k,v)=>values.get(k)??v,put=(k,v)=>values.set(k,v);
 const options={groups:()=>[movie],get,put,art:{metadata:{}},info:{cached:()=>null},homeMovies:()=>[]};
 const api=insights(options),p=structuredClone(viewer),other={id:'two',states:{}};
 const arg={profile:p.id,csv};
 const preview=await api('diary',arg,p);
 assert.equal(preview.total,3);assert.equal(preview.matched,2);assert.equal(preview.timed,2);
 assert.equal(values.size,0);
 const update={...arg,revision:preview.revision,save:true};
 await assert.rejects(api('diary',update,other),/viewer/);
 await api('diary',update,p);
 await assert.rejects(api('diary',update,p),/another screen/);
 assert.equal((await api('diary',{...update,revision:1},p)).added,0);
 assert.equal((await api('statistics',{year:2026},other)).diary.total,0);
 assert.equal((await api('statistics',{year:2026},p)).diary.total,3);
 assert.deepEqual(p,viewer);
 assert.throws(()=>diaryImport({...options,metadata:{}},p,{...update,csv:csv+'broken'}));
 assert.equal(get(diaryKey(p.id)).entries.length,3);
});

test('a backfill retains alternate title matches, supplied runtimes and later playback on the same day',async()=>{
 const db=new Map(),get=(k,d)=>db.get(k)??d,put=(k,v)=>db.set(k,v);
 const p={id:'one',states:{}};
 const metadata={film:{tmdbId:4,releaseDate:'2002-03-04'}};
 const options={groups:()=>[movie],get,put,metadata,homeMovies:()=>[]};
 const csv='Name,Year,Watched Date,TMDB ID,Runtime Seconds\nAlternate title,2001,2026-01-03,4,\nSpecial,2009,2026-01-02,,3520';
 const result=diaryImport(options,p,{csv,profile:p.id,revision:0,save:true});
 assert.equal(result.timed,2);
 const records=get(diaryKey(p.id)).entries;
 assert.equal(records[0].overlapped,false);
 const entries=resolveDiary(records,[movie],metadata,()=>[],viewer);
 assert.equal(entries[0].duration,7200);
 assert.equal(statistics(viewer,[movie],metadata,()=>null,2026,0,entries).types.movie,7200+3520+4600);
 const alternateYear=resolveDiary([{title:movie.title,year:movie.year}],[movie],metadata,()=>[],viewer);
 assert.equal(alternateYear[0].groupId,movie.id);
});
