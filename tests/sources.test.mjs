import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ImportSources} from '../app/sources.mjs';
test('mixed folder and file selections recurse, deduplicate and ignore unrelated files',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lunaflix-picker-'));
 try{
  await fs.mkdir(path.join(root,'Subtitles','Nested'),{recursive:true});
  await fs.writeFile(path.join(root,'Movie.mkv'),'video');
  await fs.writeFile(path.join(root,'Loose.en.srt'),'sub');
  await fs.writeFile(path.join(root,'Subtitles','Nested','Movie.de.srt'),'sub');
  await fs.writeFile(path.join(root,'Subtitles','readme.txt'),'ignored');
  const picker=new ImportSources(),listing=await picker.browse(root);
  const ids=listing.entries.map(e=>e.id);
  const files=await picker.select(ids);
  assert.equal(files.length,3);assert.ok(files.some(f=>f.webkitRelativePath==='Subtitles/Nested/Movie.de.srt'));
  assert.equal((await picker.select([listing.id,...ids])).length,3);
  const movie=files.find(f=>f.name==='Movie.mkv');assert.equal((await picker.source(movie.sourceId)).size,5);
  await assert.rejects(picker.select(['invented']),/expired/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
