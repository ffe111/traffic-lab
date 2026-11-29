'use strict';

const buttons = [...document.querySelectorAll('.camera-item')];
const video = document.querySelector('#feed');
const status = document.querySelector('#status');
let peers = [], timer;

function cleanup() {
  clearInterval(timer);
  for (const peer of peers) {
    for (const sender of peer.getSenders()) sender.track?.stop();
    peer.close();
  }
  peers = [];
}

function renderTraffic(ctx, seconds, code) {
  ctx.fillStyle = '#456459';
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = '#26343b';
  ctx.fillRect(0, 57, 640, 258);
  ctx.fillStyle = '#839696';
  ctx.fillRect(0, 56, 640, 4);
  ctx.fillRect(0, 313, 640, 4);
  ctx.fillStyle = '#e4b949';
  ctx.fillRect(0, 183, 640, 2);
  ctx.fillRect(0, 188, 640, 2);
  ctx.fillStyle = '#72858a';
  for (let x = 0; x < 640; x += 56) {
    ctx.fillRect(x, 121, 31, 3);
    ctx.fillRect(x, 250, 31, 3);
  }
  const cars = [[93, 88, 0, 51, '#35bda2'], [153, 64, 210, 62, '#edbf5d'], [220, -91, 550, 41, '#71aaf1'],
    [279, -57, 470, 69, '#e17f72'], [153, 64, 500, 30, '#d8e6e5']];
  for (const [y, speed, phase, length, color] of cars) {
    const x = ((seconds * speed + phase + (code === 'SIM-002' ? 300 : 0)) % 770 + 770) % 770 - 100;
    ctx.fillStyle = '#16272d';
    ctx.fillRect(x - 4, y - 10, length + 8, 27);
    ctx.fillStyle = color;
    ctx.fillRect(x, y - 13, length, 26);
    ctx.fillStyle = '#304e5a';
    ctx.fillRect(x + (speed > 0 ? length - 17 : 6), y - 9, 10, 18);
  }
  ctx.font = 'bold 15px monospace';
  ctx.fillStyle = '#10222c';
  ctx.fillRect(12, 12, 224, 27);
  ctx.fillStyle = '#b8f4d7';
  ctx.fillText(`${code} / SYNTHETIC ${seconds.toFixed(1)}s`, 20, 31);
}

async function start(code) {
  cleanup();
  video.srcObject = null;
  for (const button of buttons) button.classList.toggle('camera-item-active', button.dataset.camera === code);
  status.textContent = 'กำลังเชื่อมต่อ WebRTC บนเครื่องนี้…';
  try {
    const canvas = Object.assign(document.createElement('canvas'), {width: 640, height: 360});
    const ctx = canvas.getContext('2d');
    const started = performance.now();
    renderTraffic(ctx, 0, code);
    timer = setInterval(() => renderTraffic(ctx, (performance.now() - started) / 1000, code), 50);
    const stream = canvas.captureStream(20);
    const sender = new RTCPeerConnection({iceServers: []});
    const receiver = new RTCPeerConnection({iceServers: []});
    peers = [sender, receiver];
    const gather = async peer => {
      if (peer.iceGatheringState === 'complete') return;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('ICE gathering timed out')), 5000);
        const changed = () => {
          if (peer.iceGatheringState !== 'complete') return;
          peer.removeEventListener('icegatheringstatechange', changed);
          clearTimeout(timeout);
          resolve();
        };
        peer.addEventListener('icegatheringstatechange', changed);
      });
    };
    video.addEventListener('playing', () => { status.textContent = '● กำลังเล่นผ่าน WebRTC บนเครื่องนี้'; }, {once: true});
    receiver.ontrack = ({streams}) => { video.srcObject = streams[0]; };
    sender.addTrack(stream.getVideoTracks()[0], stream);
    await sender.setLocalDescription(await sender.createOffer());
    await gather(sender);
    await receiver.setRemoteDescription(sender.localDescription);
    await receiver.setLocalDescription(await receiver.createAnswer());
    await gather(receiver);
    await sender.setRemoteDescription(receiver.localDescription);
  } catch (error) {
    status.textContent = `เปิดภาพจำลองไม่สำเร็จ: ${error.message}`;
    cleanup();
  }
}
for (const button of buttons) button.addEventListener('click', () => void start(button.dataset.camera));
addEventListener('pagehide', cleanup, {once: true});
