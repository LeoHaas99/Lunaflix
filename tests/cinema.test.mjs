import test from 'node:test';
import assert from 'node:assert/strict';
import {directorSummary,featureMetadata,formatBadges,homeTitles,relatedTitles,remaining,showPage} from '../app/public/cinema.js';
import {folderCard,savedCard} from '../app/public/collections.js';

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
test('Recently Added stops at the newest 30 and search still finds older movies',()=>{
 const films=Array.from({length:45},(_,i)=>({...movie,id:String(i),title:'Movie '+i,files:[{addedAt:i+1}]}));
 assert.deepEqual(homeTitles(films),films.slice(-30).reverse());
 assert.deepEqual(homeTitles(films,'Movie 0'),[films[0]]);
});
test('Home rows clamp at both ends and offscreen pages cannot receive focus',()=>{
 const track={style:{},children:Array.from({length:3},()=>({setAttribute(){}}))},prev={},next={};
 assert.equal(showPage(track,-1,prev,next),0);assert.ok(prev.disabled);assert.ok(!next.disabled);
 assert.equal(showPage(track,1,prev,next),1);assert.equal(track.style.transform,'translateX(-100%)');
 assert.deepEqual(track.children.map(page=>page.inert),[true,false,true]);
 assert.equal(showPage(track,3,prev,next),2);assert.ok(next.disabled);assert.ok(!prev.disabled);
});
test('Cinema directors and saved collections show multiple distinct covers, with stills as fallbacks',()=>{
 const art={one:{poster:'one.jpg',backdrop:'still.jpg'},two:{poster:'two.jpg'},tv:{backdrop:'third.jpg'}};
 const folder=folderCard('Shared',titles,art,String,3,true);
 const collection=savedCard({entry:{id:'c',type:'collection',name:'Set'},titles:titles.slice(0,2),picks:[{tmdbId:3,poster:'third.jpg'}]},art,String);
 for(const card of [folder,collection]){
  assert.equal(card.match(/data-shelf-image/g).length,3);
  for(const src of ['one','two','third'])assert.ok(card.includes('src="'+src+'.jpg"'));
 }
 assert.match(folder,/data-fallback="still.jpg"/);
 const picks=Array.from({length:8},(_,i)=>({tmdbId:i+10,poster:'pick'+i+'.jpg'}));
 const mixed=savedCard({entry:{id:'mixed',type:'collection',name:'Mixed'},titles:[movie,sequel],picks},art,String);
 assert.match(mixed,/src="one.jpg"/);
 assert.match(mixed,/src="two.jpg"/);
 assert.equal(mixed.match(/src="pick/g).length,1);
 assert.equal(directorSummary(['One','Two']),'One & Two');
 assert.equal(directorSummary(['One','Two','Three']),'One +2');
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
