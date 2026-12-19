import test from 'node:test';
import assert from 'node:assert/strict';
import {featureMetadata,formatBadges,homeTitles,relatedTitles,remaining} from '../app/public/cinema.js';

const movie={id:'one',title:'First film',kind:'movie',year:2008,collections:['Shared'],directors:['A. Director'],files:[{addedAt:100,duration:5100},{addedAt:300}]};
const sequel={id:'two',title:'Another film',kind:'movie',collections:['Shared'],files:[{addedAt:200}]};
const show={id:'tv',title:'A series',kind:'series',collections:['TV'],files:[{season:1,episode:2,episodeTitle:'Day two'}]};
const titles=[movie,sequel,show];

test('format badges describe the specific edition to be played',()=>{
 const file={edition:'Extended · 4K · HDR10+ · TrueHD Atmos'};
 assert.deepEqual(formatBadges({files:[file]}),['4K','HDR10+']);
 assert.deepEqual(formatBadges({files:[file,{}]}),[]);
 assert.deepEqual(formatBadges(movie,{file:{edition:'1080p · DTS'}}),['1080p']);
 assert.deepEqual(formatBadges(show),[]);
});

test('Recently Added follows the original addition date across editions and leaves the library order intact',()=>{
 assert.deepEqual(homeTitles(titles),[sequel,movie]);
 assert.deepEqual(titles,[movie,sequel,show]);
});
test('Home searches across all sections by director, year and title',()=>{
 assert.deepEqual(homeTitles(titles,' DIRECTOR '),[movie]);
 assert.deepEqual(homeTitles(titles,'2008'),[movie]);
 assert.deepEqual(homeTitles(titles,'series'),[show]);
});
test('related titles prefer shared collections, deduplicate titles and exclude the current film',()=>{
 assert.deepEqual(relatedTitles(movie,titles,[{members:['one','tv']},{members:['one','tv']}]),[show,sequel]);
 assert.deepEqual(relatedTitles(show,titles,[]),[]);
});
test('feature metadata handles episodes, up next, total runtime and unknown durations',()=>{
 assert.equal(featureMetadata(movie,{releaseDate:'2009-02-28'}),'2009  ·  1h 25m  ·  A. Director');
 assert.equal(featureMetadata(show,{}, {file:show.files[0],nextUp:true}),'S1 E2  ·  Up next  ·  Day two');
 assert.equal(remaining({position:50,duration:3680}),'1h 1m left');
 assert.equal(remaining({position:900}),'15m in');
});
