import test from 'node:test';
import assert from 'node:assert/strict';
import {connectMovieYears,movieYearRows} from '../app/public/movie-years.js';

test('mixed movie rows show the first and last years in browsing order',()=>{
 const years=['1928','1940','1956','1957','1957','1959'];
 assert.deepEqual(movieYearRows(years,6),[
  {start:0,label:'1928 → 1959',mixed:true}
 ]);
 assert.deepEqual(movieYearRows(years.toReversed(),6),[
  {start:0,label:'1959 → 1928',mixed:true}
 ]);
});

test('each physical row starts fresh, including partial, single-year and undated rows',()=>{
 const years=['2023','2023','2023','2023','2021','2021','?'];
 assert.deepEqual(movieYearRows(years,3),[
  {start:0,label:'2023',mixed:false},
  {start:3,label:'2023 → 2021',mixed:true},
  {start:6,label:'?',mixed:false}
 ]);
 assert.deepEqual(movieYearRows(years,5),[
  {start:0,label:'2023 → 2021',mixed:true},
  {start:5,label:'2021 → ?',mixed:true}
 ]);
 assert.deepEqual(movieYearRows([],5),[]);
});

test('the side year stays selected through grid gaps without marking movie cards',t=>{
 const node=()=>({
  children:[],style:{},setAttribute(){},append(child){this.children.push(child);},
  replaceChildren(...children){this.children=children;},
  classList:{toggle(){},add(){this.current=true;},remove(){this.current=false;}}
 });
 const years=['1957','1957','1959','1960'],events={};
 const cards=years.map(()=>({closest(){return this;},dataset:{}}));
 const grid={parentElement:node(),children:cards,offsetWidth:600,closest:()=>null,querySelector:()=>null,
  addEventListener(name,fn){events[name]=fn;}};
 globalThis.document={createElement:node,documentElement:{dataset:{}},activeElement:null};
 globalThis.getComputedStyle=()=>({gridTemplateColumns:'200px 200px 200px'});
 globalThis.ResizeObserver=class {constructor(draw){this.observe=draw;}disconnect(){}};
 t.after(()=>{delete globalThis.document;delete globalThis.getComputedStyle;delete globalThis.ResizeObserver;});
 connectMovieYears(grid)(years.map(year=>({year})));
 const [first,second]=grid.parentElement.children[0].children;
 const value=()=>first.children[0].textContent;
 events.pointerover({target:cards[0]});
 events.pointermove({target:grid});
 assert.equal(value(),'1957');
 assert.equal(first.classList.current,true);
 events.pointermove({target:cards[1]});
 events.pointerover({target:grid});
 assert.equal(value(),'1957');
 events.pointermove({target:cards[2]});
 assert.equal(value(),'1959');
 assert.ok(cards.every(card=>!Object.hasOwn(card.dataset,'yearStart')));
 events.pointerleave();
 assert.equal(value(),'1957 → 1959');
 events.focusin({target:cards[2]});
 events.focusout({relatedTarget:cards[3]});
 assert.equal(value(),'1957 → 1959');
 assert.equal(second.classList.current,true);
 document.documentElement.dataset.remote='on';
 events.pointerover({type:'pointerover',target:cards[0]});
 assert.equal(second.classList.current,true);
 events.pointermove({type:'pointermove',target:cards[0],movementX:0,movementY:0});
 assert.equal(value(),'1957');
});
