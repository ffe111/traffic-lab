'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const test = require('node:test');
const {PUBLIC_ORIGIN, cameraCode, isPublicOrigin, pickPublicRow, readPublicPlayer, pageCall, verifyPlayback} = require('./viewer.cjs');

test('the desktop viewer accepts a camera code, not a URL, and restricts the page origin', () => {
  assert.equal(cameraCode(), 'CC-003');
  assert.equal(cameraCode(' cc-003 '), 'CC-003');
  assert.throws(() => cameraCode('https://other.example/'));
  assert.equal(isPublicOrigin(`${PUBLIC_ORIGIN}/`), true);
  assert.equal(isPublicOrigin('https://livestream.pattaya.go.th.example/'), false);
  assert.equal(isPublicOrigin('http://livestream.pattaya.go.th/'), false);
});

test('only clicks the exact visible public camera row on the official homepage', () => {
  const clicked = [];
  const labels = ['CC-0030', 'CC-003'].map(textContent => ({textContent, closest: () => ({
    getClientRects: () => [1], click: () => clicked.push(textContent),
  })}));
  const location = {origin: PUBLIC_ORIGIN, pathname: '/'};
  const context = {location, document: {querySelectorAll: () => labels}, getComputedStyle: () => ({visibility: 'visible'})};
  const script = pageCall(pickPublicRow, 'CC-003', PUBLIC_ORIGIN);
  assert.equal(vm.runInNewContext(script, context), true);
  location.pathname = '/login';
  assert.equal(vm.runInNewContext(script, context), false);
  assert.deepEqual(clicked, ['CC-003']);
});

test('reads only ready, unpaused, visible video playback metadata', () => {
  const valid = {getClientRects: () => [1], paused: false, readyState: 4, videoWidth: 640, videoHeight: 360, currentTime: 2};
  const context = {location: {origin: PUBLIC_ORIGIN, pathname: '/'}, document: {querySelectorAll: () => [
    {...valid, paused: true, currentTime: 50}, {...valid, getClientRects: () => [], currentTime: 50}, valid,
  ]}};
  const observation = vm.runInNewContext(pageCall(readPublicPlayer, PUBLIC_ORIGIN), context);
  assert.equal(observation.seconds, 2);
  assert.equal(observation.width, 640);
});

test('a frozen player is not confirmed, while advancing playback is, without clicking twice', async () => {
  const common = {active: () => true, pause: async () => {}, chooseAttempts: 2, videoAttempts: 3};
  const sample = {seconds: 1, width: 640, height: 360};
  let attempts = 0;
  const invisible = await verifyPlayback({...common, findRow: async () => false, readPlayer: async () => assert.fail()});
  assert.equal(invisible.state, 'row-unavailable');
  const frozen = await verifyPlayback({...common, findRow: async () => true, readPlayer: async () => sample});
  assert.equal(frozen.state, 'playback-unconfirmed');
  let reads = 0;
  const working = await verifyPlayback({...common, findRow: async () => ++attempts === 2,
    readPlayer: async () => ({...sample, seconds: ++reads})});
  assert.deepEqual(working, {state: 'playing', width: 640, height: 360});
  assert.equal(attempts, 2);
  const closed = await verifyPlayback({...common, active: () => false, findRow: async () => assert.fail()});
  assert.equal(closed.state, 'closed');
});
