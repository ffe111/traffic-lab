'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const MAX_SECONDS = 60;
const MAX_BYTES = 32 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const CAPTURE_WORLD = 1042;

// Runs in a Chromium isolated world. The remote page gets no Node or file APIs.
function installCapture(maxBytes, chunkBytes) {
  let source, recording, result;
  // The viewer lets the person click around the site, so source identity (same <video>,
  // same MediaStream, same live track) is what proves the picture is still the armed camera.
  const streamIds = new WeakMap();
  let streamCount = 0;
  const streamId = stream => {
    if (!streamIds.has(stream)) streamIds.set(stream, ++streamCount);
    return streamIds.get(stream);
  };
  const visible = video => video.isConnected && video.getClientRects().length &&
    getComputedStyle(video).visibility === 'visible';
  const usable = () => {
    if (!source || !visible(source.video) || source.video.paused || source.video.readyState < 2 ||
        source.video.srcObject !== source.stream || source.track.readyState !== 'live') return false;
    const tracks = source.stream.getVideoTracks();
    return tracks.length === 1 && tracks[0] === source.track;
  };
  const dimensions = () => ({width: source.video.videoWidth, height: source.video.videoHeight});
  const publish = (blob, info) => {
    if (!blob || !blob.size || blob.size > maxBytes) throw new Error('Capture is empty or exceeds the file limit');
    result = blob;
    return {...info, bytes: blob.size};
  };
  const waitForFrame = async video => {
    // WebContentsView can keep decoding while Chromium skips compositor callbacks
    // (for example, when the app is covered). Accept a decoded frame in either case.
    const decoded = () => Math.max(video.webkitDecodedFrameCount || 0,
      video.getVideoPlaybackQuality?.().totalVideoFrames || 0);
    const before = decoded();
    await new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timeout);
        clearInterval(poll);
        if (frame !== undefined) video.cancelVideoFrameCallback(frame);
        if (error) reject(error); else resolve();
      };
      const frame = video.requestVideoFrameCallback?.(() => finish());
      const poll = setInterval(() => { if (decoded() > before) finish(); }, 80);
      const timeout = setTimeout(() => finish(new Error('No new video frame')), 2400);
    });
  };
  globalThis.trafficCapture = {
    // One consistent look at the page: which row is active and which stream is playing.
    observe(origin) {
      if (location.origin !== origin) return null;
      const video = [...document.querySelectorAll('video')].find(el => visible(el) && !el.paused &&
        el.readyState >= 2 && el.videoWidth > 0);
      // A camera picked on the map plays inside a map popup titled "place - CODE"; one picked in
      // the side list marks its row active. Identify the camera by where the playing video sits.
      const heading = popup => {
        const line = popup?.innerText.split(/\r?\n/).map(text => text.trim()).find(text => / - [A-Z]{1,8}-?\d{1,5}$/.test(text));
        const match = line && /^(.*) - ([A-Z]{1,8}-?\d{1,5})$/.exec(line);
        return match ? {id: match[2], label: match[1].trim()} : {id: '', label: ''};
      };
      const rowInfo = () => {
        const row = document.querySelector('.camera-item-active');
        return {id: row?.querySelector('.camera-name')?.textContent.trim() ?? '',
          label: row?.querySelector('.camera-location')?.textContent.trim() ?? ''};
      };
      const popup = document.querySelector('.leaflet-popup-content');
      const who = video ? (video.closest('.leaflet-popup-content') ? heading(popup) : rowInfo())
        : (rowInfo().id ? rowInfo() : heading(popup));
      return {...who, width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0, seconds: video?.currentTime ?? 0,
        stream: video?.srcObject instanceof MediaStream ? streamId(video.srcObject) : 0};
    },
    verify() { return usable(); },
    arm() {
      const players = [...document.querySelectorAll('video')].filter(video => visible(video) && !video.paused &&
        video.videoWidth && video.readyState >= 2 && video.srcObject instanceof MediaStream);
      if (players.length !== 1) return false;
      const video = players[0], stream = video.srcObject;
      const tracks = stream.getVideoTracks();
      if (tracks.length !== 1 || tracks[0].readyState !== 'live') return false;
      source = {video, stream, track: tracks[0]};
      return true;
    },
    async photo() {
      if (!usable()) throw new Error('Selected camera is no longer verified');
      await waitForFrame(source.video);
      if (!usable()) throw new Error('Selected camera changed');
      const capturedAt = new Date().toISOString();
      const size = dimensions();
      const canvas = Object.assign(document.createElement('canvas'), size);
      canvas.getContext('2d').drawImage(source.video, 0, 0);
      return publish(await new Promise(resolve => canvas.toBlob(resolve, 'image/png')),
        {...size, started_at: capturedAt, ended_at: capturedAt});
    },
    start() {
      if (!usable() || recording) throw new Error('Selected camera unavailable or already recording');
      // MP4 (H.264) plays everywhere, so it comes first. WebM stays as the fallback for machines without an H.264 encoder.
      const type = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']
        .find(mime => MediaRecorder.isTypeSupported(mime));
      if (!type) throw new Error('No video encoder available');
      const container = type.startsWith('video/mp4') ? 'mp4' : 'webm';
      // The only input track is the chosen camera's video; never capture audio or the desktop.
      const recorder = new MediaRecorder(new MediaStream([source.track]), {mimeType: type, videoBitsPerSecond: 2_000_000});
      const info = {...dimensions(), container, started_at: new Date().toISOString()};
      const chunks = [];
      let bytes = 0, invalid = false;
      let timer;
      const done = new Promise(resolve => {
        recorder.ondataavailable = ({data}) => {
          bytes += data.size;
          if (bytes > maxBytes || !usable()) {
            invalid = true;
            if (recorder.state !== 'inactive') recorder.stop();
          } else if (data.size) chunks.push(data);
        };
        recorder.onerror = () => { invalid = true; };
        recorder.onstop = () => {
          clearInterval(timer);
          resolve(invalid || !usable() ? null : {blob: new Blob(chunks, {type: `video/${container}`}),
            info: {...info, ended_at: new Date().toISOString()}});
        };
      });
      recorder.start(500);
      timer = setInterval(() => {
        if (!usable()) {
          invalid = true;
          if (recorder.state !== 'inactive') recorder.stop();
        }
      }, 250);
      recording = {recorder, done};
      return true;
    },
    async stop() {
      if (!recording) throw new Error('No recording to stop');
      const {recorder, done} = recording;
      if (recorder.state !== 'inactive') recorder.stop();
      let timeout;
      try {
        const completed = await Promise.race([done, new Promise(resolve => { timeout = setTimeout(resolve, 3000, null); })]);
        if (!completed) throw new Error('Recording interrupted, source changed, or file too large');
        return publish(completed.blob, completed.info);
      } finally {
        clearTimeout(timeout);
        recording = null;
      }
    },
    async chunk(offset) {
      if (!result || !Number.isSafeInteger(offset) || offset < 0 || offset >= result.size) throw new Error('Invalid capture offset');
      const part = new Uint8Array(await result.slice(offset, offset + chunkBytes).arrayBuffer());
      let text = '';
      for (let i = 0; i < part.length; i += 8192) text += String.fromCharCode(...part.subarray(i, i + 8192));
      return btoa(text);
    },
    clear() { result = null; },
  };
}

function callCapture(content, method, ...args) {
  const code = `globalThis.trafficCapture[${JSON.stringify(method)}](${args.map(arg => JSON.stringify(arg)).join(',')})`;
  return content.executeJavaScriptInIsolatedWorld(CAPTURE_WORLD, [{code}]);
}

async function saveCapture(root, camera, kind, info, readChunk, {synthetic = false} = {}) {
  const isPhoto = kind === 'photo';
  if (!/^[A-Z]{1,8}-?\d{1,5}$/.test(camera) || (!isPhoto && kind !== 'video') ||
      (!isPhoto && !['mp4', 'webm'].includes(info.container)) || !Number.isSafeInteger(info.bytes) || info.bytes < 1 || info.bytes > MAX_BYTES ||
      ![info.width, info.height].every(v => Number.isInteger(v) && v > 0 && v <= 8192) ||
      ![info.started_at, info.ended_at].every(v => typeof v === 'string' && Number.isFinite(Date.parse(v))) ||
      Date.parse(info.started_at) > Date.parse(info.ended_at)) throw new Error('Invalid capture metadata');
  const slug = `${camera}_${new Date(info.started_at).toISOString().replace(/[:.]/g, '-')}_${randomUUID().slice(0, 8)}`;
  await fs.mkdir(root, {recursive: true});
  const stage = await fs.mkdtemp(path.join(root, '.partial-'));
  try {
    const filename = isPhoto ? 'frame.png' : `clip.${info.container}`;
    const file = await fs.open(path.join(stage, filename), 'wx');
    try {
      for (let offset = 0; offset < info.bytes; offset += CHUNK_BYTES) {
        const encoded = await readChunk(offset);
        const expected = Math.min(CHUNK_BYTES, info.bytes - offset);
        if (typeof encoded !== 'string' || encoded.length !== 4 * Math.ceil(expected / 3)) throw new Error('Incorrect capture chunk length');
        const bytes = Buffer.from(encoded, 'base64');
        if (bytes.length !== expected) throw new Error('Incomplete capture chunk');
        if (offset === 0) {
          // PNG starts with its signature, WebM with the EBML header, MP4 with an `ftyp` box after a 4-byte size.
          const [magic, at] = isPhoto ? ['89504e470d0a1a0a', 0] : info.container === 'mp4' ? ['66747970', 4] : ['1a45dfa3', 0];
          const expectedBytes = Buffer.from(magic, 'hex');
          if (!bytes.subarray(at, at + expectedBytes.length).equals(expectedBytes)) throw new Error('Unexpected capture format');
        }
        const {bytesWritten} = await file.write(bytes, 0, bytes.length, offset);
        if (bytesWritten !== expected) throw new Error('Incomplete file write');
      }
    } finally {
      await file.close();
    }
    await fs.writeFile(path.join(stage, 'metadata.json'), JSON.stringify({
      camera_id: camera, kind, filename, started_at_utc: new Date(info.started_at).toISOString(),
      ended_at_utc: new Date(info.ended_at).toISOString(), width: info.width, height: info.height,
      bytes: info.bytes, audio: false, redacted: false, synthetic,
    }, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
    const output = path.join(root, slug);
    await fs.rename(stage, output);
    return output;
  } catch (error) {
    await fs.rm(stage, {recursive: true, force: true});
    throw error;
  }
}

module.exports = {installCapture, callCapture, saveCapture, MAX_BYTES, MAX_SECONDS, CHUNK_BYTES, CAPTURE_WORLD};
