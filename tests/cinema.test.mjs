import test from 'node:test';
import assert from 'node:assert/strict';
import {connectCinema,decorateShelves,featureMetadata,formatBadges,homeTitles,posterInfo,previewInfo,bannerMode,expandedPosition,expandedSize,previewStart,recommendationTitles,remaining,resumeCaption,showHeart,showPage} from '../app/public/cinema.js';
import {folderCard,savedCard,paintCollections} from '../app/public/collections.js';

const movie={id:'one',title:'First film',kind:'movie',year:2008,collections:['Shared'],directors:['A. Director'],files:[{addedAt:100,duration:5100},{addedAt:300}]};
const sequel={id:'two',title:'Another film',kind:'movie',collections:['Shared'],files:[{addedAt:200}]};
const show={id:'tv',title:'A series',kind:'series',collections:['TV'],files:[{season:1,episode:2,episodeTitle:'Day two'}]};
const titles=[movie,sequel,show];

test('collection tabs include every matching link once and search all the titles in a mixed collection',t=>{
 const grid={},empty={};
 globalThis.document={querySelector:s=>s==='#grid'?grid:empty};
 t.after(()=>{delete globalThis.document;});
 const actor={type:'actor'},studio={type:'studio'};
 const collections=[
  {id:'handpicked',name:'Handpicked',members:['one']},
  {id:'picks',name:'Picks',members:[],tmdbMovies:[{title:'A pick',tmdbId:3}],tmdbShows:[{title:'Picked series',media:'tv',tmdbId:3,poster:'/show.jpg'}]},
  {id:'legacy',name:'Legacy',source:actor,members:[]},
  {id:'studio',name:'Studio',sources:[studio],members:['two']},
  {id:'both',name:'Mixed',sources:[studio,actor,actor],members:['one','tv'],manualMembers:['one'],tmdbMovies:[{title:'Another pick'}]}
 ];
 const cards=(source,query='',list=collections)=>{
  const count=paintCollections({collections:list,source,groups:titles,order:rows=>rows,query,esc:String});
  const ids=[...grid.innerHTML.matchAll(/data-collection-id="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(count,ids.length);assert.equal(empty.hidden,count>0);
  return ids;
 };
 assert.deepEqual(cards('all'),['handpicked','picks','legacy','studio','both']);
 assert.deepEqual(cards('all','Picked series'),['picks']);
 assert.match(grid.innerHTML,/2 TMDB picks/);assert.match(grid.innerHTML,/show\.jpg/);
 assert.deepEqual(cards('actor'),['legacy','both']);
 assert.deepEqual(cards('studio'),['studio','both']);
 assert.deepEqual(cards('actor','First film'),['both']);
 assert.deepEqual(cards('studio','Another pick'),['both']);
 assert.deepEqual(cards('studio','Legacy'),[]);assert.match(empty.textContent,/search/);
 assert.deepEqual(cards('actor','',collections.slice(0,2)),[]);assert.match(empty.textContent,/actor/);
});

test('director cards keep the credit in order and emphasize the family name on both shelves and favorites',()=>{
 const name='Bong Joon Ho',entry={id:'person:1',name,type:'director'};
 const families={[name]:'Bong'};
 for(const card of [folderCard(name,titles,{},String,3,true,titles,families),savedCard({entry,titles},{},String,families)]){
  assert.match(card,/<strong>Bong <span class="name-suffix">Joon Ho<\/span><\/strong>/);
  assert.match(card,/aria-label="Bong Joon Ho, /);
 }
 assert.match(folderCard(name,titles,{},String,3,false,titles,families),/>Bong <span class="name-suffix">Joon Ho<\/span><\/h3>/);
 assert.match(folderCard('Guillermo del Toro',titles,{},String,3,true),/Guillermo<\/span> del Toro<\/strong>/);
});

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
test('one new episode brings the whole show back to Recently Added, once',()=>{
 const pilot={...show,id:'pilot',files:[{season:1,episode:1,addedAt:150}]};
 const returning={...show,files:[...show.files,{season:2,episode:1,addedAt:50}]};
 const library=[movie,returning,pilot,sequel];
 assert.deepEqual(homeTitles(library),[sequel,pilot,movie,returning]);
 returning.files.push({season:1,episode:1,addedAt:250});
 assert.deepEqual(homeTitles(library),[returning,sequel,pilot,movie]);
 assert.deepEqual(returning.files.map(f=>[f.season,f.episode]),[[1,2],[2,1],[1,1]]);
});
test('Recently Added stops at the newest 30 and search still finds older movies',()=>{
 const films=Array.from({length:45},(_,i)=>({...movie,id:String(i),title:'Movie '+i,files:[{addedAt:i+1}]}));
 const series={...show,files:[{addedAt:46}]};
 assert.deepEqual(homeTitles([...films,series]),[series,...films.slice(-29).reverse()]);
 assert.deepEqual(homeTitles(films,'Movie 0'),[films[0]]);
});
test('TV and desktop page Recently Added independently of Continue Watching',t=>{
 const nodes=new Map(),get=selector=>{
  if(!nodes.has(selector))nodes.set(selector,{addEventListener(){}});
  return nodes.get(selector);
 };
 globalThis.document={
  documentElement:{dataset:{look:'cinema'}},querySelector:get,querySelectorAll:()=>[],addEventListener(){},
  createElement:()=>({append(...cards){this.children=cards;},setAttribute(){}})
 };
 globalThis.getComputedStyle=()=>({getPropertyValue:()=>'7'});
 t.after(()=>{delete globalThis.document;delete globalThis.getComputedStyle;});
 for(const screen of ['tv','desktop']){
  document.documentElement.dataset.screen=screen;
  const recent={
   style:{setProperty(){}},
   set innerHTML(html){this.children=[...html];},
   replaceChildren(...pages){this.children=pages;}
  };
  nodes.set('#recentGrid',recent);
  get('#recentShelf').hidden=true;
  get('#grid').style={transform:'translateX(0%)'};
  const cinema=connectCinema({});
  const films=Array.from({length:8},(_,i)=>String(i));
  cinema.recent(films,id=>id);
  assert.equal(get('#recentShelf').hidden,false);
  assert.equal(get('#recentShelf .page-arrows').hidden,false);
  assert.deepEqual(recent.children.map(page=>page.children.length),[6,2]);
  get('#recentNext').onclick();
  assert.equal(recent.children[1].inert,false);
  assert.equal(recent.style.transform,'translateX(-100%)');
  assert.equal(get('#grid').style.transform,'translateX(0%)');
 }
});
test('Home rows clamp at both ends and offscreen pages cannot receive focus',()=>{
 const track={style:{},children:Array.from({length:3},()=>({setAttribute(){}}))},prev={},next={};
 assert.equal(showPage(track,-1,prev,next),0);assert.ok(prev.disabled);assert.ok(!next.disabled);
 assert.equal(showPage(track,1,prev,next),1);assert.equal(track.style.transform,'translateX(-100%)');
 assert.deepEqual(track.children.map(page=>page.inert),[true,false,true]);
 assert.equal(showPage(track,3,prev,next),2);assert.ok(next.disabled);assert.ok(!prev.disabled);
});
test('Cinema director panels and collection mosaics use distinct film stills with poster fallbacks',()=>{
 const art={one:{poster:'one.jpg',backdrop:'still.jpg'},two:{poster:'two.jpg'},tv:{backdrop:'third.jpg'}};
 const folder=folderCard('A. Director',titles,art,String,3,true);
 const collection=savedCard({entry:{id:'c',type:'collection',name:'Set'},titles:titles.slice(0,2),picks:[{tmdbId:3,poster:'third.jpg'}]},art,String);
 for(const card of [folder,collection]){
  assert.equal(card.match(/data-shelf-image/g).length,3);
  for(const src of ['still','two','third'])assert.ok(card.includes('src="'+src+'.jpg"'));
  assert.match(card,/data-fallback="one.jpg"/);
 }
 assert.match(folder,/data-art="director"/);
 assert.match(folder,/class="name-prefix">A\.<\/span> Director/);
 assert.match(collection,/data-art="stills"/);
 const picks=Array.from({length:8},(_,i)=>({tmdbId:i+10,poster:'pick'+i+'.jpg'}));
 const mixed=savedCard({entry:{id:'mixed',type:'collection',name:'Mixed'},titles:[movie,sequel],picks},art,String);
 assert.match(mixed,/src="still.jpg"/);
 assert.match(mixed,/src="two.jpg"/);
 assert.equal(mixed.match(/src="pick/g).length,1);
});
test('Title hearts stay on featured and detail controls, including when a saved title becomes unavailable',()=>{
 const saved={type:'title',id:movie.id,name:movie.title,unavailable:true};
 const library={favorites:[saved]};
 const button={dataset:{},setAttribute(key,value){this[key]=value;}};
 showHeart(button,library,movie.id);
 assert.equal(button.dataset.favoriteTitle,movie.id);
 assert.equal(button['aria-pressed'],'true');
 showHeart(button,library,show.id);
 assert.equal(button.dataset.favoriteTitle,show.id);
 assert.equal(button['aria-pressed'],'false');
 const unavailable=savedCard({entry:saved,titles:[]},{},String);
 assert.match(unavailable,/data-kind="title" data-saved="one"/);
 assert.doesNotMatch(unavailable,/aria-disabled|tile-save|#heart/);
 const cards=[{dataset:{id:show.id}},{dataset:{kind:'title',saved:saved.id}}];
 decorateShelves({querySelectorAll:()=>cards},{find:()=>assert.fail('title cards should not need a shelf lookup')},[saved]);
});
test('Poster accessible names keep the full movie and series metadata',()=>{
 assert.equal(posterInfo({...movie,directors:['One','Two','Three']},2008,'85 min'),'2008 · 85 min · One · Two · Three');
 assert.equal(posterInfo({...movie,files:movie.files.slice(0,1)},2008),'2008 · 1h 25m · A. Director');
 assert.equal(posterInfo({...movie,files:[{duration:7200},{duration:6600}]},2008),'2008 · 1h 50m – 2h · A. Director');
 assert.equal(posterInfo(show,2001),'2001 · 1 season · 1 episode');
 assert.equal(posterInfo({...show,seriesId:'show',season:0},2001),'2001 · Specials · 1 episode');
});
test('A preview shows up to two director names and summarizes longer credits without changing them',()=>{
 const film={...movie,directors:['A','B','C']};
 assert.equal(previewInfo(film,2008),'2008 · 1h 25m · 3 directors');
 assert.equal(posterInfo(film,2008),'2008 · 1h 25m · A · B · C');
 assert.equal(previewInfo({...film,directors:['A','B']},2008),'2008 · 1h 25m · A, B');
 assert.equal(featureMetadata(film,{}),'2008  ·  1h 25m  ·  3 directors');
 assert.equal(previewInfo({...film,files:undefined,missing:true},2008),'2008 · 3 directors · Missing from library');
 assert.equal(previewInfo(show,2001),'2001 · 1 season · 1 episode');
});
test('Expanded cards follow the Cinema preview preference on title grids and Home search',()=>{
 for(const section of ['movie','series','favorites','collections','home']){
  const row=section==='home'?'search':'watch';
  assert.equal(bannerMode(section,row,true,true,true),'expanded');
  assert.equal(bannerMode(section,row,true,false,true),null);
  assert.equal(bannerMode(section,row,true,true,false),null);
 }
});
test('Expanded cards leave the playback banner and Classic previews intact',()=>{
 for(const enabled of [true,false]){
  assert.equal(bannerMode('home','watch',true,enabled,true),'feature');
  assert.equal(bannerMode('home','watch',true,enabled,false),'feature');
  assert.equal(bannerMode('home','watch',false,enabled,true),'feature');
  assert.equal(bannerMode('movie','watch',false,enabled,true),'classic');
  assert.equal(bannerMode('collections','watch',false,enabled,false),null);
 }
});
test('Cinema preview dimensions depend only on the screen and fit short windows',()=>{
 for(const tv of [true,false]){
  const size=expandedSize(1280,720,tv);
  assert.ok(size.width>400 && size.height<400);
  assert.deepEqual(expandedSize(1280,1000,tv),size);
  const short=expandedSize(1280,290,tv);
  assert.ok(short.height<=274 && short.width>short.height);
  assert.ok(expandedSize(480,720,tv).width<=464);
 }
});
test('An expanded card stays centered over its tile until it reaches a grid edge',()=>{
 const bounds={left:50,top:130,right:1250,bottom:710};
 const card={left:560,top:350,width:200,height:112},panel={width:300,height:286};
 assert.deepEqual(expandedPosition(card,panel,bounds),{left:510,top:263});
 assert.deepEqual(expandedPosition({...card,left:50,top:130},panel,bounds),{left:50,top:130});
 assert.deepEqual(expandedPosition({...card,left:1050,top:598},panel,bounds),{left:950,top:424});
});
test('the preview grows from its own tile at the center and edges of the screen',()=>{
 const bounds={left:50,top:130,right:1250,bottom:710},size=expandedSize(1280,720,false);
 for(const [left,top] of [[50,130],[530,370],[1050,598]]){
  const card={left,top,width:200,height:112};
  const box={...size,...expandedPosition(card,size,bounds)};
  const {x,y,scale}=previewStart(card,box);
  assert.equal(box.left+x,card.left);
  assert.equal(box.width*scale,card.width);
  assert.equal(box.top+y+box.height*scale/2,card.top+card.height/2);
 }
});
test('A short window can fit the preview above the bottom of the grid',()=>{
 const card={left:40,top:200,width:190,height:107};
 const bounds={left:40,top:168,right:880,bottom:390};
 assert.deepEqual(expandedPosition(card,{width:284,height:278},bounds),{left:40,top:112});
});
test('Home finds titles and directors regardless of accents while retaining display names',()=>{
 const film={...movie,title:'Nausicaä',directors:['Agne\u0300s Varda']};
 for(const query of ['NAUSICAA','Nausicaä','agnes','Agnès'])assert.deepEqual(homeTitles([film],query),[film]);
 assert.equal(film.title,'Nausicaä');
});
test('Home searches across all sections by director, year and title',()=>{
 assert.deepEqual(homeTitles(titles,' DIRECTOR '),[movie]);
 assert.deepEqual(homeTitles(titles,'2008'),[movie]);
 assert.deepEqual(homeTitles(titles,'series'),[show]);
});
test('recommendations mix real groups and temporary details independently of the shelf',()=>{
 const owned={groupId:sequel.id,tmdbId:8,title:'A different TMDB title',score:76};
 const missing={tmdbId:9,title:'Outside the library',releaseDate:'2014-05-06',overview:'Synopsis'};
 const cards=recommendationTitles(movie,titles,[owned,missing,{groupId:movie.id},{groupId:'removed'}]);
 assert.equal(cards.length,2);
 assert.equal(cards[0].title,sequel);
 assert.equal(cards[0].art.score,76);
 assert.deepEqual(cards[1].title,{id:'tmdb-missing:9',title:missing.title,kind:'movie',year:'2014',directors:[],art:missing,missing:true});
 assert.equal(recommendationTitles(show,titles,[missing])[0].title.id,'tmdb-missing:tv:9');
 assert.deepEqual(titles,[movie,sequel,show]);
});
test('Continue Watching describes the resume file, including specials and queued episodes',()=>{
 assert.equal(resumeCaption(movie,{file:movie.files[0],position:1200,duration:5100}),'1h 5m left');
 assert.equal(resumeCaption(show,{file:show.files[0],nextUp:true}),'S1 E2 · Up next');
 assert.equal(resumeCaption(show,{file:{season:0,episode:4},position:480}),'S0 E4 · 8m in');
 assert.equal(resumeCaption(show,{file:{},position:120,duration:600}),'8m left');
});
test('feature metadata handles episodes, up next, total runtime and unknown durations',()=>{
 assert.equal(featureMetadata(movie,{releaseDate:'2009-02-28'}),'2009  ·  1h 25m  ·  A. Director');
 assert.equal(featureMetadata(show,{}, {file:show.files[0],nextUp:true}),'S1 E2  ·  Up next  ·  Day two');
 assert.equal(remaining({position:50,duration:3680}),'1h 1m left');
 assert.equal(remaining({position:900}),'15m in');
});
