import test from 'node:test';
import assert from 'node:assert/strict';
import {browseView,readBrowseDefaults,updateBrowseDefaults} from '../app/public/browse-defaults.js';

test('each browsing view has its own draft, temporary filters and reset target',async t=>{
 const nodes=new Map(),node=()=>({value:'',checked:false,hidden:false,addEventListener(){},setAttribute(){}});
 const get=s=>{if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);};
 const fields=[node(),node(),node(),node()];
 for(const [i,key] of ['section','status','sort','showSingleMovieDirectors'].entries())fields[key]=fields[i];
 get('#browseDefaultsForm').elements=fields;
 globalThis.document={querySelector:get,querySelectorAll:()=>[],addEventListener(){}};
 globalThis.ResizeObserver=class {observe(){}};
 t.after(()=>{delete globalThis.document;delete globalThis.ResizeObserver;});
 const {connectBrowse}=await import('../app/public/browse.js');
 let stored={status:'',sort:'newest',showSingleMovieDirectors:true};
 const initial=readBrowseDefaults(stored),control=connectBrowse(()=>{},async(route,body)=>{
  assert.equal(route,'browse-defaults');stored=updateBrowseDefaults(stored,body);return readBrowseDefaults(stored);
 });
 const live=()=>[get('#status').value,get('#sort').value];
 const edit=key=>{fields.section.value=key;fields.section.onchange();};
 control.load('p',initial);control.enter(browseView('movie','movies'));assert.deepEqual(live(),['','newest']);
 control.open();assert.equal(fields.section.value,'titles');assert.ok(get('#browseDirectorOption').hidden);
 fields.status.value='watched';fields.sort.value='oldest';edit('directors');assert.equal(get('#browseDirectorOption').hidden,false);
 fields.sort.value='title';fields.showSingleMovieDirectors.checked=false;edit('series');fields.status.value='unwatched';edit('collections');
 fields.status.value='watched';fields.sort.value='title';edit('titles');
 assert.deepEqual([fields.status.value,fields.sort.value],['watched','oldest']);
 control.load('p',initial);await get('#browseDefaultsForm').onsubmit({preventDefault(){}});
 assert.deepEqual(live(),['watched','oldest']);assert.equal(get('#singleMovieDirectors').checked,false);
 control.enter(browseView('movie','folders'));assert.deepEqual(live(),['','title']);
 get('#sort').value='newest';control.enter('directors');control.load('p',readBrowseDefaults(stored));assert.deepEqual(live(),['','newest']);
 get('#clearFilters').onclick();assert.deepEqual(live(),['','title']);
 control.enter(browseView('series'));assert.deepEqual(live(),['unwatched','newest']);
 control.enter(browseView('collections'));assert.deepEqual(live(),['watched','title']);
 control.open();edit('titles');fields.sort.value='newest';control.open();assert.equal(fields.section.value,'collections');
 edit('titles');assert.equal(fields.sort.value,'oldest','closing and reopening discards unsaved changes');
 assert.equal(browseView('home'),null);
 control.load('different profile',readBrowseDefaults());assert.deepEqual(live(),['unwatched','oldest']);
});
