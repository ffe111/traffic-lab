'use strict';

const {app, BrowserWindow, WebContentsView, ipcMain, shell, dialog} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {startDemo} = require('./demo.cjs');
const {artifact, library, selectClip} = require('./studio-library.cjs');
const {installCapture, callCapture, saveCapture, MAX_BYTES, MAX_SECONDS, CHUNK_BYTES, CAPTURE_WORLD} = require('./capture.cjs');
const {PUBLIC_HOME, PUBLIC_ORIGIN, cameraCode, isPublicOrigin, pageCall} = require('./viewer.cjs');

const RAIL = 400;
const MAX_RECORDERS = 4;
const NO_SIGNAL_MS = 15000;

// Opens the UI and the official camera website side by side. The person clicks a camera on the
// website; the rail follows it. Pressing record hands that page over to a background recorder and
// gives the person a fresh website view, so several cameras can be recorded at the same time.
async function runStudio({site = 'none'} = {}) {
  await app.whenReady();
  let demo;
  const roots = [
    {root: path.join(app.getPath('videos'), 'Traffic Lab Dataset'), synthetic: false},
    {root: path.join(app.getPath('videos'), 'Traffic Lab Demo'), synthetic: true},
  ];
  const storage = synthetic => roots.find(entry => entry.synthetic === synthetic).root;
  const win = new BrowserWindow({width: 1500, height: 900, minWidth: 1100, minHeight: 640,
    title: 'Traffic Lab · เก็บข้อมูลจราจร', backgroundColor: '#0d2028', autoHideMenuBar: true,
    webPreferences: {preload: path.join(__dirname, 'studio', 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false}});
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  win.webContents.on('will-navigate', event => event.preventDefault());

  let items = [], notice = '', closing = false, generation = 0;
  // The website the person is looking at. `stale` is the stream that was playing before the
  // current selection, so a leftover picture is never labelled as the newly clicked camera.
  let browse = {view: null, mode: 'public', synthetic: false, camera: null, phase: 'loading', status: '',
    armed: false, busy: false, stream: 0, lastStream: 0, stale: 0, previous: null, since: 0, width: 0, height: 0};
  const recorders = new Map();

  const snapshot = () => ({
    mode: browse.mode, camera: browse.camera, phase: browse.phase, status: browse.status, armed: browse.armed,
    busy: browse.busy, maxSeconds: MAX_SECONDS, maxRecorders: MAX_RECORDERS, notice,
    recorders: [...recorders.values()].map(({id, label, phase, startedAt, synthetic}) => ({id, label, phase, startedAt, synthetic})),
    items: items.map(({fullPath, ...publicRecord}) => publicRecord),
  });
  const notify = () => { if (!win.isDestroyed()) win.webContents.send('studio:update', snapshot()); };
  const say = message => { notice = message; notify(); };
  const setBrowse = (patch) => { Object.assign(browse, patch); notify(); };
  let libraryRead = Promise.resolve();
  const updateLibrary = () => {
    libraryRead = libraryRead.then(async () => {
      try { items = await library(roots); } catch (error) { console.error('Could not read capture library:', error); }
      notify();
    });
    return libraryRead;
  };
  const layout = () => {
    if (!browse.view || win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    browse.view.setBounds({x: RAIL, y: 0, width: Math.max(300, width - RAIL), height});
  };
  win.on('resize', layout);

  function disposeView(view) {
    if (!view) return;
    if (!win.isDestroyed()) win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close({waitForBeforeUnload: false});
  }

  // One page per camera view. Navigation stays on the camera site; no permissions, popups or downloads.
  function createSiteView(synthetic) {
    const home = synthetic ? demo.url : PUBLIC_HOME;
    const origin = synthetic ? demo.origin : PUBLIC_ORIGIN;
    const allowed = url => synthetic ? url === home : isPublicOrigin(url);
    const view = new WebContentsView({webPreferences: {partition: synthetic ? 'studio-demo' : 'studio-public',
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, backgroundThrottling: false}});
    const content = view.webContents;
    content.setWindowOpenHandler(() => ({action: 'deny'}));
    const session = content.session;
    session.setPermissionRequestHandler((_wc, _kind, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    const denyDownload = event => event.preventDefault();
    session.on('will-download', denyDownload);
    content.once('destroyed', () => session.removeListener('will-download', denyDownload));
    const guard = event => { if (event.isMainFrame && !allowed(event.url)) event.preventDefault(); };
    content.on('will-navigate', guard);
    content.on('will-redirect', guard);
    content.on('dom-ready', () => {
      content.executeJavaScriptInIsolatedWorld(CAPTURE_WORLD, [{code: pageCall(installCapture, MAX_BYTES, CHUNK_BYTES)}]).catch(() => {});
    });
    if (!synthetic) content.setZoomFactor(0.85);
    return {view, content, home, origin};
  }

  async function openBrowse(mode = browse.mode) {
    const current = ++generation;
    const synthetic = mode === 'demo';
    disposeView(browse.view);
    browse = {...browse, view: null, mode, synthetic, camera: null, phase: 'loading', armed: false, busy: false,
      stream: 0, lastStream: 0, stale: 0, previous: null, width: 0, height: 0,
      status: synthetic ? 'กำลังเปิดกล้องจำลอง…' : 'กำลังเปิดเว็บกล้องพัทยา…'};
    notify();
    try {
      if (synthetic && !demo) {
        const instance = await startDemo();
        if (current !== generation || win.isDestroyed()) { instance.close(); return; }
        demo = instance;
      }
      const site = createSiteView(synthetic);
      browse.view = site.view;
      browse.origin = site.origin;
      browse.home = site.home;
      site.content.on('render-process-gone', () => { if (current === generation && !closing) void openBrowse(); });
      win.contentView.addChildView(site.view);
      layout();
      await site.content.loadURL(site.home);
      if (current !== generation) return;
      setBrowse({phase: 'idle', status: synthetic ? 'กดเลือกกล้องจำลองในหน้าเว็บด้านขวา' : 'คลิกเลือกกล้องในเว็บด้านขวา แล้วรอภาพขึ้น'});
    } catch (error) {
      console.error('Camera site:', error.message);
      if (current === generation && !win.isDestroyed()) {
        setBrowse({phase: 'error', status: 'เปิดเว็บกล้องไม่ได้ ตรวจเครือข่าย แล้วกดโหลดเว็บใหม่'});
      }
    }
  }

  // Follow what the person clicked, and arm capture only when the active camera shows its own new, advancing stream.
  async function followBrowse() {
    const view = browse.view;
    if (!view || view.webContents.isDestroyed() || browse.busy || ['loading', 'error'].includes(browse.phase)) return;
    const content = view.webContents;
    let seen = null;
    try { seen = content.getURL() && await callCapture(content, 'observe', browse.origin); } catch { return; }
    if (view !== browse.view || browse.busy || !seen) return;
    const now = Date.now();
    if (!seen.id) {
      if (browse.camera) setBrowse({camera: null, phase: 'idle', armed: false, stream: 0, previous: null,
        status: 'คลิกเลือกกล้องในเว็บด้านขวา แล้วรอภาพขึ้น'});
      browse.lastStream = seen.stream;
      return;
    }
    if (seen.id !== browse.camera?.id) {
      browse.stale = browse.lastStream;
      browse.lastStream = seen.stream;
      browse.previous = null;
      browse.since = now;
      let supported = true;
      try { cameraCode(seen.id); } catch { supported = false; }
      setBrowse({camera: {id: seen.id, label: seen.label || (browse.synthetic ? 'กล้องจำลอง' : seen.id), supported},
        armed: false, stream: 0, width: 0, height: 0,
        phase: supported ? 'connecting' : 'unsupported',
        status: supported ? `กำลังเชื่อมต่อ ${seen.id}…` : `รหัสกล้อง ${seen.id} ไม่รองรับการบันทึก ดูภาพได้อย่างเดียว`});
      return;
    }
    browse.lastStream = seen.stream;
    if (!browse.camera.supported) return;
    if (browse.armed) {
      let intact = false;
      try { intact = seen.stream === browse.stream && await callCapture(content, 'verify') === true; } catch { /* treated as lost */ }
      if (view !== browse.view || browse.busy) return;
      if (!intact) setBrowse({armed: false, phase: 'connecting', previous: null, since: now, status: `กำลังเชื่อมต่อ ${browse.camera.id} ใหม่…`});
      return;
    }
    const previous = browse.previous;
    browse.previous = seen;
    const advancing = seen.stream && seen.stream !== browse.stale && previous && previous.stream === seen.stream &&
      seen.seconds > previous.seconds && seen.width === previous.width && seen.height === previous.height;
    if (advancing) {
      let armed = false;
      try { armed = await callCapture(content, 'arm') === true; } catch { /* retry on the next look */ }
      if (view !== browse.view || browse.busy) return;
      if (armed) {
        setBrowse({armed: true, phase: 'ready', stream: seen.stream, width: seen.width, height: seen.height,
          status: `ภาพสด ${seen.width}×${seen.height} · พร้อมบันทึก`});
        return;
      }
      if (now - browse.since > 8000) setBrowse({status: 'ดูได้ แต่ยังยืนยันแหล่งภาพสำหรับบันทึกไม่ได้'});
      return;
    }
    if (now - browse.since > NO_SIGNAL_MS && browse.phase === 'connecting') {
      setBrowse({status: `ยังไม่ได้รับภาพจาก ${browse.camera.id} อาจออฟไลน์ ลองเลือกกล้องอื่นหรือรอสักครู่`});
    }
  }

  // Confirms right now that the armed picture is still the camera the rail shows.
  async function currentSource() {
    const view = browse.view;
    if (!view || !browse.armed || browse.phase !== 'ready' || browse.busy) return null;
    try {
      const seen = await callCapture(view.webContents, 'observe', browse.origin);
      if (view !== browse.view || !seen || seen.id !== browse.camera.id || seen.stream !== browse.stream ||
          await callCapture(view.webContents, 'verify') !== true) return null;
      return {view, camera: browse.camera, synthetic: browse.synthetic};
    } catch { return null; }
  }

  async function photo() {
    const source = await currentSource();
    if (!source) return {error: 'ภาพกล้องเปลี่ยนไป รอให้ภาพขึ้นอีกครั้งแล้วลองใหม่'};
    const {view, camera, synthetic} = source;
    const content = view.webContents;
    browse.busy = true;
    say('');
    notify();
    try {
      const info = await callCapture(content, 'photo');
      await saveCapture(storage(synthetic), camera.id, 'photo', info, offset => callCapture(content, 'chunk', offset), {synthetic});
      await updateLibrary();
      say(`บันทึกภาพนิ่ง ${camera.id} แล้ว`);
    } catch (error) {
      console.error('Photo:', error.message);
      browse.armed = false;
      browse.phase = 'connecting';
      browse.previous = null;
      say('ถ่ายภาพไม่สำเร็จ รอภาพกล้องขึ้นอีกครั้งแล้วลองใหม่');
    } finally {
      if (!content.isDestroyed()) await callCapture(content, 'clear').catch(() => {});
      setBrowse({busy: false});
    }
    return {};
  }

  async function record() {
    if (recorders.size >= MAX_RECORDERS) return {error: `อัดพร้อมกันได้สูงสุด ${MAX_RECORDERS} กล้อง หยุดอย่างน้อยหนึ่งกล้องก่อน`};
    if (browse.camera && recorders.has(browse.camera.id)) return {error: `${browse.camera.id} กำลังอัดอยู่แล้ว`};
    const source = await currentSource();
    if (!source) return {error: 'ภาพกล้องเปลี่ยนไป รอให้ภาพขึ้นอีกครั้งแล้วลองใหม่'};
    const {view, camera, synthetic} = source;
    browse.busy = true;
    say('');
    try {
      await callCapture(view.webContents, 'start');
    } catch (error) {
      console.error('Record:', error.message);
      browse.armed = false;
      browse.phase = 'connecting';
      browse.previous = null;
      setBrowse({busy: false});
      return {error: 'เริ่มอัดไม่ได้ รอภาพกล้องขึ้นอีกครั้งแล้วลองใหม่'};
    }
    // The page keeps recording in the background; the person gets a fresh website view for the next camera.
    const session = {id: camera.id, label: camera.label, synthetic, view, phase: 'recording', startedAt: Date.now(),
      timer: setTimeout(() => void stopRecording(camera.id), MAX_SECONDS * 1000)};
    view.webContents.on('render-process-gone', () => void dropRecorder(session, 'ตัวเล่นของกล้องปิดลง'));
    view.setVisible(false);
    recorders.set(camera.id, session);
    browse.view = null;
    say(`เริ่มอัด ${camera.id} แล้ว เลือกกล้องถัดไปในเว็บได้เลย`);
    await openBrowse(browse.mode);
    return {};
  }

  async function dropRecorder(session, reason) {
    if (recorders.get(session.id) !== session) return;
    clearTimeout(session.timer);
    recorders.delete(session.id);
    disposeView(session.view);
    say(`${session.id}: ${reason} ไม่ได้บันทึกคลิปนี้`);
    if (closing && !recorders.size && !win.isDestroyed()) win.close();
  }

  async function stopRecording(id) {
    const session = recorders.get(id);
    if (!session || session.phase !== 'recording') return {error: 'ไม่พบการอัดของกล้องนี้'};
    clearTimeout(session.timer);
    session.phase = 'saving';
    notify();
    const content = session.view.webContents;
    let result;
    try {
      const info = await callCapture(content, 'stop');
      await saveCapture(storage(session.synthetic), id, 'video', info, offset => callCapture(content, 'chunk', offset), {synthetic: session.synthetic});
      await updateLibrary();
      result = `บันทึกคลิป ${id} แล้ว`;
    } catch (error) {
      console.error('Clip:', error.message);
      result = `บันทึกคลิป ${id} ไม่สำเร็จ สัญญาณอาจหลุดหรือไฟล์ใหญ่เกินไป`;
    } finally {
      if (recorders.get(id) === session) recorders.delete(id);
      disposeView(session.view);
    }
    say(result);
    if (closing && !recorders.size && !win.isDestroyed()) win.close();
    return {};
  }

  async function watchRecorders() {
    for (const session of [...recorders.values()]) {
      if (session.phase !== 'recording' || session.view.webContents.isDestroyed()) continue;
      let intact = false;
      try { intact = await callCapture(session.view.webContents, 'verify') === true; } catch { /* lost */ }
      if (!intact && session.phase === 'recording' && Date.now() - session.startedAt > 1200) {
        await stopRecording(session.id); // reports the interruption and discards the partial clip
      }
    }
  }

  let ticking = false;
  const ticker = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try { await followBrowse(); await watchRecorders(); } finally { ticking = false; }
  }, 500);

  const routes = {
    state: snapshot,
    select: async (id, synthetic, selected) => {
      if (!items.some(item => item.id === id && item.synthetic === synthetic && item.kind === 'video') ||
          !await selectClip(storage(synthetic), id, synthetic, selected)) return {error: 'ไม่พบคลิปที่เลือก'};
      await updateLibrary();
      return {};
    },
    photo,
    record,
    stop: id => stopRecording(typeof id === 'string' ? id : ''),
    reload: async () => { if (!browse.busy) await openBrowse(browse.mode); return {}; },
    mode: async mode => {
      if (!['public', 'demo'].includes(mode) || browse.busy) return {};
      await openBrowse(mode);
      return {};
    },
    open: async (id, synthetic) => {
      const known = items.find(item => item.id === id && item.synthetic === synthetic);
      const file = known && await artifact(storage(synthetic), id, synthetic);
      if (!file) return {error: 'ไม่พบไฟล์ที่บันทึกไว้'};
      const issue = await shell.openPath(file.fullPath);
      return issue ? {error: 'เปิดไฟล์ไม่ได้ ตรวจสอบโปรแกรมเล่นบนเครื่อง'} : {};
    },
    folder: async synthetic => {
      const root = storage(synthetic === true);
      await fs.mkdir(root, {recursive: true});
      return await shell.openPath(root) ? {error: 'เปิดโฟลเดอร์ไม่ได้'} : {};
    },
  };
  for (const [key, action] of Object.entries(routes)) {
    ipcMain.handle(`studio:${key}`, (event, ...args) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('Untrusted UI sender');
      }
      return action(...args);
    });
  }
  win.on('close', event => {
    if (recorders.size) {
      // Finish and save every clip in progress before the window goes away.
      event.preventDefault();
      closing = true;
      for (const session of recorders.values()) if (session.phase === 'recording') void stopRecording(session.id);
      return;
    }
    ++generation;
    clearInterval(ticker);
    disposeView(browse.view);
    browse.view = null;
  });
  win.on('closed', () => {
    clearInterval(ticker);
    demo?.close();
    for (const key of Object.keys(routes)) ipcMain.removeHandler(`studio:${key}`);
  });
  await win.loadFile(path.join(__dirname, 'studio', 'index.html'));
  await updateLibrary();
  if (site !== 'none') void openBrowse(site === 'demo' ? 'demo' : 'public');
  return win;
}

// Electron reports require.main as its own loader, so detect the entry script from argv instead.
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  // One Studio at a time: a second launch brings the running window to the front.
  let studio;
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
  } else {
    app.on('second-instance', () => {
      if (!studio || studio.isDestroyed()) return;
      if (studio.isMinimized()) studio.restore();
      studio.show();
      studio.focus();
    });
    runStudio({site: 'public'}).then(win => { studio = win; win.show(); win.focus(); })
      .catch(error => { console.error(error); dialog.showErrorBox('Traffic Lab', error.message); app.exit(1); });
    app.on('window-all-closed', () => app.quit());
  }
}

module.exports = {runStudio};
