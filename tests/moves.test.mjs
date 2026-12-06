import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {moveMovies} from '../app/moves.mjs';
import {continueFor} from '../app/public/continue.js';
test('moves movies and named subtitles, preserves unrelated files and refuses collisions',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-move-'));
 try{await fs.writeFile(path.join(root,'(2000) Film.mkv'),'movie');await fs.writeFile(path.join(root,'(2000) Film.en.srt'),'subtitle');await fs.writeFile(path.join(root,'other.srt'),'unrelated');
 const files=[{path:path.join(root,'(2000) Film.mkv')}];await moveMovies(root,files,'Director');
 assert.equal(await fs.readFile(path.join(root,'Director','(2000) Film.en.srt'),'utf8'),'subtitle');assert.equal(await fs.readFile(path.join(root,'other.srt'),'utf8'),'unrelated');
 await assert.rejects(fs.access(files[0].path));await fs.writeFile(files[0].path,'conflict');
 await assert.rejects(moveMovies(root,[{path:path.join(root,'Director','(2000) Film.mkv')}],''),/already contains/);
 assert.equal(await fs.readFile(files[0].path,'utf8'),'conflict');
 await assert.rejects(moveMovies(root,files,'../escape'));
 await fs.unlink(files[0].path);await moveMovies(root,[{path:path.join(root,'Director','(2000) Film.mkv')}],'');assert.equal(await fs.readFile(files[0].path,'utf8'),'movie');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('continue watching advances completed episodes across seasons, not reset or final episodes',()=>{
 const files=[{id:'a',season:1,episode:1},{id:'b',season:1,episode:2},{id:'c',season:2,episode:1}],group={kind:'series',files};
 let positions={a:{rank:0,position:1790,duration:1800}};
 assert.equal(continueFor(group,positions).file.id,'b');assert.equal(continueFor(group,positions).nextUp,true);
 positions.b={rank:-1,position:1790,duration:1800};assert.equal(continueFor(group,positions).file.id,'c');
 positions.c={rank:-2,position:1790,duration:1800};assert.equal(continueFor(group,positions),undefined);
 positions.c.position=0;assert.equal(continueFor(group,positions),undefined);
 positions.c={rank:-2,position:500,duration:1800,inProgress:true};assert.equal(continueFor(group,positions).file.id,'c');
});
