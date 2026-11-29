'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {loadCameras, artifact, library, selectClip} = require('./studio-library.cjs');

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-library-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  return root;
}

test('the Studio has one default real camera and reserves SIM-001 in custom camera lists', async t => {
  assert.deepEqual((await loadCameras()).map(camera => camera.id), ['SIM-001', 'CC-003']);
  const config = path.join(await temp(t), 'cameras.json');
  await fs.writeFile(config, '\uFEFF' + JSON.stringify([{id: 'cc-044', label: 'Authorized camera'}]));
  assert.deepEqual((await loadCameras(config)).map(camera => camera.id), ['SIM-001', 'CC-044']);
  await fs.writeFile(config, JSON.stringify([{id: 'sim-001', label: 'not a demo'}]));
  await assert.rejects(loadCameras(config));
});

test('the library ignores invalid entries and keeps genuine and synthetic roots separate', async t => {
  const root = await temp(t);
  const good = 'SIM-001_2026-11-29T00-00-00-100Z_00000001';
  const bad = 'SIM-001_2026-11-29T00-00-00-200Z_00000002';
  for (const id of [good, bad]) await fs.mkdir(path.join(root, id));
  await fs.writeFile(path.join(root, good, 'frame.png'), 'fixture');
  await fs.writeFile(path.join(root, good, 'metadata.json'), JSON.stringify({kind: 'photo', filename: 'frame.png',
    camera_id: 'SIM-001', synthetic: true, bytes: 7, started_at_utc: '2026-11-29T00:00:00.100Z'}));
  await fs.writeFile(path.join(root, bad, 'metadata.json'), 'null');
  assert.deepEqual((await library([{root, synthetic: true}])).map(item => item.id), [good]);
  assert.deepEqual(await library([{root, synthetic: false}]), []);
  assert.equal(await artifact(root, '../anything', true), null);
  assert.equal(await selectClip(root, good, true, true), false);
});

test('old clips remain discoverable and selection does not change media or metadata', async t => {
  const root = await temp(t);
  const day = '2026-11-29';
  for (let i = 0; i < 13; i++) {
    const seconds = String(i).padStart(2, '0');
    const id = `SIM-001_${day}T00-00-${seconds}-000Z_00000000`;
    const dir = path.join(root, id);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'clip.webm'), 'fixture');
    await fs.writeFile(path.join(dir, 'metadata.json'), JSON.stringify({kind: 'video', filename: 'clip.webm',
      camera_id: 'SIM-001', synthetic: true, bytes: 7, started_at_utc: `${day}T00:00:${seconds}.000Z`}));
  }
  const roots = [{root, synthetic: true}];
  const records = await library(roots);
  assert.equal(records.length, 13);
  const oldest = records.at(-1);
  assert.equal(oldest.time, `${day}T00:00:00.000Z`);
  const metadata = path.join(path.dirname(oldest.fullPath), 'metadata.json');
  const before = await fs.readFile(metadata, 'utf8');
  assert.equal(await selectClip(root, oldest.id, true, true), true);
  assert.equal(await selectClip(root, oldest.id, true, true), true);
  assert.deepEqual((await library(roots)).filter(item => item.selected).map(item => item.id), [oldest.id]);
  assert.equal(await fs.readFile(oldest.fullPath, 'utf8'), 'fixture');
  assert.equal(await fs.readFile(metadata, 'utf8'), before);
  assert.equal(await selectClip(root, oldest.id, true, false), true);
  assert.equal(await selectClip(root, oldest.id, true, false), true);
  assert.equal((await library(roots)).some(item => item.selected), false);
});

test('cameras found on the official list are added once, sorted, and invalid rows are dropped', () => {
  const {mergeCameras} = require('./studio-library.cjs');
  const base = [{id: 'SIM-001', label: 'x', synthetic: true}, {id: 'CC-003', label: 'เพนียดช้าง', synthetic: false}];
  const merged = mergeCameras(base, [
    {id: 'CC-010', label: 'ก', online: true}, {id: 'cc-003', label: 'ซ้ำ'}, {id: 'CC-002', label: 'ข', online: false},
    {id: 'bad id', label: 'x'}, {id: 'CC-004', label: ''}, null, {id: 'SIM-001', label: 'ชนกับจำลอง'},
  ]);
  assert.deepEqual(merged.map(camera => camera.id), ['SIM-001', 'CC-003', 'CC-002', 'CC-010']);
  assert.equal(merged[2].online, false);
  assert.equal(merged.every(camera => camera.synthetic === false || camera.id === 'SIM-001'), true);
  assert.deepEqual(mergeCameras(base, 'nope'), base);
});

test('MP4 and WebM clips both appear, and a clip named for another container does not', async t => {
  const root = await temp(t);
  const write = async (name, filename, kind = 'video') => {
    const id = `SIM-001_2026-11-29T00-00-${name}-000Z_00000000`;
    const dir = path.join(root, id);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, filename), 'fixture');
    await fs.writeFile(path.join(dir, 'metadata.json'), JSON.stringify({kind, filename, camera_id: 'SIM-001',
      synthetic: true, bytes: 7, started_at_utc: `2026-11-29T00:00:${name}.000Z`}));
    return id;
  };
  const mp4 = await write('01', 'clip.mp4');
  const webm = await write('02', 'clip.webm');
  await write('03', 'clip.mkv');
  const ids = (await library([{root, synthetic: true}])).map(item => item.id).sort();
  assert.deepEqual(ids, [mp4, webm].sort());
});
