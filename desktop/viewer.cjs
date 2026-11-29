'use strict';

const PUBLIC_HOME = 'https://livestream.pattaya.go.th/';
const PUBLIC_ORIGIN = new URL(PUBLIC_HOME).origin;

function cameraCode(value = 'CC-003') {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{1,8}-?\d{1,5}$/.test(code)) throw new Error('ใช้รหัสกล้อง เช่น CC-003');
  return code;
}

function isPublicOrigin(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === PUBLIC_ORIGIN && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

// Serialized into the official page. It reads only the public camera list and
// clicks the matching UI row; it does not touch signaling, credentials or frames.
function pickPublicRow(code, origin) {
  if (location.origin !== origin || location.pathname !== '/') return false;
  const labels = [...document.querySelectorAll('.camera-item .camera-name')];
  const label = labels.find(node => node.textContent.trim().toUpperCase() === code);
  const row = label?.closest('.camera-item');
  if (!row || !row.getClientRects().length || getComputedStyle(row).visibility !== 'visible') return false;
  row.click();
  return true;
}

function readPublicPlayer(origin) {
  if (location.origin !== origin || location.pathname !== '/') return null;
  const player = [...document.querySelectorAll('video')].find(el =>
    el.getClientRects().length && !el.paused && el.readyState >= 2 && el.videoWidth > 0);
  return player ? {width: player.videoWidth, height: player.videoHeight, seconds: player.currentTime} : null;
}

function pageCall(fn, ...args) {
  return `(${fn.toString()})(${args.map(arg => JSON.stringify(arg)).join(',')})`;
}

async function verifyPlayback({findRow, readPlayer, active, pause, chooseAttempts = 40, videoAttempts = 44}) {
  let clicked = false;
  for (let i = 0; active() && i < chooseAttempts; i++) {
    if (await findRow()) { clicked = true; break; }
    await pause();
  }
  if (!clicked) return {state: active() ? 'row-unavailable' : 'closed'};
  let previous = null;
  for (let i = 0; active() && i < videoAttempts; i++) {
    const sample = await readPlayer();
    if (sample && previous && sample.seconds > previous.seconds && sample.width === previous.width &&
        sample.height === previous.height) return {state: 'playing', width: sample.width, height: sample.height};
    previous = sample;
    await pause();
  }
  return {state: active() ? 'playback-unconfirmed' : 'closed'};
}

module.exports = {PUBLIC_HOME, PUBLIC_ORIGIN, cameraCode, isPublicOrigin, pickPublicRow, readPublicPlayer, pageCall, verifyPlayback};
