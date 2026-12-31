import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {verifiedTransfer} from '../app/downloads.mjs';
import {importNotifier} from '../app/import-notices.mjs';

async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'verified-import-'));
  t.after(() => fs.rm(parent, {force:true, recursive:true}));
  const root = path.join(parent, 'Downloads'), notices = path.join(parent, 'Notices');
  await fs.mkdir(root);
  await fs.mkdir(notices);
  const source = path.join(root, 'Original.MKV'), target = path.join(parent, 'Renamed.mkv');
  await fs.writeFile(source, 'video data');
  return {parent, root, notices, source, target};
}

test('local notice needs opt-in and contains only the source key and timestamps', async t => {
  const {root, source, target, notices} = await fixture(t);
  const notify = importNotifier(notices, 0);
  const snapshot = await fs.lstat(source);
  await notify(source, snapshot);
  assert.deepEqual(await fs.readdir(notices), []);
  await fs.writeFile(path.join(notices, 'enabled'), '');
  await verifiedTransfer(source, target, root, {notify});
  const files = (await fs.readdir(notices)).filter(name => name.endsWith('.ready'));
  assert.equal(files.length, 1);
  const [key, changed, verified] = files[0].split('.');
  assert.equal(key, createHash('sha256').update(source.toLowerCase() + '\n10').digest('hex'));
  assert.equal(Number(changed), Math.floor(snapshot.ctimeMs));
  assert.ok(Number(verified) >= Number(changed));
  assert.equal((await fs.stat(path.join(notices, files[0]))).size, 0);
});

test('verified inbox video notifies before cleanup and rechecks for a changed source', async t => {
  const {root, parent, source, target} = await fixture(t);
  const copy = path.join(parent,'inbox.mkv');
  await fs.copyFile(source, copy);
  const snapshot = await fs.lstat(source), staged = {path:copy, st:await fs.lstat(copy)};
  let seen;
  const result = await verifiedTransfer(source, target, root, {snapshot, staged, notify:async file => {
    seen = [file, await fs.readFile(target,'utf8'), await fs.readFile(source,'utf8')];
    await fs.writeFile(source, 'newer download');
  }});
  assert.deepEqual(seen, [source,'video data','video data']);
  assert.match(result.warning,/source changed/);
  assert.equal(await fs.readFile(source, 'utf8'), 'newer download');
  assert.equal(await fs.readFile(target, 'utf8'), 'video data');
});

test('no notification on failed import, changed inbox copy or subtitle', async t => {
  const {root, source, target, parent} = await fixture(t);
  let calls = 0;
  const notify = async () => { calls++; };
  const subtitle = path.join(root,'track.srt'), dest = path.join(parent,'track.srt');
  await fs.writeFile(subtitle,'track');
  await verifiedTransfer(subtitle, dest, root, {notify});
  await assert.rejects(verifiedTransfer(source, dest, root, {notify}), /already exists/);
  const staged = {path:dest, st:await fs.lstat(dest)};
  await assert.rejects(verifiedTransfer(source, target, root, {staged, snapshot:await fs.lstat(source), notify}), /inbox copy changed/);
  assert.equal(calls, 0);
  assert.equal(await fs.readFile(source, 'utf8'), 'video data');
});

test('a failed notifier cannot roll back a verified transfer', async t => {
  const {root, source, target} = await fixture(t);
  const result = await verifiedTransfer(source, target, root, {notify:async () => {throw Error('unavailable');}});
  assert.equal(result.ok, true);
  assert.match(result.warning,/could not be notified/);
  assert.equal(await fs.readFile(target,'utf8'), 'video data');
});

test('a changed destination during handoff preserves the download and the new occupant', async t => {
  const {root, source, target} = await fixture(t);
  const notify = async () => {
    await fs.unlink(target);
    await fs.writeFile(target, 'unrelated new file');
  };
  await assert.rejects(verifiedTransfer(source, target, root, {notify}), /library file changed/);
  assert.equal(await fs.readFile(source,'utf8'), 'video data');
  assert.equal(await fs.readFile(target,'utf8'), 'unrelated new file');
});
