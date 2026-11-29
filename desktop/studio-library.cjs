'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {cameraCode} = require('./viewer.cjs');

const DEMO = {id: 'SIM-001', label: 'กล้องจราจรจำลอง', synthetic: true};
const DEFAULT_CAMERA = {id: 'CC-003', label: 'สี่แยกเพนียดช้าง', synthetic: false};
const ID_PATTERN = /^([A-Z]{1,8}-?\d{1,5})_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z_[a-f0-9]{8}$/;

async function loadCameras(configPath) {
  const entries = configPath ? JSON.parse((await fs.readFile(configPath, 'utf8')).replace(/^\uFEFF/, '')) : [DEFAULT_CAMERA];
  if (!Array.isArray(entries) || entries.length > 100) throw new Error('ไฟล์กล้องต้องเป็นรายการไม่เกิน 100 จุด');
  const seen = new Set([DEMO.id]);
  return [DEMO, ...entries.map(entry => {
    if (typeof entry?.id !== 'string' || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 120) {
      throw new Error('ระบุ id และ label ให้กล้องแต่ละจุด');
    }
    const id = cameraCode(entry.id);
    if (seen.has(id)) throw new Error(`รหัสกล้องซ้ำหรือสงวนไว้: ${id}`);
    seen.add(id);
    return {id, label: entry.label.trim(), synthetic: false};
  })];
}

// Adds cameras found on the official list after the configured ones. Invalid or duplicate rows are dropped.
function mergeCameras(base, found) {
  const seen = new Set(base.map(camera => camera.id));
  const extra = [];
  for (const entry of Array.isArray(found) ? found : []) {
    let id;
    try { id = cameraCode(String(entry?.id ?? '')); } catch { continue; }
    const label = typeof entry.label === 'string' ? entry.label.trim().slice(0, 120) : '';
    if (seen.has(id) || !label) continue;
    seen.add(id);
    extra.push({id, label, synthetic: false, online: entry.online !== false});
  }
  extra.sort((a, b) => a.id.localeCompare(b.id, 'en', {numeric: true}));
  return [...base, ...extra];
}

async function artifact(root, id, synthetic) {
  const identity = typeof id === 'string' && ID_PATTERN.exec(id);
  if (!identity) return null;
  try {
    const dir = path.join(root, id);
    if (!(await fs.lstat(dir)).isDirectory()) return null;
    const description = path.join(dir, 'metadata.json');
    const descStat = await fs.lstat(description);
    if (!descStat.isFile() || descStat.size > 4096) return null;
    const meta = JSON.parse(await fs.readFile(description, 'utf8'));
    if (!meta || !['photo', 'video'].includes(meta.kind)) return null;
    // Clips recorded before the MP4 change are WebM, and stay in the library.
    const filename = meta.kind === 'photo' ? 'frame.png' : ['clip.mp4', 'clip.webm'].find(name => name === meta.filename);
    if (typeof filename !== 'string' || meta.filename !== filename || meta.camera_id !== identity[1] ||
        Boolean(meta.synthetic) !== synthetic || !Number.isFinite(Date.parse(meta.started_at_utc))) return null;
    const fullPath = path.join(dir, filename);
    const stat = await fs.lstat(fullPath);
    if (!stat.isFile() || stat.size !== meta.bytes || stat.size === 0) return null;
    const selected = meta.kind === 'video' && await fs.lstat(path.join(dir, '.selected')).then(stat => stat.isFile(), error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    return {fullPath, id, camera: meta.camera_id, kind: meta.kind, synthetic, time: meta.started_at_utc, selected};
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function library(roots) {
  const records = await Promise.all(roots.map(async ({root, synthetic}) => {
    const names = await fs.readdir(root).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const valid = [];
    for (const id of names) {
      const record = await artifact(root, id, synthetic);
      if (record) valid.push(record);
    }
    return valid;
  }));
  return records.flat().sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || a.id.localeCompare(b.id));
}

async function selectClip(root, id, synthetic, selected) {
  if (typeof selected !== 'boolean') return false;
  const record = await artifact(root, id, synthetic);
  if (record?.kind !== 'video') return false;
  const marker = path.join(path.dirname(record.fullPath), '.selected');
  if (selected) {
    await fs.writeFile(marker, '', {flag: 'wx'}).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  } else {
    await fs.rm(marker, {force: true});
  }
  return true;
}

module.exports = {mergeCameras, loadCameras, artifact, library, selectClip};
