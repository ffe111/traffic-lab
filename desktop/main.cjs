'use strict';

const {app, BrowserWindow, Menu, dialog, shell} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {setTimeout: pause} = require('node:timers/promises');
const {startDemo} = require('./demo.cjs');
const {installCapture, callCapture, saveCapture, MAX_BYTES, MAX_SECONDS, CHUNK_BYTES, CAPTURE_WORLD} = require('./capture.cjs');
const {
  PUBLIC_HOME, PUBLIC_ORIGIN, cameraCode, isPublicOrigin, pickPublicRow, readPublicPlayer, pageCall, verifyPlayback,
} = require('./viewer.cjs');

app.whenReady().then(async () => {
  const args = process.argv.slice(2);
  const demoMode = args.length === 1 && args[0] === '--demo';
  let code, canRecord;
  try {
    if (args.length > 2 || (args.length === 2 && args[1] !== '--record')) {
      throw new Error('ใช้ npm run demo หรือ npm start -- CC-003 [--record]');
    }
    code = demoMode ? 'SIM-001' : cameraCode(args[0]);
    canRecord = demoMode || args[1] === '--record';
  } catch (error) {
    dialog.showErrorBox('Traffic Lab', error.message);
    app.exit(2);
    return;
  }
  const demo = demoMode ? await startDemo() : null;
  if (demo) app.once('will-quit', demo.close);
  const home = demo?.url ?? PUBLIC_HOME;
  const origin = demo?.origin ?? PUBLIC_ORIGIN;
  const prefix = `Traffic Lab · ${code}${demoMode ? ' (จำลอง)' : ''}`;
  const viewer = new BrowserWindow({
    width: 1240,
    height: 820,
    title: prefix,
    webPreferences: {
      partition: demoMode ? 'traffic-lab-demo' : 'traffic-lab-cameras',
      backgroundThrottling: !canRecord,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  const content = viewer.webContents;
  content.setWindowOpenHandler(() => ({action: 'deny'}));
  content.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  content.session.setPermissionCheckHandler(() => false);
  content.session.on('will-download', event => event.preventDefault());
  let capturing = 'idle';
  const guard = event => {
    if (event.isMainFrame && (capturing !== 'idle' || !(demoMode ? event.url === home : isPublicOrigin(event.url)))) event.preventDefault();
  };
  content.on('will-navigate', guard);
  content.on('will-redirect', guard);
  viewer.on('page-title-updated', event => event.preventDefault());

  const root = path.join(app.getPath('videos'), demoMode ? 'Traffic Lab Demo' : 'Traffic Lab Dataset');
  const atCameraHome = () => {
    if (viewer.isDestroyed()) return false;
    const url = content.getURL();
    return demoMode ? url === home : isPublicOrigin(url) && new URL(url).pathname === '/';
  };
  let attempt = 0;
  let armed = false, timer;
  async function openCamera() {
    if (capturing !== 'idle') return;
    const runId = ++attempt;
    armed = false;
    refreshMenu();
    const active = () => attempt === runId && !viewer.isDestroyed();
    const onCameraHome = () => active() && atCameraHome();
    const inspect = (fn, ...args) => onCameraHome() ? content.executeJavaScript(pageCall(fn, ...args)) : Promise.resolve(null);
    viewer.setTitle(`${prefix} · กำลังเปิดกล้อง`);
    try {
      await content.loadURL(home);
      if (canRecord && onCameraHome()) {
        await content.executeJavaScriptInIsolatedWorld(CAPTURE_WORLD, [{code: pageCall(installCapture, MAX_BYTES, CHUNK_BYTES)}]);
      }
      const result = await verifyPlayback({
        active,
        findRow: () => inspect(pickPublicRow, code, origin),
        readPlayer: () => inspect(readPublicPlayer, origin),
        pause: () => pause(350),
      });
      if (!active()) return;
      if (result.state === 'playing') {
        const loaded = `${prefix} · ภาพสด ${result.width}×${result.height}`;
        viewer.setTitle(loaded);
        console.log(`${code}: ${demoMode ? 'local WebRTC demo' : 'public video'} playback ${result.width}x${result.height}`);
        if (canRecord && onCameraHome()) {
          const verified = await callCapture(content, 'arm').catch(() => false);
          if (!active()) return;
          armed = verified === true;
          viewer.setTitle(`${loaded} · ${armed ? 'พร้อมบันทึก' : 'ยังยืนยันแหล่งภาพสำหรับบันทึกไม่ได้'}`);
          refreshMenu();
        }
      } else {
        const status = result.state === 'row-unavailable' ? 'ไม่พบกล้องในรายการ' : 'ยังไม่ยืนยันว่าภาพกำลังเล่น';
        viewer.setTitle(`${prefix} · ${status}`);
        console.warn(`${code}: ${result.state}`);
        await dialog.showMessageBox(viewer, {
          type: 'info', message: status,
          detail: demoMode ? 'กด Ctrl+R เพื่อเปิดภาพจำลองใหม่' : `ลองเลือก ${code} จากรายการในหน้าต่างนี้เอง หากหน้าเว็บขอให้ยืนยัน ให้ทำตามปกติ หรือกด Ctrl+R เพื่อลองใหม่`,
        });
      }
    } catch (error) {
      if (!active()) return;
      viewer.setTitle(`${prefix} · เปิดหน้าไม่สำเร็จ`);
      console.error(`${code}: ${error.message}`);
      await dialog.showMessageBox(viewer, {type: 'warning', message: 'เปิดหน้ากล้องไม่ได้',
        detail: demoMode ? 'กด Ctrl+R เพื่อเปิดภาพจำลองใหม่' : 'ตรวจสอบอินเทอร์เน็ตแล้วกด Ctrl+R เพื่อลองใหม่'});
    }
  }

  async function captureError(error) {
    console.error(`${code}: ${error.message}`);
    armed = false;
    viewer.setTitle(`${prefix} · ไม่ได้บันทึกไฟล์`);
    await dialog.showMessageBox(viewer, {type: 'warning', message: 'บันทึกภาพไม่สำเร็จ',
      detail: 'ตรวจว่าใช้กล้องเดิม ภาพยังเล่น และมีพื้นที่ว่างบนดิสก์ แล้วกด Ctrl+R เพื่อลองใหม่'});
  }

  async function persist(kind, info) {
    const output = await saveCapture(root, code, kind, info, offset => callCapture(content, 'chunk', offset), {synthetic: demoMode});
    viewer.setTitle(`${prefix} · ${kind === 'photo' ? 'บันทึกภาพนิ่งแล้ว' : 'บันทึกวิดีโอแล้ว'}`);
    console.log(`Saved ${output}`);
  }

  async function captureAction(action) {
    if (!canRecord || !armed || (action === 'stop' ? capturing !== 'recording' : capturing !== 'idle')) return;
    clearTimeout(timer);
    capturing = 'busy';
    refreshMenu();
    try {
      if (!atCameraHome()) throw new Error('Camera page is not available');
      if (action === 'start') {
        await callCapture(content, 'start');
        capturing = 'recording';
        viewer.setTitle(`${prefix} · ● กำลังอัดวิดีโอ (สูงสุด ${MAX_SECONDS} วินาที)`);
        timer = setTimeout(() => void captureAction('stop'), MAX_SECONDS * 1000);
      } else {
        const descriptor = await callCapture(content, action);
        await persist(action === 'photo' ? 'photo' : 'video', descriptor);
      }
    } catch (error) {
      await captureError(error);
    } finally {
      if (capturing === 'busy') {
        await callCapture(content, 'clear').catch(() => {});
        capturing = 'idle';
      }
      refreshMenu();
    }
  }

  async function openFolder() {
    try {
      await fs.mkdir(root, {recursive: true});
      const error = await shell.openPath(root);
      if (error) throw new Error(error);
    } catch (error) {
      if (!viewer.isDestroyed()) await dialog.showMessageBox(viewer, {type: 'warning', message: 'เปิดโฟลเดอร์ไม่ได้', detail: error.message});
    }
  }

  function refreshMenu() {
    if (viewer.isDestroyed()) return;
    const menu = [{label: 'Traffic Lab', submenu: [
      {label: `เปิด ${code} ใหม่`, enabled: capturing === 'idle', accelerator: 'CommandOrControl+R', click: () => void openCamera()},
      {role: 'close', label: 'ปิดหน้าต่าง'},
    ]}];
    if (canRecord) menu.push({label: 'บันทึก Dataset', submenu: [
      {label: 'ถ่ายภาพนิ่ง', enabled: armed && capturing === 'idle', click: () => void captureAction('photo')},
      {label: 'เริ่มอัดวิดีโอ', enabled: armed && capturing === 'idle', click: () => void captureAction('start')},
      {label: 'หยุดอัดและบันทึก', enabled: capturing === 'recording', click: () => void captureAction('stop')},
      {type: 'separator'}, {label: 'เปิดโฟลเดอร์ที่บันทึก', click: () => void openFolder()},
    ]});
    viewer.setMenu(Menu.buildFromTemplate(menu));
  }

  viewer.on('close', event => {
    if (capturing === 'idle') return;
    event.preventDefault();
    if (capturing === 'recording') void captureAction('stop');
  });
  await openCamera();
}).catch(error => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
