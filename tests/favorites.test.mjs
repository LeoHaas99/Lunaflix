import test from 'node:test';
import assert from 'node:assert/strict';
import {favoriteCatalog,updateFavorites} from '../app/public/favorites.js';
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
