const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const fixture = {id: 'test-camera', name: 'CC-003', location: 'สี่แยกเพนียดช้าง', state: 'online'};

function cameraUI(clipboard, feed, Hls) {
  const nodes = new Map();
  const makeNode = () => ({
    children: [], events: {}, dataset: {}, style: {}, value: '',
    classList: {remove() {}},
    canPlayType() { return ''; }, play() { this.played = true; return Promise.resolve(); }, load() {},
    removeAttribute(name) { delete this[name]; }, pause() {}, focus() {}, select() { this.selected = true; },
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    querySelectorAll(selector) { return selector === 'button' ? this.children.map(row => row.children[0]) : []; },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, handler) { this.events[name] = handler; }
  });
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  node('run-form').elements = {mode: {value: 'demo'}, authorized: {}};
  node('live-handoff').hidden = true;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'static/traffic.js'), 'utf8'), {
    document: {getElementById: node, createElement: makeNode}, window: {Hls}, navigator: {clipboard}, AbortController,
    fetch: async url => {
      if (url === '/api/cameras') return {ok: true, json: async () => ({items: [{...fixture, live_ready: !!feed}], stale: false})};
      assert.ok(feed, 'unconfigured selection must not request a stream');
      assert.equal(url, '/api/live-feed/test-camera');
      return {ok: true, json: async () => feed};
    }
  });
  return node;
}

async function selectRow(clipboard, feed, Hls) {
  const node = cameraUI(clipboard, feed, Hls);
  // Wait for the seeded camera fetch and the asynchronous JSON read.
  await new Promise(setImmediate);
  node('cameras').children[0].children[0].events.click();
  await new Promise(setImmediate);
  return node;
}

test('clicking a listed camera reveals the official live-view handoff, not a local video', async () => {
  let copied;
  const node = await selectRow({writeText: async value => { copied = value; }});
  assert.equal(node('camera-id').value, 'CC-003');
  assert.equal(node('live-handoff').hidden, false);
  assert.equal(node('live-camera-code').value, 'CC-003');
  assert.equal(node('video').hidden, true);
  assert.equal(node('video').src, undefined);
  await node('copy-camera').events.click();
  assert.equal(copied, 'CC-003');
});

test('camera code can still be selected when browser clipboard is unavailable', async () => {
  const node = await selectRow();
  await node('copy-camera').events.click();
  assert.equal(node('live-camera-code').selected, true);
  assert.match(node('copy-feedback').textContent, /Ctrl\+C/);
});

test('configured browser video plays inline and can be disconnected', async () => {
  const feed = {kind: 'video', url: 'https://video.example.invalid/authorized.mp4'};
  const node = await selectRow(undefined, feed);
  assert.equal(node('inline-player').hidden, false);
  assert.equal(node('live-handoff').hidden, true);
  assert.equal(node('live-video').src, feed.url);
  assert.equal(node('live-video').played, true);
  node('live-toggle').events.click();
  assert.equal(node('live-video').hidden, true);
  assert.equal(node('live-video').src, undefined);
});

test('HLS on a browser without native HLS attaches hls.js and releases it on stop', async () => {
  class MockHls {
    static isSupported() { return true; }
    static Events = {MEDIA_ATTACHED: 'attached', MANIFEST_PARSED: 'manifest', ERROR: 'error'};
    constructor() { this.callbacks = {}; }
    on(event, handler) { this.callbacks[event] = handler; }
    attachMedia(video) { this.video = video; this.callbacks.attached(); }
    loadSource(url) { this.video.hlsSource = url; this.callbacks.manifest(); }
    destroy() { this.video.destroyed = true; }
  }
  const feed = {kind: 'hls', url: 'https://video.example.invalid/authorized.m3u8'};
  const node = await selectRow(undefined, feed, MockHls);
  assert.equal(node('live-video').hlsSource, feed.url);
  assert.equal(node('live-video').played, true);
  node('live-toggle').events.click();
  assert.equal(node('live-video').destroyed, true);
});
