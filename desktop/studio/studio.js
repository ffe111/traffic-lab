'use strict';

const byId = id => document.getElementById(id);
const status = byId('status');
const notice = byId('file-message');
const date = new Intl.DateTimeFormat('th-TH', {dateStyle: 'medium', timeStyle: 'short'});
const libraryCamera = byId('library-camera');
const libraryDate = byId('library-date');
const librarySelected = byId('library-selected');
const pageSize = 12;
let latest, listKey, cameraKey, recordingKey, visibleLimit = pageSize, pending = false;

function localDay(time) {
  const d = new Date(time);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((part, i) => String(part).padStart(i ? 2 : 4, '0')).join('-');
}

function clock() {
  if (!latest) return;
  for (const node of document.querySelectorAll('[data-started]')) {
    const seconds = Math.min(latest.maxSeconds, Math.max(0, Math.floor((Date.now() - Number(node.dataset.started)) / 1000)));
    const text = `กำลังอัด · ${seconds}/${latest.maxSeconds} วินาที`;
    if (node.textContent !== text) node.textContent = text;
  }
}

function controls() {
  if (!latest) return;
  const already = latest.camera && latest.recorders.some(item => item.id === latest.camera.id);
  const ready = !pending && latest.phase === 'ready' && latest.armed && !latest.busy;
  byId('photo').disabled = !ready;
  byId('start').disabled = !ready || Boolean(already) || latest.recorders.length >= latest.maxRecorders;
  byId('reload').disabled = byId('mode').disabled = latest.busy;
}

function renderRecorders() {
  const key = JSON.stringify(latest.recorders);
  byId('rec-count').textContent = String(latest.recorders.length);
  byId('rec-empty').hidden = latest.recorders.length > 0;
  if (key === recordingKey) return;
  recordingKey = key;
  const list = byId('recording');
  list.replaceChildren();
  for (const item of latest.recorders) {
    const li = document.createElement('li');
    li.dataset.camera = item.id;
    const dot = document.createElement('span');
    dot.className = 'dot';
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = `${item.id} · ${item.label}`;
    const time = document.createElement('small');
    if (item.phase === 'recording') time.dataset.started = String(item.startedAt); else time.textContent = 'กำลังบันทึกไฟล์…';
    who.append(time);
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.textContent = '■ หยุดและบันทึก';
    stop.dataset.stop = item.id;
    stop.disabled = item.phase !== 'recording';
    stop.onclick = () => void invoke(() => window.traffic.stop(item.id));
    li.append(dot, who, stop);
    list.append(li);
  }
  clock();
}

function render(state) {
  latest = state;
  document.body.dataset.phase = state.phase;
  document.body.dataset.mode = state.mode;
  const name = byId('camera-name');
  name.textContent = state.camera ? `${state.camera.id} · ${state.camera.label}` : 'ยังไม่ได้เลือกกล้อง';
  name.classList.toggle('live', state.phase === 'ready');
  if (status.textContent !== state.status) status.textContent = state.status;
  if (byId('notice').textContent !== state.notice) byId('notice').textContent = state.notice;
  byId('mode').textContent = state.mode === 'demo' ? 'กลับไปกล้องพัทยา' : 'ลองกล้องจำลอง';
  byId('folder').textContent = state.mode === 'demo' ? 'เปิดโฟลเดอร์ชุดจำลอง' : 'เปิดโฟลเดอร์ชุดจริง';
  renderRecorders();
  controls();
  renderLibrary();
}

function renderLibrary() {
  if (!latest) return;
  const labels = new Map(latest.items.map(item => [item.camera, item.camera]));
  const choices = [...labels].sort(([a], [b]) => a.localeCompare(b));
  const nextCameraKey = JSON.stringify(choices);
  if (cameraKey !== nextCameraKey) {
    cameraKey = nextCameraKey;
    const previous = libraryCamera.value;
    libraryCamera.replaceChildren(new Option('ทุกกล้อง', ''), ...choices.map(([id, label]) => new Option(label, id)));
    if (labels.has(previous)) libraryCamera.value = previous;
  }
  const matches = latest.items.filter(item => (!libraryCamera.value || item.camera === libraryCamera.value) &&
    (!libraryDate.value || localDay(item.time) === libraryDate.value) && (!librarySelected.checked || item.selected));
  const visible = matches.slice(0, visibleLimit);
  const empty = byId('empty');
  empty.textContent = latest.items.length ? 'ไม่พบไฟล์ที่ตรงกับตัวกรอง' : 'ยังไม่มีไฟล์บันทึกในเครื่อง';
  empty.hidden = matches.length > 0;
  byId('library-more').hidden = matches.length <= visibleLimit;
  byId('library-clear').disabled = !libraryCamera.value && !libraryDate.value && !librarySelected.checked;
  const key = JSON.stringify(visible.map(item => [item.id, item.synthetic, item.selected]));
  if (key === listKey) return;
  listKey = key;
  const list = byId('recent');
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.pick : undefined;
  list.replaceChildren();
  for (const item of visible) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'capture';
    button.type = 'button';
    button.textContent = `${item.kind === 'photo' ? 'ภาพนิ่ง' : 'วิดีโอ'} · ${item.camera}`;
    const hint = document.createElement('small');
    hint.textContent = `${item.synthetic ? 'จำลอง · ' : ''}${date.format(new Date(item.time))} · กดเพื่อเปิดไฟล์`;
    button.append(hint);
    button.onclick = () => void invoke(() => window.traffic.openRecent(item.id, item.synthetic), false);
    li.append(button);
    if (item.kind === 'video') {
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'pick';
      pick.dataset.pick = `${item.synthetic}:${item.id}`;
      pick.setAttribute('aria-pressed', String(item.selected));
      pick.setAttribute('aria-label', `คัดคลิป ${item.camera} ${date.format(new Date(item.time))}`);
      pick.textContent = item.selected ? 'คัดไว้แล้ว' : 'คัดคลิป';
      pick.onclick = async () => {
        pick.disabled = true;
        await invoke(() => window.traffic.selectClip(item.id, item.synthetic, !item.selected), false);
        pick.disabled = false;
      };
      li.append(pick);
      if (pick.dataset.pick === focusedId) queueMicrotask(() => pick.focus());
    }
    list.append(li);
  }
}

async function invoke(action, blocks = true) {
  if (blocks && pending) return;
  if (blocks) { pending = true; controls(); }
  notice.textContent = '';
  try {
    const reply = await action();
    if (reply?.error) notice.textContent = reply.error;
  } catch {
    notice.textContent = 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง';
  } finally {
    if (blocks) { pending = false; controls(); }
  }
}

byId('photo').onclick = () => void invoke(() => window.traffic.photo());
byId('start').onclick = () => void invoke(() => window.traffic.record());
byId('reload').onclick = () => void invoke(() => window.traffic.reload());
byId('mode').onclick = () => void invoke(() => window.traffic.setMode(latest?.mode === 'demo' ? 'public' : 'demo'));
byId('folder').onclick = () => void invoke(() => window.traffic.openFolder(latest?.mode === 'demo'), false);
function filterLibrary() { visibleLimit = pageSize; renderLibrary(); }
for (const control of [libraryCamera, libraryDate, librarySelected]) control.addEventListener('input', filterLibrary);
byId('library-clear').onclick = () => {
  libraryCamera.value = libraryDate.value = '';
  librarySelected.checked = false;
  filterLibrary();
  libraryCamera.focus();
};
byId('library-more').onclick = () => { visibleLimit += pageSize; renderLibrary(); };
window.traffic.onState(render);
window.traffic.state().then(state => { if (!latest) render(state); }).catch(() => { status.textContent = 'โหลดหน้าควบคุมไม่สำเร็จ'; });
setInterval(clock, 400);
