'use strict';

const byId = id => document.getElementById(id);
const form = byId('run-form');
const search = byId('search');
const list = byId('cameras');
const liveVideo = byId('live-video');
const liveToggle = byId('live-toggle');
const liveMessage = byId('live-message');
let liveSession = null;
const colors = {online: '#087f69', offline: '#c06430', unknown: '#687d89'};
const states = {online: 'ออนไลน์', offline: 'ออฟไลน์', unknown: 'ไม่ทราบสถานะ'};
let cameras = [], selected = null, limit = 70, stale = false;
let map, mapLayer;
const markers = new Map();

if (window.L) {
  map = L.map('map', {preferCanvas: true, scrollWheelZoom: false}).setView([12.939, 100.878], 12);
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  tiles.on('tileerror', () => { byId('no-map').hidden = false; });
  tiles.on('tileload', () => { byId('no-map').hidden = true; });
  tiles.addTo(map);
  mapLayer = L.layerGroup().addTo(map);
} else {
  byId('no-map').hidden = false;
}

async function fetchJSON(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `ขอข้อมูลไม่สำเร็จ (${response.status})`);
  return data;
}

async function loadCameras() {
  byId('camera-count').textContent = 'กำลังโหลดรายการ…';
  byId('reload').hidden = true;
  try {
    const result = await fetchJSON('/api/cameras');
    cameras = result.items;
    stale = result.stale;
    byId('reload').hidden = !stale;
    renderCameras();
  } catch (error) {
    byId('camera-count').textContent = error.message;
    byId('reload').hidden = false;
  }
}

function selectCamera(camera, move) {
  selected = camera;
  if (move && camera.lat != null && map) map.setView([camera.lat, camera.lng], Math.max(map.getZoom(), 16));
  byId('camera-id').value = camera.name;
  const descriptor = `${camera.name} · ${camera.location || camera.district || 'ไม่ระบุสถานที่'} · ${states[camera.state]}`;
  byId('map-selected').textContent = descriptor;
  byId('live-camera-code').value = camera.name;
  byId('copy-feedback').textContent = '';
  byId('live-handoff').hidden = camera.live_ready === true;
  byId('inline-player').hidden = camera.live_ready !== true;
  byId('live-title').textContent = `ภาพสด · ${camera.name}`;
  if (camera.live_ready) startLive(camera);
  else stopLive();
  byId('selected-camera').textContent = `จากแผนที่: ${descriptor} — ถ้าคลิปมาจากอีกจุดให้แก้รหัสก่อนรัน`;
  for (const node of list.querySelectorAll('button')) node.setAttribute('aria-pressed', String(node.dataset.id === camera.id));
  for (const [id, marker] of markers) styleMarker(marker, id === camera.id);
  markers.get(camera.id)?.bringToFront().openTooltip();
}

function stopLive() {
  const previous = liveSession;
  liveSession = null;
  if (previous) {
    previous.controller.abort();
    previous.hls?.destroy();
    liveVideo.pause();
    liveVideo.removeAttribute('src');
    liveVideo.load();
  }
  liveVideo.hidden = true;
  liveToggle.textContent = 'เปิดภาพสด';
}

async function startLive(camera) {
  if (liveSession?.id === camera.id) return;
  stopLive();
  const session = {id: camera.id, controller: new AbortController()};
  liveSession = session;
  liveToggle.textContent = 'หยุดภาพสด';
  liveMessage.textContent = 'กำลังเชื่อมต่อสตรีม…';
  const fail = message => {
    if (session !== liveSession) return;
    stopLive();
    liveMessage.textContent = message;
  };
  const play = () => liveVideo.play().catch(error => {
    if (session !== liveSession || error.name === 'AbortError') return;
    if (error.name === 'NotAllowedError') liveMessage.textContent = 'กดเล่นบนวิดีโอเพื่อเริ่มดู';
    else fail('เล่นสตรีมไม่ได้ ตรวจสอบรูปแบบวิดีโอและสิทธิ์เชื่อมต่อ');
  });
  try {
    const feed = await fetchJSON(`/api/live-feed/${encodeURIComponent(camera.id)}`, {signal: session.controller.signal});
    if (session !== liveSession) return;
    liveVideo.muted = true;
    liveVideo.hidden = false;
    if (feed.kind === 'video' || liveVideo.canPlayType('application/vnd.apple.mpegurl')) {
      liveVideo.src = feed.url;
      play();
    } else {
      const Hls = window.Hls;
      if (!Hls?.isSupported()) return fail('เบราว์เซอร์นี้เล่น HLS ไม่ได้ หรือตัวเล่น HLS โหลดไม่สำเร็จ');
      const player = session.hls = new Hls();
      player.on(Hls.Events.MEDIA_ATTACHED, () => { if (session === liveSession) player.loadSource(feed.url); });
      player.on(Hls.Events.MANIFEST_PARSED, () => { if (session === liveSession) play(); });
      player.on(Hls.Events.ERROR, (_event, info) => {
        if (info.fatal) fail('เชื่อมต่อ HLS ไม่สำเร็จ ตรวจสอบว่าสตรีมออนไลน์และอนุญาต CORS');
      });
      player.attachMedia(liveVideo);
    }
  } catch (error) {
    fail(error.message);
  }
}

liveToggle.addEventListener('click', () => {
  if (!selected?.live_ready) return;
  if (liveSession) {
    stopLive();
    liveMessage.textContent = 'หยุดภาพสดแล้ว';
  } else startLive(selected);
});
liveVideo.addEventListener('playing', () => { if (liveSession) liveMessage.textContent = 'กำลังเล่น · ไม่บันทึกภาพ'; });
liveVideo.addEventListener('waiting', () => { if (liveSession) liveMessage.textContent = 'กำลังโหลดภาพสด…'; });
liveVideo.addEventListener('error', () => {
  if (!liveSession || liveSession.hls || !liveVideo.error) return;
  stopLive();
  liveMessage.textContent = 'เล่นสตรีมไม่ได้ ตรวจสอบว่าแหล่งภาพออนไลน์และอนุญาต CORS';
});

function styleMarker(marker, active) {
  marker.setStyle({color: active ? '#123d59' : '#fff', weight: active ? 2 : 1});
  marker.setRadius(active ? 9 : 5);
}

function renderCameras(redrawMap = true) {
  const term = search.value.toLowerCase().trim();
  const filtered = cameras.filter(c => `${c.name} ${c.location} ${c.district}`.toLowerCase().includes(term));
  byId('camera-count').textContent = `${filtered.length.toLocaleString('th-TH')} จุด${stale ? ' · ข้อมูลที่โหลดไว้ก่อนหน้า' : ''}`;
  list.replaceChildren();
  for (const camera of filtered.slice(0, limit)) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'camera';
    button.type = 'button';
    button.dataset.id = camera.id;
    button.setAttribute('aria-pressed', String(selected?.id === camera.id));
    const dot = document.createElement('span');
    dot.className = `dot ${camera.state}`;
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = camera.name;
    const caption = document.createElement('span');
    caption.textContent = `${camera.location || camera.district || 'ไม่ระบุสถานที่'} · ${states[camera.state]}`;
    text.append(name, caption);
    button.append(dot, text);
    button.addEventListener('click', () => selectCamera(camera, true));
    row.append(button);
    list.append(row);
  }
  byId('more').hidden = filtered.length <= limit;
  if (!mapLayer || !redrawMap) return;
  mapLayer.clearLayers();
  markers.clear();
  for (const camera of filtered) {
    if (camera.lat == null) continue;
    const tooltip = document.createElement('span');
    tooltip.textContent = `${camera.name} · ${camera.location}`;
    const marker = L.circleMarker([camera.lat, camera.lng], {fillColor: colors[camera.state], fillOpacity: 0.9});
    styleMarker(marker, selected?.id === camera.id);
    marker.bindTooltip(tooltip).on('click', () => selectCamera(camera, false)).addTo(mapLayer);
    markers.set(camera.id, marker);
  }
}

byId('copy-camera').addEventListener('click', async () => {
  const input = byId('live-camera-code');
  const name = input.value;
  if (!name) return;
  const status = byId('copy-feedback');
  try {
    await navigator.clipboard.writeText(name);
    if (input.value === name) status.textContent = `คัดลอก ${name} แล้ว`;
  } catch {
    if (input.value !== name) return;
    input.focus();
    input.select();
    status.textContent = 'เลือกรหัสไว้แล้ว กด Ctrl+C, ⌘C หรือแตะค้างเพื่อคัดลอก';
  }
});

search.addEventListener('input', () => { limit = 70; renderCameras(); });
byId('more').addEventListener('click', () => { limit += 70; renderCameras(false); });
byId('reload').addEventListener('click', loadCameras);
loadCameras();

const defaultLine = '0.5,0.15,0.5,0.85';
const lineText = byId('line-fields');
const layer = byId('draw-layer');
const line = byId('line');
const circles = [byId('point-a'), byId('point-b')];
const demo = byId('demo-frame');
const video = byId('video');
const upload = byId('video-file');
const draw = byId('draw');
const lineHelp = byId('line-help');
const initialHelp = lineHelp.textContent;
let drawing = false, pending = null, objectUrl = null, busy = false;
const currentMode = () => form.elements.mode.value;

function parseLine() {
  const tokens = lineText.value.split(',');
  if (tokens.length !== 4 || tokens.some(x => !x.trim())) return null;
  const values = tokens.map(Number);
  if (values.some(x => !Number.isFinite(x) || x < 0 || x > 1) ||
      (values[0] === values[2] && values[1] === values[3])) return null;
  return values;
}

function renderLine() {
  const coords = parseLine();
  const visible = !demo.hidden || (!video.hidden && video.readyState >= 1 && video.videoWidth);
  layer.hidden = !visible;
  line.style.visibility = coords && !pending ? 'visible' : 'hidden';
  if (coords) {
    ['x1', 'y1', 'x2', 'y2'].forEach((key, i) => line.setAttribute(key, `${coords[i] * 100}%`));
  }
  circles.forEach((circle, i) => {
    const point = pending ? (i === 0 ? pending : null) : coords?.slice(i * 2, i * 2 + 2);
    circle.style.visibility = point ? 'visible' : 'hidden';
    if (point) {
      circle.setAttribute('cx', `${point[0] * 100}%`);
      circle.setAttribute('cy', `${point[1] * 100}%`);
    }
  });
  draw.disabled = !visible || busy;
}

function finishDrawing() {
  drawing = false;
  pending = null;
  layer.classList.remove('drawing');
  draw.textContent = 'กำหนดเส้นใหม่';
  lineHelp.textContent = initialHelp;
  renderLine();
}

function syncFields() {
  const isDemo = currentMode() === 'demo';
  byId('upload-fields').hidden = isDemo;
  byId('rights-fields').hidden = isDemo || !byId('export').checked;
  byId('rights').required = !byId('rights-fields').hidden;
  upload.required = !isDemo;
  form.elements.authorized.required = !isDemo;
  demo.hidden = !isDemo;
  video.hidden = isDemo || !objectUrl;
  if (isDemo) video.pause();
  byId('media-placeholder').hidden = isDemo || Boolean(objectUrl);
  finishDrawing();
}

for (const mode of form.querySelectorAll('[name=mode]')) mode.addEventListener('change', () => {
  lineText.value = defaultLine;
  byId('job-message').textContent = '';
  syncFields();
});
byId('export').addEventListener('change', syncFields);
upload.addEventListener('change', () => {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  video.removeAttribute('src');
  objectUrl = upload.files.length ? URL.createObjectURL(upload.files[0]) : null;
  if (objectUrl) video.src = objectUrl;
  else video.load();
  syncFields();
});
video.addEventListener('loadedmetadata', renderLine);
video.addEventListener('error', () => {
  if (!video.hidden && objectUrl) {
    video.hidden = true;
    const fallback = byId('media-placeholder');
    fallback.textContent = 'เบราว์เซอร์ดูตัวอย่างไฟล์นี้ไม่ได้ ลอง MP4 แบบ H.264 หรือใช้พิกัดตัวเลข';
    fallback.hidden = false;
    finishDrawing();
  }
});
lineText.addEventListener('input', renderLine);
draw.addEventListener('click', () => {
  if (drawing) return finishDrawing();
  drawing = true;
  video.pause();
  pending = null;
  layer.classList.add('drawing');
  draw.textContent = 'ยกเลิก';
  lineHelp.textContent = 'คลิกจุดต้นของเส้นในภาพ';
});
layer.addEventListener('click', event => {
  if (!drawing) return;
  const rect = layer.getBoundingClientRect();
  const coordinate = (value, offset, size) => Math.max(0, Math.min(1, (value - offset) / size)).toFixed(4);
  const point = [coordinate(event.clientX, rect.left, rect.width), coordinate(event.clientY, rect.top, rect.height)];
  if (!pending) {
    pending = point;
    lineHelp.textContent = 'คลิกจุดปลายของเส้นในภาพ';
    renderLine();
  } else if (point[0] !== pending[0] || point[1] !== pending[1]) {
    lineText.value = pending.concat(point).join(',');
    finishDrawing();
  }
});
syncFields();

function showResults(job, id) {
  const summary = job.summary;
  const n = summary.direction_totals.negative_to_positive;
  const p = summary.direction_totals.positive_to_negative;
  const metrics = byId('metrics');
  metrics.replaceChildren();
  for (const [label, value] of [['ทั้งหมด', n + p], ['ฝั่ง − ไป +', n], ['ฝั่ง + ไป −', p]]) {
    const metric = document.createElement('div');
    metric.className = 'metric';
    const number = document.createElement('strong');
    number.textContent = value;
    metric.append(number, label);
    metrics.append(metric);
  }
  const kinds = {car: 'รถยนต์', motorcycle: 'มอเตอร์ไซค์', bus: 'รถบัส', truck: 'รถบรรทุก', bicycle: 'จักรยาน', vehicle: 'รถจำลอง'};
  const totals = new Map();
  for (const entry of summary.class_totals) totals.set(entry.class, (totals.get(entry.class) ?? 0) + entry.count);
  byId('result-classes').textContent = [...totals].map(([kind, count]) => `${kinds[kind] || kind}: ${count}`).join(' · ');
  byId('result-context').textContent = `${summary.camera_id} · ${summary.width}×${summary.height} · ${summary.inferred_frames} เฟรมที่ประมวลผล${summary.truncated ? ' · ตัดที่ขีดจำกัดของต้นแบบ' : ''}`;
  const links = byId('downloads');
  links.replaceChildren();
  for (const name of job.files) {
    const a = document.createElement('a');
    a.className = 'button outline small';
    a.href = `/api/jobs/${encodeURIComponent(id)}/files/${name.split('/').map(encodeURIComponent).join('/')}`;
    a.textContent = `ดาวน์โหลด ${name.split('/').at(-1)}`;
    links.append(a);
  }
  byId('results').hidden = false;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const message = byId('job-message');
  if (!parseLine()) {
    message.textContent = 'ตรวจพิกัดเส้น: ต้องใช้ 4 ตัวเลขระหว่าง 0–1 และจุดไม่ซ้ำกัน';
    return;
  }
  if (currentMode() === 'upload' && upload.files[0]?.size > 100 * 1024 ** 2) {
    message.textContent = 'ไฟล์ใหญ่เกิน 100 MB';
    return;
  }
  const data = new FormData(form);
  if (currentMode() === 'demo') data.delete('video');
  busy = byId('run').disabled = true;
  finishDrawing();
  message.textContent = 'กำลังเริ่มงาน…';
  byId('results').hidden = true;
  try {
    const {id} = await fetchJSON('/api/jobs', {method: 'POST', body: data, headers: {'X-Traffic-UI': '1'}});
    message.textContent = 'กำลังประมวลผลคลิป…';
    for (;;) {
      const job = await fetchJSON(`/api/jobs/${encodeURIComponent(id)}`);
      if (job.state === 'error') throw new Error(job.message);
      if (job.state === 'done') {
        showResults(job, id);
        message.textContent = 'ประมวลผลเสร็จแล้ว ดูผลด้านล่าง';
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 950));
    }
  } catch (error) {
    message.textContent = error.message;
  } finally {
    busy = byId('run').disabled = false;
    renderLine();
  }
});
