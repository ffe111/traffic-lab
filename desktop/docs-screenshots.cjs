'use strict';

// Regenerates the README screenshots in docs/images/ with `npm run docs:screenshots`.
// Uses the simulated cameras for anything with live video, so no real camera footage is published.
// The real website is captured only in its idle state (map and list, no video).
// Windows only: it copies the visible window from the screen at 100% display scaling.
const {app, screen} = require('electron');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const {runStudio} = require('./studio.cjs');

const OUT = path.resolve(__dirname, '..', 'docs', 'images');

function grab(win, name) {
  const bounds = win.getContentBounds();
  if (screen.getDisplayMatching(win.getBounds()).scaleFactor !== 1) {
    throw new Error('Set the display scaling to 100% and run again.');
  }
  const script = `Add-Type -AssemblyName System.Drawing
$bitmap = New-Object System.Drawing.Bitmap ${bounds.width}, ${bounds.height}
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen(${bounds.x}, ${bounds.y}, 0, 0, $bitmap.Size)
$bitmap.Save('${path.join(OUT, name)}', [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $bitmap.Dispose()`;
  execFileSync('powershell', ['-NoProfile', '-Command', script]);
  console.log(`wrote docs/images/${name}`);
}

async function session(site, body) {
  const win = await runStudio({site});
  win.setContentSize(1500, 900);
  win.setPosition(20, 20);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.show();
  win.focus();
  win.moveTop();
  const execute = code => win.webContents.executeJavaScript(code);
  const state = () => execute('window.traffic.state()');
  const until = async (probe, title) => {
    for (let i = 0; i < 200; i++) {
      if (await probe()) return;
      await sleep(300);
    }
    throw new Error(`Timed out: ${title}`);
  };
  const browser = () => win.contentView.children.find(view => view.webContents !== win.webContents && view.getVisible()).webContents;
  const choose = code => until(() => browser().executeJavaScript(
    `(() => { const row = document.querySelector('[data-camera=${code}]'); row?.click(); return Boolean(row); })()`), `row ${code}`);
  const ready = code => until(async () => {
    const now = await state();
    return now.phase === 'ready' && now.camera?.id === code;
  }, `${code} ready`);
  try {
    await until(async () => (await state()).phase === 'idle', 'website open');
    await body({execute, state, until, choose, ready, shot: name => grab(win, name)});
  } finally {
    win.destroy();
  }
}

// One Electron run per website, because a second Studio window in the same run fails to load.
const target = process.argv[2];
app.whenReady().then(async () => {
  if (!['public', 'demo'].includes(target)) throw new Error('Use: docs-screenshots public | demo');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'traffic-docs-'));
  app.setPath('videos', base);
  fs.mkdirSync(OUT, {recursive: true});
  try {
    if (target === 'public') {
      await session('public', async ({shot}) => {
        await sleep(8000);
        shot('studio-overview.png');
      });
    } else {
      await session('demo', async ({execute, state, until, choose, ready, shot}) => {
        await sleep(800);
        await choose('SIM-001');
        await ready('SIM-001');
        await sleep(800);
        shot('camera-ready.png');
        await execute(`document.getElementById('photo').click()`);
        await until(async () => (await state()).items.length === 1, 'photo saved');
        await execute(`document.getElementById('start').click()`);
        await until(async () => (await state()).recorders.length === 1, 'first recording');
        await until(async () => (await state()).phase === 'idle', 'fresh website');
        await choose('SIM-002');
        await ready('SIM-002');
        await sleep(4500);
        shot('multi-recording.png');
      });
    }
  } finally {
    fs.rmSync(base, {recursive: true, force: true});
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
