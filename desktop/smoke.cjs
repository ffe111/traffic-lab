'use strict';

// Uses the same traffic scene and loopback WebRTC feed as `npm run demo`.
const {app, BrowserWindow} = require('electron');
const {setTimeout: pause} = require('node:timers/promises');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {startDemo} = require('./demo.cjs');
const {pickPublicRow, readPublicPlayer, pageCall, verifyPlayback} = require('./viewer.cjs');
const {installCapture, callCapture, saveCapture, MAX_BYTES, CHUNK_BYTES, CAPTURE_WORLD} = require('./capture.cjs');

app.whenReady().then(async () => {
  const demo = await startDemo();
  const win = new BrowserWindow({show: false, webPreferences: {sandbox: true, backgroundThrottling: false}});
  const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'traffic-capture-'));
  try {
    await win.loadURL(demo.url);
    const content = win.webContents;
    const execute = (fn, ...args) => content.executeJavaScript(pageCall(fn, ...args));
    const capture = (method, ...args) => callCapture(content, method, ...args);
    await content.executeJavaScriptInIsolatedWorld(CAPTURE_WORLD, [{code: pageCall(installCapture, MAX_BYTES, CHUNK_BYTES)}]);
    assert.equal(await content.executeJavaScript('typeof globalThis.trafficCapture'), 'undefined');
    assert.equal(await capture('arm'), false);
    const result = await verifyPlayback({active: () => !win.isDestroyed(),
      findRow: () => execute(pickPublicRow, 'SIM-001', demo.origin),
      readPlayer: () => execute(readPublicPlayer, demo.origin), pause: () => pause(250)});
    assert.deepEqual(result, {state: 'playing', width: 640, height: 360});
    assert.equal(await capture('arm'), true);
    async function persist(kind, descriptor) {
      const output = await saveCapture(outputRoot, 'SIM-001', kind, descriptor, offset => capture('chunk', offset), {synthetic: true});
      await capture('clear');
      const sidecar = JSON.parse(await fs.readFile(path.join(output, 'metadata.json'), 'utf8'));
      assert.equal(sidecar.camera_id, 'SIM-001');
      assert.equal(sidecar.kind, kind);
      assert.equal(sidecar.audio, false);
      assert.equal(sidecar.synthetic, true);
      assert.equal(sidecar.width, 640);
      assert.equal(sidecar.height, 360);
      assert.equal((await fs.stat(path.join(output, sidecar.filename))).size, descriptor.bytes);
      return path.join(output, sidecar.filename);
    }
    await persist('photo', await capture('photo'));
    assert.equal(await capture('start'), true);
    await pause(1100);
    const clip = await persist('video', await capture('stop'));
    const mime = clip.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
    assert.ok(clip.endsWith('.mp4'), 'clips are recorded as MP4 when the encoder exists');
    const decoded = await execute(async (data, mime) => {
      const replay = document.createElement('video');
      await new Promise((resolve, reject) => {
        replay.addEventListener('loadeddata', resolve, {once: true});
        replay.addEventListener('error', reject, {once: true});
        replay.src = `data:${mime};base64,${data}`;
      });
      return [replay.videoWidth, replay.videoHeight];
    }, (await fs.readFile(clip)).toString('base64'), mime);
    assert.deepEqual(decoded, [640, 360]);
    assert.equal(await capture('start'), true);
    await content.executeJavaScript('document.querySelector("video").srcObject = null');
    await assert.rejects(capture('stop'));
    console.log('SIM-001 passed: WebRTC playback at 640×360, PNG/MP4 export, synthetic metadata, MP4 decoding, source-change rejection');
  } finally {
    win.destroy();
    demo.close();
    await fs.rm(outputRoot, {recursive: true, force: true});
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
