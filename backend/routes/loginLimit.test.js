// The log in limit counts each visitor on their own, also behind Render and Cloudflare. The real server setup and the real
// log in route run over HTTP; no database is used (an empty request is refused before any lookup).
// Run from backend/: node --test routes/loginLimit.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
process.env.GOOGLE_CLIENT_ID = 'test-only';
const mongoose = require('mongoose');
mongoose.connect = () => new Promise(() => {}); // server.js must not reach a database or start its jobs
const app = require('../server');

const CLOUDFLARE = '172.68.10.5', RENDER = '10.20.30.40'; // what the two proxies add after the visitor's address
let server, url;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  url = `http://127.0.0.1:${server.address().port}/api/auth/google`;
});
test.after(() => server.close());

// Sends n empty log ins; returns how many were stopped by the limit.
async function logIns(n, chainFor) {
  let stopped = 0;
  for (let i = 0; i < n; i++) {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': chainFor(i) }, body: '{}' });
    await res.arrayBuffer();
    assert.ok([400, 429].includes(res.status), `unexpected status ${res.status}`);
    if (res.status === 429) stopped++;
  }
  return stopped;
}
const chain = (...seen) => [...seen, CLOUDFLARE, RENDER].join(', ');

test('300 log ins from one address (a campus Wi-Fi) are allowed in 15 minutes, the next one is not', async () => {
  assert.equal(await logIns(300, () => chain('203.0.113.1')), 0);
  assert.equal(await logIns(1, () => chain('203.0.113.1')), 1);
});

test('a visitor at another address is not affected by someone who reached the limit', async () => {
  assert.equal(await logIns(301, () => chain('203.0.113.2')), 1);
  assert.equal(await logIns(1, () => chain('203.0.113.3')), 0);
});

test('a made-up address sent by the visitor does not get around the limit', async () => {
  assert.equal(await logIns(301, (i) => chain(`198.51.100.${i % 250}`, '203.0.113.4')), 1);
});
