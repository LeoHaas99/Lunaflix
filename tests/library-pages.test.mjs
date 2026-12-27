import test from 'node:test';
import assert from 'node:assert/strict';
import {libraryPages} from '../app/public/library-pages.js';

test('a director shortcut leaves the report and only the visible page owns the navigation highlight',t=>{
 const elements=new Map();
 function node(){
  const classes=new Set();
  classes.remove=key=>classes.delete(key);
  classes.toggle=(key,on)=>on?classes.add(key):classes.delete(key);
  return {dataset:{},classList:classes,addEventListener(){},
   setAttribute(key,value){this[key]=value;},removeAttribute(key){delete this[key];},
   replaceChildren(child){this.firstChild=child;},querySelector(){return null;}};
 }
 const get=selector=>elements.get(selector);
 for(const id of ['main','#libraryNav','#insights','#insightBody','#insightBack','#insightTitle',
  '#insightKicker','#toolsDialog','#search','#navStats','#openWatchlist','#navDirectors'])elements.set(id,node());
 const home=node(),movies=node(),directors=get('#navDirectors'),stats=get('#navStats');
 const buttons=[home,movies,directors,stats,get('#openWatchlist')];
 get('#libraryNav').querySelectorAll=()=>buttons;
 get('#libraryNav').querySelector=s=>s==='button.active'?home:movies;
 globalThis.document={querySelector:get,createElement:node,addEventListener(){}};
 globalThis.window={scrollY:0,scrollTo(){}};
 globalThis.requestAnimationFrame=()=>{};
 t.after(()=>{delete globalThis.document;delete globalThis.window;delete globalThis.requestAnimationFrame;});
 const page=get('#insights');
 page.hidden=true;
 const pages=libraryPages({library:()=>({profile:{name:'Viewer'}})});
 function selected(expected){
  assert.deepEqual(buttons.filter(b=>b.classList.has('active')),[expected]);
  assert.deepEqual(buttons.filter(b=>b['aria-current']==='page'),[expected]);
 }
 pages.open('Viewing statistics');
 selected(stats);
 assert.equal(pages.leave(),true);
 pages.setCatalogue('movie',true);
 selected(directors);
 assert.ok(page.hidden&&!get('main').classList.has('reading-page'));
 assert.equal(get('#insightBody').firstChild,undefined);
 assert.equal(page.dataset.page,undefined);
 pages.open('Viewing statistics');
 pages.setCatalogue('movie',true);
 selected(stats);
 get('#insightBack').onclick();
 selected(directors);
 pages.setCatalogue('movie',false);
 selected(movies);
});
