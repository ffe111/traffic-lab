'use strict';

const {createServer} = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

async function startDemo() {
  const assets = new Map();
  for (const [route, name, type] of [
    ['/', 'index.html', 'text/html; charset=utf-8'], ['/scene.js', 'scene.js', 'text/javascript; charset=utf-8'],
  ]) {
    assets.set(route, {type, body: await fs.readFile(path.join(__dirname, 'demo', name))});
  }
  const server = createServer((request, response) => {
    const asset = assets.get(request.url);
    if (request.headers.host !== `127.0.0.1:${server.address().port}` || !asset || request.method !== 'GET') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {'Content-Type': asset.type, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; media-src blob: data:; base-uri 'none'; frame-ancestors 'none'"});
    response.end(asset.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {origin, url: `${origin}/`, close: () => server.close()};
}

module.exports = {startDemo};
