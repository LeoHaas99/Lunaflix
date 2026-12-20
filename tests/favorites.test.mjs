import test from 'node:test';
import assert from 'node:assert/strict';
import {favoriteCatalog,favoriteContents,favoriteSections,updateFavorites} from '../app/public/favorites.js';
const name='Alex Director',movie=(shelf,id)=>({name:shelf,shelf,key:'person:'+id});
const catalog=(shelves=[name],credits={film:[movie(name,42)]},collections=[{id:'c1',name}])=>favoriteCatalog(shelves,credits,collections);
const set=(list,entry,starred,targets)=>updateFavorites(list,{type:entry.type,id:entry.id,starred},targets);

test('a director and collection with the same name are separate, idempotent favorites',()=>{
 const targets=catalog(),director=targets.director(name),collection=targets.find('collection','c1');
 assert.equal(director.id,'person:42');let list=set([],director,true,targets);
 assert.equal(set(list,director,true,targets),list);list=set(list,collection,true,targets);
 assert.deepEqual(list,[director,collection]);assert.deepEqual(set(list,director,false),[collection]);
 assert.deepEqual(set(list,collection,false),[director]);assert.deepEqual(set([],director,false),[]);
});
test('collection renames and changes to a confirmed director name keep their shortcut',()=>{
 const initial=catalog(),collection=initial.find('collection','c1'),director=initial.director(name);
 const updated=catalog(['New name'],{film:[movie('New name',42)]},[{id:'c1',name:'Renamed'}]);
 assert.equal(updated.resolve(collection).name,'Renamed');assert.equal(updated.resolve(director).name,'New name');
 assert.equal(updated.resolve(collection).id,'c1');assert.equal(updated.resolve(director).id,'person:42');
 const different=catalog([name],{film:[movie(name,132)]},[{id:'c2',name}]);
 assert.equal(different.resolve(collection),undefined);assert.equal(different.resolve(director),undefined);
});
test('physical director shelves can be starred before matching or while the media drive is offline',()=>{
 const folder=catalog([name],{}).director(name),known=catalog().director(name);
 assert.equal(folder.id,'shelf:'+name);assert.deepEqual(catalog().resolve(folder),known);
 assert.deepEqual(catalog([name],{}).resolve(known),folder);
 assert.deepEqual(set([folder],known,true,catalog()),[folder]);
 const updated=catalog([name.toUpperCase()],{});assert.equal(updated.resolve(folder).name,name.toUpperCase());
 const offline=catalog([],{},[]);assert.equal(offline.resolve(folder),undefined);
 assert.deepEqual(set([folder],folder,false,offline),[]);
});
test('favorites accept only existing targets of supported kinds on add',()=>{
 const targets=catalog();
 for(const change of [null,{}, {type:'actor',id:'a',starred:true},{type:'collection',id:3,starred:true},{type:'director',id:'',starred:false},{type:'director',id:'x',starred:'true'}])
  assert.throws(()=>updateFavorites([],change,targets),TypeError);
 assert.throws(()=>set([],{type:'collection',id:'gone'},true,targets),RangeError);
 assert.throws(()=>set([],{type:'director',id:'person:999'},true,targets),RangeError);
});

const film={kind:'movie',id:'f1',title:'First',year:1999,collections:[name],directors:[name]};
const show={kind:'series',id:'s1',title:'Second',collections:[]};
const extra={...film,id:'f2',title:'Third',collections:[],directors:[]};
const shelves=[catalog().director(name),catalog().find('collection','c1')];
const saves=[...shelves,{type:'title',id:film.id,name:film.title},{type:'title',id:extra.id,name:extra.title}];
const groups=[film,show,extra],collections=[{id:'c1',members:['f1','s1','deleted']}];

test('Favorites keeps shelf members out of the individual saves',()=>{
 const result=favoriteContents(saves,groups,collections);
 assert.deepEqual(result.shelves.map(s=>s.titles),[[film],[film,show]]);
 assert.deepEqual(result.titles,[film,extra]);
 assert.deepEqual(favoriteContents(saves,groups,collections,'movie'),{shelves:[],titles:[film,extra]});
 assert.deepEqual(favoriteContents(saves,groups,collections,'director').titles,[]);
 assert.deepEqual(favoriteContents(saves,groups,collections,'collection').titles,[]);
 assert.deepEqual(favoriteContents(shelves,groups,collections).titles,[]);
 assert.deepEqual(favoriteContents(saves,groups,[{id:'c1',members:[]}]).titles,[film,extra]);
});
test('Movies, shows, directors and collections have separate Favorites rows with no empty headings',()=>{
 const data=favoriteContents([...saves,{type:'title',id:show.id}],groups,collections);
 const rows=favoriteSections(data.titles,data.shelves);
 assert.deepEqual(rows.map(r=>[r.kind,r.items.length]),[['movie',2],['series',1],['director',1],['collection',1]]);
 assert.deepEqual(favoriteSections([],data.shelves).map(s=>s.kind),['director','collection']);
 assert.deepEqual(favoriteSections([],[]),[]);
});
test('Favorites search matches both shelf names and individual members',()=>{
 const filmWithAccent={...film,title:'Nausicaä'};
 const selected=[{type:'title',id:film.id},{type:'collection',id:'c2',name:'Cinéma'}];
 assert.deepEqual(favoriteContents(selected,[filmWithAccent],[],'all','nausicaa').titles,[filmWithAccent]);
 assert.equal(favoriteContents(selected,[filmWithAccent],[],'all','cinema').shelves.length,1);
 const hits=favoriteContents(saves,groups,collections,'all','  SECONd ');
 assert.deepEqual(hits.shelves.map(s=>s.entry),[shelves[1]]);
 assert.deepEqual(hits.titles,[]);
 assert.deepEqual(favoriteContents(saves,groups,collections,'all',name).titles,[film]);
 assert.deepEqual(favoriteContents(saves,groups,collections,'all','absent'),{titles:[],shelves:[]});
});
test('Unavailable favorites stay removable without matching unrelated titles',()=>{
 const entry={...shelves[0],unavailable:true};
 assert.deepEqual(favoriteContents([entry],groups,collections),{shelves:[{entry,titles:[]}],titles:[]});
});
