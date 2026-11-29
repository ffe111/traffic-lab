'use strict';

const {app, BrowserWindow, shell} = require('electron');
const {setTimeout: pause} = require('node:timers/promises');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {runStudio} = require('./studio.cjs');

async function until(probe, title, timeout = 32000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await probe();
    if (value) return value;
    await pause(120);
  }
  throw new Error(`Timed out: ${title}`);
}

async function validateMedia(file, kind) {
  const window = new BrowserWindow({show: false, webPreferences: {sandbox: true, backgroundThrottling: false}});
  try {
    await window.loadURL('about:blank');
    const mime = kind === 'photo' ? 'image/png' : file.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
    const source = `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}`;
    // Decode locally, never log or transfer frame bytes off the machine.
    return await window.webContents.executeJavaScript(`(${async (url, kind) => {
      const photo = kind === 'photo';
      const element = document.createElement(photo ? 'img' : 'video');
      document.body.append(element);
      if (!photo) element.muted = true;
      let timer;
      try {
        return await Promise.race([new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Media did not decode in time')), 7000);
        }), (async () => {
          const ready = new Promise((resolve, reject) => {
            element.addEventListener(photo ? 'load' : 'loadeddata', resolve, {once: true});
            element.addEventListener('error', () => reject(new Error('Invalid captured media')), {once: true});
          });
          element.src = url;
          await ready;
          if (photo) return [element.naturalWidth, element.naturalHeight];
          await element.play();
          const decoded = () => Math.max(element.webkitDecodedFrameCount || 0,
            element.getVideoPlaybackQuality().totalVideoFrames || 0);
          const first = element.currentTime;
          for (let i = 0; i < 40 && (element.currentTime <= first || decoded() < 2); i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (element.currentTime <= first || decoded() < 2) throw new Error('Recorded video did not advance');
          return [element.videoWidth, element.videoHeight];
        })()]);
      } finally {
        clearTimeout(timer);
      }
    }})(${JSON.stringify(source)}, ${JSON.stringify(kind)})`);
  } finally {
    window.destroy();
  }
}

app.on('window-all-closed', () => {});
const liveCapture = process.argv.includes('--live-capture');
const liveCheck = liveCapture || process.argv.includes('--live');
app.whenReady().then(async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'traffic-studio-'));
  const opened = [];
  shell.openPath = async file => { opened.push(file); return ''; };
  app.setPath('videos', base);
  let win;
  try {
    if (liveCapture && !/^[A-Z]{1,8}-?\d{1,5}$/.test(process.env.TRAFFIC_SECOND_CAMERA ?? '')) {
      throw new Error('--live-capture records two real cameras at once. Set TRAFFIC_SECOND_CAMERA to a second camera you are authorized to record.');
    }
    win = await runStudio({site: liveCheck ? 'public' : 'demo'});
    const execute = code => win.webContents.executeJavaScript(code);
    const click = id => execute(`document.getElementById(${JSON.stringify(id)}).click()`);
    const enabled = id => execute(`!document.getElementById(${JSON.stringify(id)}).disabled`);
    const current = () => execute('window.traffic.state()');
    const views = () => win.contentView.children.filter(view => view.webContents && view.webContents !== win.webContents);
    const browser = () => views().find(view => view.getVisible())?.webContents;
    const hidden = () => views().filter(view => !view.getVisible()).map(view => view.webContents);
    // Behaves like a person clicking a camera row on the website.
    const choose = code => until(() => browser().executeJavaScript(liveCheck
      ? `(() => { const row = [...document.querySelectorAll('.camera-item')].find(item => item.title.endsWith(${JSON.stringify(code)})); row?.click(); return Boolean(row); })()`
      : `(() => { document.querySelector('[data-camera=${code}]').click(); return true; })()`), `row ${code} on the website`, 30000);
    const ready = code => until(async () => {
      const state = await current();
      assert.notEqual(state.phase, 'error', state.status);
      return state.phase === 'ready' && state.camera?.id === code && state.armed && await enabled('photo');
    }, `${code} ready for capture`, liveCheck ? 60000 : 32000);

    await until(async () => (await current()).phase === 'idle', 'website opened');
    assert.equal(await enabled('photo'), false);
    assert.equal(await enabled('start'), false);
    assert.equal((await current()).camera, null);

    if (liveCheck) {
      await choose('CC-003');
      await ready('CC-003');
      assert.equal((await current()).camera.label, 'สี่แยกเพนียดช้าง');
      assert.equal(await execute(`document.getElementById('camera-name').textContent`), 'CC-003 · สี่แยกเพนียดช้าง');
      if (!liveCapture) {
        // Switching on the website moves the rail to the new camera.
        await choose('CC-013');
        await until(async () => (await current()).camera?.id === 'CC-013', 'rail follows the click');
        await ready('CC-013');
        // A pin clicked on the map opens its own player in a popup; the rail follows that too.
        await until(() => browser().executeJavaScript(`(() => { const pin = [...document.querySelectorAll('.leaflet-marker-icon')].find(item => (item.title || '').endsWith('CC-003')); pin?.click(); return Boolean(pin); })()`), 'CC-003 map pin', 30000);
        await ready('CC-003');
        assert.equal((await current()).camera.label, 'สี่แยกเพนียดช้าง');
        console.log('Capture Studio: website clicks followed (list CC-003, CC-013, map pin CC-003), live video verified, capture enabled (nothing saved)');
        return;
      }
    }
    const camera = liveCheck ? 'CC-003' : 'SIM-001';
    const second = liveCheck ? process.env.TRAFFIC_SECOND_CAMERA : 'SIM-002';
    const synthetic = !liveCheck;
    const storage = path.join(base, synthetic ? 'Traffic Lab Demo' : 'Traffic Lab Dataset');
    const earliest = Date.now();

    if (!liveCheck) {
      await choose('SIM-001');
      await ready('SIM-001');
      assert.equal((await current()).camera.label, 'จำลองแยก A');
      // A fast switch must never label the previous picture as the newly clicked camera.
      await choose('SIM-002');
      await until(async () => (await current()).camera?.id === 'SIM-002', 'rail follows SIM-002');
      assert.equal(await enabled('photo'), false);
      await ready('SIM-002');
      await choose('SIM-001');
      await ready('SIM-001');
    }

    await click('photo');
    await until(async () => (await current()).items.length === 1 && await enabled('start'), 'photo saved');

    await click('start');
    await until(async () => (await current()).recorders.length === 1, 'first recording listed');
    assert.equal(await execute(`document.querySelector('#recording li').dataset.camera`), camera);
    // The website is free again for the next camera while the first keeps recording.
    await until(async () => (await current()).phase === 'idle' && (await current()).camera === null, 'fresh website after record');
    assert.equal(await enabled('photo'), false);
    assert.equal(hidden().length, 1);

    await choose(second);
    await ready(second);
    await click('start');
    await until(async () => (await current()).recorders.length === 2, 'second recording listed at the same time');
    assert.deepEqual((await current()).recorders.map(item => item.id).sort(), [camera, second].sort());
    await until(async () => (await current()).phase === 'idle', 'fresh website after second record');
    await pause(liveCapture ? 5000 : 1400);

    // The first recording stops on its own button while the second keeps going.
    await execute(`document.querySelector('#recording [data-stop=${JSON.stringify(camera)}]').click()`);
    await until(async () => (await current()).items.length === 2 && (await current()).recorders.length === 1, 'first clip saved');
    assert.equal((await current()).recorders[0].id, second);
    await execute(`document.querySelector('#recording [data-stop=${JSON.stringify(second)}]').click()`);
    await until(async () => (await current()).items.length === 3 && (await current()).recorders.length === 0, 'second clip saved');
    const state = await current();
    assert.deepEqual(state.items.map(item => item.kind).sort(), ['photo', 'video', 'video']);
    assert.ok(state.items.every(item => item.synthetic === synthetic && !('fullPath' in item)));
    assert.deepEqual(state.items.filter(item => item.kind === 'video').map(item => item.camera).sort(), [camera, second].sort());
    assert.deepEqual(hidden(), []);
    assert.ok((await execute(`window.traffic.openRecent('../private', true)`)).error);
    await click('folder');
    await until(() => opened.length === 1, 'opening capture folder');
    assert.equal(opened.pop(), storage);

    if (!liveCheck) {
      // Signal loss in a background recording: the clip is rejected, nothing partial is saved, the app keeps working.
      await until(async () => (await current()).phase === 'idle', 'website ready');
      await choose('SIM-001');
      await ready('SIM-001');
      await click('start');
      await until(async () => (await current()).recorders.length === 1, 'recording before signal loss');
      await pause(500);
      await hidden()[0].executeJavaScript(`document.querySelector('video').srcObject.getVideoTracks()[0].stop()`);
      await until(async () => (await current()).recorders.length === 0, 'interrupted recording removed', 12000);
      assert.match((await current()).notice, /ไม่สำเร็จ|ไม่ได้บันทึก/);
      assert.equal((await current()).items.length, 3);
      assert.deepEqual((await fs.readdir(storage)).sort(), state.items.map(item => item.id).sort());
      await until(async () => (await current()).phase === 'idle', 'website ready again');
      await choose('SIM-001');
      await ready('SIM-001');
      console.log('SIM: simultaneous recordings, fast camera switch, interrupted clip rejected');
    }

    const setFilter = (id, value) => execute(`{
      const input = document.getElementById(${JSON.stringify(id)});
      input[${typeof value === 'boolean' ? "'checked'" : "'value'"}] = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }`);
    const rows = () => execute(`document.querySelectorAll('#recent .capture').length`);
    await setFilter('library-camera', second);
    assert.equal(await rows(), 1);
    await setFilter('library-camera', camera);
    assert.equal(await rows(), 2);
    await setFilter('library-date', '2000-01-01');
    assert.equal(await rows(), 0);
    const day = new Date(state.items[0].time);
    await setFilter('library-date', `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`);
    assert.equal(await rows(), 2);
    await setFilter('library-selected', true);
    assert.equal(await rows(), 0);
    await click('library-clear');
    assert.equal(await rows(), 3);
    await execute(`document.querySelector('#recent .pick').click()`);
    await until(() => execute(`document.querySelector('#recent .pick').getAttribute('aria-pressed') === 'true'`), 'video selected');
    const closed = once(win, 'closed');
    win.close();
    await closed;
    win = await runStudio();
    await until(async () => await rows() === 3, 'captures reloaded');
    await setFilter('library-selected', true);
    assert.equal(await rows(), 1);
    await execute(`document.querySelector('#recent .pick').click()`);
    await until(async () => await rows() === 0, 'video deselected');
    await click('library-clear');
    for (const [index, item] of state.items.entries()) {
      const dir = path.join(storage, item.id);
      const meta = JSON.parse(await fs.readFile(path.join(dir, 'metadata.json'), 'utf8'));
      assert.equal(meta.camera_id, item.camera);
      assert.ok([camera, second].includes(meta.camera_id));
      assert.equal(meta.synthetic, synthetic);
      assert.equal(meta.audio, false);
      assert.equal(meta.kind, item.kind);
      assert.equal(meta.filename, item.kind === 'photo' ? 'frame.png' : 'clip.mp4');
      await execute(`document.querySelectorAll('#recent .capture')[${index}].click()`);
      await until(async () => {
        assert.equal(await execute(`document.querySelector('#file-message').textContent`), '');
        return opened.length === index + 1;
      }, `opening saved ${item.kind}`);
      const file = opened[index];
      assert.equal(file, path.join(dir, meta.filename));
      assert.equal(meta.bytes, (await fs.stat(file)).size);
      const start = Date.parse(meta.started_at_utc);
      const end = Date.parse(meta.ended_at_utc);
      assert.ok(start >= earliest && end >= start && end <= Date.now());
      const duration = end - start;
      assert.ok(item.kind === 'photo' ? duration === 0 : duration >= (liveCapture ? 4500 : 1000) && duration < 15000, `${item.camera} ${item.kind} ${duration}ms`);
      if (item.kind === 'video') assert.equal((await fs.readFile(file)).subarray(4, 8).toString('latin1'), 'ftyp');
      assert.deepEqual(await validateMedia(file, item.kind), [meta.width, meta.height]);
      console.log(`${meta.camera_id} ${item.kind}: decoded ${meta.width}x${meta.height}, ${meta.bytes} bytes, ${duration}ms`);
    }
    console.log('Capture Studio passed: website click sync, photo, two simultaneous recordings, library filters, persisted selection, files decoded after restart');
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    await fs.rm(base, {recursive: true, force: true});
  }
}).then(() => app.quit(), error => { console.error(error); app.exit(1); });
