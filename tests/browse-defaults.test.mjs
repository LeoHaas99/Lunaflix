import test from 'node:test';
import assert from 'node:assert/strict';
import {browseView,collectionDiscoveryDefaults,readBrowseDefaults,updateBrowseDefaults} from '../app/public/browse-defaults.js';

test('each browsing view has its own draft, temporary filters and reset target',async t=>{
 const nodes=new Map(),node=()=>({querySelectorAll:()=>[],value:'',checked:false,hidden:false,addEventListener(){},setAttribute(){}});
 const get=s=>{if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);};
 const keys=['continueKind','continueSort','section','status','sort','directorSort','splitCollectionSeasons','showSingleMovieDirectors','showMissingDirectorMovies','directorDiscoveryScope','hideUnreleasedDirectorMovies','showMissingCollectionMovies','collectionDiscoveryScope','hideUnreleasedCollectionMovies','showMissingCollectionTV','collectionTVScope'];
 const fields=keys.map(node);for(const [i,key] of keys.entries())fields[key]=fields[i];
 get('#browseDefaultsForm').elements=fields;
 const kinds=['all','movie','series'].map(value=>({value,setAttribute(key,state){this[key]=state;}}));
 const statusTabs=['','watched','unwatched'].map(status=>({dataset:{status},setAttribute(key,state){this[key]=state;}}));
 const drawerTabs=statusTabs.map(button=>({...button}));
 globalThis.document={querySelector:get,querySelectorAll:s=>s==='#continueKind button'?kinds:s==='[data-status]'?[...statusTabs,...drawerTabs]:[],addEventListener(){}};
 globalThis.ResizeObserver=class {observe(){}};
 globalThis.window=new EventTarget();
 t.after(()=>{delete globalThis.document;delete globalThis.ResizeObserver;delete globalThis.window;});
 const {connectBrowse}=await import('../app/public/browse.js');
 let stored={status:'',sort:'newest',showSingleMovieDirectors:true,splitSeriesSeasons:true,showMissingSeriesSeasons:true};
 const initial=readBrowseDefaults(stored),control=connectBrowse(()=>{},async(route,body)=>{
  assert.equal(route,'browse-defaults');stored=updateBrowseDefaults(stored,body);return readBrowseDefaults(stored);
 });
 const live=()=>[get('#status').value,get('#sort').value];
 const edit=key=>{fields.section.value=key;fields.section.onchange();};
 control.load('p',initial);control.enter(browseView('movie','movies'));assert.deepEqual(live(),['','newest']);
 drawerTabs[1].onclick();get('#filterSort').value='title';get('#filterSort').onchange();
 assert.deepEqual(live(),['watched','title']);assert.equal(statusTabs[1]['aria-pressed'],'true');
 statusTabs[2].onclick();assert.equal(drawerTabs[2]['aria-pressed'],'true');
 get('#clearFilters').onclick();assert.deepEqual(live(),['','newest']);assert.equal(drawerTabs[0]['aria-pressed'],'true');
 control.open();assert.equal(fields.section.value,'titles');assert.ok(get('#browseDirectorOption').hidden);
 fields.status.value='watched';fields.sort.value='oldest';edit('directors');assert.equal(get('#browseDirectorOption').hidden,false);
 assert.equal(fields.showMissingDirectorMovies.checked,false);assert.equal(fields.directorDiscoveryScope.value,'features');
 assert.equal(fields.hideUnreleasedDirectorMovies.checked,true);fields.hideUnreleasedDirectorMovies.checked=false;
 assert.equal(get('#defaultDiscoveryOptions').hidden,true);fields.showMissingDirectorMovies.checked=true;fields.showMissingDirectorMovies.onchange();
 assert.equal(get('#defaultDiscoveryOptions').hidden,false);fields.directorDiscoveryScope.value='all';
 fields.sort.value='title';fields.showSingleMovieDirectors.checked=false;edit('series');fields.status.value='unwatched';fields.sort.value='oldest';fields.sort.onchange();
 assert.equal(get('#defaultSplitSeasonsField').hidden,true,'the TV Shows defaults have no split option, even with the old preferences enabled');edit('collections');
 assert.equal(get('#browseCollectionOption').hidden,false);assert.equal(fields.showMissingCollectionMovies.checked,true);
 assert.equal(fields.splitCollectionSeasons.checked,false);fields.sort.value='oldest';fields.sort.onchange();assert.equal(get('#defaultSplitSeasonsField').hidden,false);fields.splitCollectionSeasons.checked=true;
 assert.equal(fields.showMissingCollectionTV.checked,false);assert.equal(fields.collectionTVScope.value,'scripted');
 fields.showMissingCollectionMovies.checked=false;fields.showMissingCollectionMovies.onchange();assert.equal(get('#defaultCollectionDiscoveryOptions').hidden,true);
 fields.collectionDiscoveryScope.value='features';fields.showMissingCollectionTV.checked=true;fields.collectionTVScope.value='noTalk';
 fields.status.value='watched';fields.sort.value='title';edit('titles');
 assert.deepEqual([fields.status.value,fields.sort.value],['watched','oldest']);
 control.load('p',initial);await get('#browseDefaultsForm').onsubmit({preventDefault(){}});
 assert.deepEqual(live(),['watched','oldest']);assert.equal(get('#singleMovieDirectors').checked,false);
 control.enter(browseView('movie','folders'));assert.deepEqual(live(),['','title']);
 assert.equal(get('#missingDirectorMovies').checked,true);get('#missingDirectorMovies').checked=false;
 assert.equal(get('#directorDiscoveryScope').value,'all');get('#directorDiscoveryScope').value='features';
 assert.equal(get('#hideUnreleasedDirectorMovies').checked,false);get('#hideUnreleasedDirectorMovies').checked=true;
 get('#sort').value='newest';control.enter('directors');control.load('p',readBrowseDefaults(stored));assert.deepEqual(live(),['','newest']);
 get('#clearFilters').onclick();assert.deepEqual(live(),['','title']);
 assert.equal(get('#directorDiscoveryScope').value,'all');assert.equal(get('#hideUnreleasedDirectorMovies').checked,false);
 assert.equal(get('#missingDirectorMovies').checked,true);
 control.enter(browseView('series'));assert.deepEqual(live(),['unwatched','oldest']);assert.equal(get('#splitCollectionSeasons').checked,false,'TV Shows stays unsplit regardless of legacy settings');
 get('#clearFilters').onclick();assert.equal(get('#splitCollectionSeasons').checked,false);
 control.enter(browseView('collections'));assert.deepEqual(live(),['watched','title']);assert.equal(get('#splitCollectionSeasons').checked,true);
 assert.equal(get('#missingCollectionMovies').checked,false);assert.equal(get('#collectionDiscoveryScope').value,'features');
 assert.deepEqual(control.collectionTV,{enabled:true,scope:'noTalk'});assert.deepEqual(control.collectionDiscovery.tv,control.collectionTV);
 get('#showCollectionTV').checked=false;get('#collectionTVScope').value='all';
 control.enter('collections');control.load('p',readBrowseDefaults(stored));assert.deepEqual(control.collectionTV,{enabled:false,scope:'all'});
 control.open();assert.equal(fields.showMissingCollectionTV.checked,true);assert.equal(fields.collectionTVScope.value,'noTalk');
 fields.collectionDiscoveryScope.value='all';await get('#browseDefaultsForm').onsubmit({preventDefault(){}});
 assert.deepEqual(control.collectionTV,{enabled:false,scope:'all'},'saving an unrelated option preserves the temporary view');
 get('#clearFilters').onclick();assert.deepEqual(control.collectionTV,{enabled:true,scope:'noTalk'});
 get('#collectionTVScope').value='scripted';control.enter('series');control.enter('collections');assert.deepEqual(control.collectionTV,{enabled:true,scope:'noTalk'});
 control.open();edit('titles');fields.sort.value='newest';control.open();assert.equal(fields.section.value,'collections');
 edit('titles');assert.equal(fields.sort.value,'oldest','closing and reopening discards unsaved changes');
 control.enter('favorites');control.open();assert.equal(fields.section.value,'titles');
 assert.deepEqual(live(),['','title']);
 control.restoreFilters({status:'watched',order:'newest'});assert.deepEqual(live(),['watched','newest']);
 control.enter('titles');assert.deepEqual(live(),['watched','oldest']);
 control.enter(browseView('home'));control.open();assert.equal(fields.section.value,'home');
 const home=()=>{
  assert.deepEqual(kinds.filter(b=>b['aria-pressed']==='true').map(b=>b.value),[control.continueKind]);
  return [control.continueKind,get('#continueSort').value];
 };
 assert.deepEqual(home(),['all','recent']);
 fields.continueKind.value='series';fields.continueSort.value='remaining';edit('titles');edit('home');
 await get('#browseDefaultsForm').onsubmit({preventDefault(){}});
 assert.deepEqual(home(),['series','remaining']);
 kinds[0].onclick();assert.deepEqual(home(),['all','remaining']);
 kinds[2].onclick();assert.deepEqual(home(),['series','remaining']);
 kinds[1].onclick();control.load('p',initial);assert.deepEqual(home(),['movie','remaining']);
 control.enter('series');control.enter(null);assert.deepEqual(home(),['series','remaining']);
 const artwork=[get('#featureImage'),get('#featurePoster')];
 for(const img of artwork)Object.assign(img,{
  src:'previous-viewer.jpg',removeAttribute(key){delete this[key];},
  parentElement:{querySelector:selector=>selector==='.previous-still'?{remove(){img.stillRemoved=true;}}:null}
 });
 get('#missingCovers').checked=true;
 control.load('p',initial);
 assert.ok(artwork.every(img=>img.src&&!img.hidden));
 control.load('different profile',readBrowseDefaults());assert.deepEqual(live(),['unwatched','oldest']);assert.deepEqual(control.collectionTV,{enabled:false,scope:'scripted'});
 assert.ok(artwork.every(img=>img.stillRemoved&&img.hidden&&!img.src));
 assert.equal(get('#missingCovers').checked,false);
 assert.deepEqual(home(),['all','recent']);
 assert.equal(get('#missingDirectorMovies').checked,false);assert.equal(get('#splitCollectionSeasons').checked,false);
 assert.equal(get('#directorDiscoveryScope').value,'features');assert.equal(get('#hideUnreleasedDirectorMovies').checked,true);
 control.enter('directors',true);control.open();
 assert.equal(get('#sort').value,'name');
 assert.equal(get('#directorOrderField').hidden,false);
 fields.directorSort.value='mostMovies';fields.sort.value='random';
 edit('series');fields.sort.value='random';edit('directors');
 assert.equal(fields.directorSort.value,'mostMovies');
 await get('#browseDefaultsForm').onsubmit({preventDefault(){}});
 assert.equal(get('#sort').value,'mostMovies');
 get('#filterSort').value='random';get('#filterSort').onchange();
 assert.equal(get('#sort').value,'random');
 const directors=[['A'],['B'],['C'],['D']],totals=new Map();
 const shuffled=control.sortDirectors(directors,totals);
 control.enter('directors');
 assert.equal(get('#sort').value,'random');
 get('#sort').value='longest';get('#sort').onchange();
 control.enter('directors',true);
 assert.deepEqual(control.sortDirectors(directors,totals),shuffled);
 assert.equal(get('#sort').value,'random');
 control.enter('directors');assert.equal(get('#sort').value,'longest');
 control.enter('series');assert.equal(get('#sort').value,'random');
 control.enter('directors',true);assert.equal(get('#sort').value,'mostMovies');
 control.enter('directors');assert.equal(get('#sort').value,'random');
});

for(const [titles,directors] of [['shortest','longest'],['lastAdded','firstAdded']])
test(`${titles} and ${directors} defaults are available only for movie grids and director shelves`,()=>{
 const views={titles:{status:'',sort:titles},directors:{status:'watched',sort:directors}};
 const saved=readBrowseDefaults(updateBrowseDefaults(null,{views}));
 assert.deepEqual(saved.views.titles,views.titles);
 assert.deepEqual(saved.views.directors,views.directors);
 for(const key of ['series','collections']){
  assert.equal(saved.views[key].sort,'oldest');
  assert.throws(()=>updateBrowseDefaults(saved,{views:{[key]:views.titles}}));
 }
});

test('collection TV defaults are optional on older clients and validate both preferences',()=>{
 const options={showMissing:false,scope:'features',hideUnreleased:true},tv={enabled:true,scope:'noTalk'};
 assert.deepEqual(collectionDiscoveryDefaults(options).tv,{enabled:false,scope:'scripted'});
 const saved=updateBrowseDefaults(null,{views:{},collectionDiscovery:{...options,tv}});
 for(const patch of [{views:{}},{views:{},collectionDiscovery:{...options,showMissing:true}},{status:'',sort:'title'}])
  assert.deepEqual(readBrowseDefaults(updateBrowseDefaults(saved,patch)).collectionDiscovery.tv,tv);
 for(const bad of [null,{},false,{enabled:1,scope:'all'},{enabled:false,scope:'unknown'}])
  assert.throws(()=>updateBrowseDefaults(saved,{views:{},collectionDiscovery:{...options,tv:bad}}),/missing TV shows/);
 assert.deepEqual(readBrowseDefaults(saved).collectionDiscovery,{...options,tv});
});
