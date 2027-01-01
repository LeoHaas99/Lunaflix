import test from 'node:test';
import assert from 'node:assert/strict';
import {movieYearRows} from '../app/public/movie-years.js';

test('mixed movie rows mark each year once and keep the first and last years in browsing order',()=>{
 const years=['1928','1940','1956','1957','1957','1959'];
 assert.deepEqual(movieYearRows(years,6),[
  {start:0,label:'1928 → 1959',changes:[0,1,2,3,5]}
 ]);
 assert.deepEqual(movieYearRows(years.toReversed(),6),[
  {start:0,label:'1959 → 1928',changes:[0,1,3,4,5]}
 ]);
});

test('each physical row starts fresh, including partial, single-year and undated rows',()=>{
 const years=['2023','2023','2023','2023','2021','2021','?'];
 assert.deepEqual(movieYearRows(years,3),[
  {start:0,label:'2023',changes:[]},
  {start:3,label:'2023 → 2021',changes:[3,4]},
  {start:6,label:'?',changes:[]}
 ]);
 assert.deepEqual(movieYearRows(years,5),[
  {start:0,label:'2023 → 2021',changes:[0,4]},
  {start:5,label:'2021 → ?',changes:[5,6]}
 ]);
 assert.deepEqual(movieYearRows([],5),[]);
});
