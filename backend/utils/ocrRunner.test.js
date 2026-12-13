const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runOcr, isBusy } = require('./ocrRunner');

// Fake "OCR programs": small Node scripts run through process.execPath, so no Python is needed
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ocr-'));
const script = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
const ok = script('ok.js', `const fs=require('fs');const p=process.argv[2];console.log(JSON.stringify({status:'OK',bytes:fs.readFileSync(p).length,pdf:p}));`);
const bad = script('bad.js', `console.log('not json');`);
const crash = script('crash.js', `process.exit(1);`);
const failed = script('failed.js', `console.log(JSON.stringify({status:'FAILED',error:'layout'}));process.exit(2);`);
const slow = script('slow.js', `setTimeout(()=>{},60000);`);
const opts = s => ({ python: process.execPath, script: s });
const tmpNow = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('sched-ocr-'));
// The system temp folder is shared: a stale folder from an older or crashed run, or another test process running OCR at the
// same time, must not fail these tests. Only folders that appear DURING a test and stay are a leak.
let before = new Set();
const snapshot = () => { before = new Set(tmpNow()); };
const tmpLeft = () => tmpNow().filter(n => !before.has(n));

test('returns the program output, passes the PDF by path, and deletes the temp folder', async () => {
  snapshot();
  const out = await runOcr(Buffer.from('hello'), opts(ok));
  assert.strictEqual(out.bytes, 5);
  await new Promise(r => setTimeout(r, 500));
  assert.strictEqual(fs.existsSync(out.pdf), false);
  assert.strictEqual(tmpLeft().length, 0);
  assert.strictEqual(isBusy(), false);
});
test('typed errors: bad output, crash, missing interpreter', async () => {
  await assert.rejects(runOcr(Buffer.from('x'), opts(bad)), { code: 'OCR_BAD_OUTPUT' });
  await assert.rejects(runOcr(Buffer.from('x'), opts(crash)), { code: 'OCR_FAILED' });
  await assert.rejects(runOcr(Buffer.from('x'), { python: '/no/such/python', script: ok }), { code: 'OCR_UNAVAILABLE' });
  assert.strictEqual(isBusy(), false);
});
test('a FAILED draft (unsupported layout) is passed through, not thrown', async () => {
  const out = await runOcr(Buffer.from('x'), opts(failed));
  assert.strictEqual(out.status, 'FAILED');
});
test('timeout kills the program and cleans up', async () => {
  snapshot();
  await assert.rejects(runOcr(Buffer.from('x'), { ...opts(slow), timeoutMs: 300 }), { code: 'OCR_TIMEOUT' });
  await new Promise(r => setTimeout(r, 500));   // a slow disk or Windows lock gets a moment; the rm retries up to ~0.5 s
  assert.strictEqual(tmpLeft().length, 0);
  assert.strictEqual(isBusy(), false);
});
test('only one run at a time', async () => {
  const first = runOcr(Buffer.from('x'), { ...opts(slow), timeoutMs: 400 });
  await assert.rejects(runOcr(Buffer.from('x'), opts(ok)), { code: 'OCR_BUSY' });
  await assert.rejects(first, { code: 'OCR_TIMEOUT' });
});

// ---- The reader online (ocr/api/read.py on Vercel), used when OCR_URL is set ----
const http = require('http');
const online = (t, answer) => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => answer(req, res, Buffer.concat(chunks)));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api/read`));
});
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const quiet = async (work) => { const real = console.error; const lines = []; console.error = (...a) => lines.push(a.join(' ')); try { await work(); } finally { console.error = real; } return lines; };

test('online: sends the PDF with the key and returns the draft', { timeout: 5000 }, async (t) => {
  const s = await online(t, (req, res, body) => json(res, 200, { status: 'DRAFT_NEEDS_REVIEW', got: body.toString(), type: req.headers['content-type'], auth: req.headers.authorization }));
  const out = await runOcr(Buffer.from('%PDF-hello'), { url: s, key: 'abc' });
  assert.deepStrictEqual(out, { status: 'DRAFT_NEEDS_REVIEW', got: '%PDF-hello', type: 'application/pdf', auth: 'Bearer abc' });
});
test('online: two PDFs can be read at the same time', { timeout: 5000 }, async (t) => {
  const s = await online(t, (req, res, body) => setTimeout(() => json(res, 200, { status: 'OK', got: body.toString() }), 100));
  const both = await Promise.all(['a', 'b'].map((x) => runOcr(Buffer.from(x), { url: s, key: 'k' })));
  assert.deepStrictEqual(both.map((d) => d.got), ['a', 'b']);
});
test('online: a FAILED draft is passed through, not thrown', { timeout: 5000 }, async (t) => {
  const s = await online(t, (req, res) => json(res, 200, { status: 'FAILED', error: 'layout' }));
  const out = await runOcr(Buffer.from('x'), { url: s, key: 'k' });
  assert.strictEqual(out.status, 'FAILED');
});
test('online: a refused key, a broken reader and no connection all read as "not available", and the log says why', { timeout: 5000 }, async (t) => {
  const s = await online(t, (req, res) => json(res, 401, { error: 'wrong key' }));
  const lines = await quiet(() => assert.rejects(runOcr(Buffer.from('x'), { url: s, key: 'wrong' }), { code: 'OCR_UNAVAILABLE', message: /not available right now/ }));
  assert.match(lines.join('\n'), /401/);
  assert.doesNotMatch(lines.join('\n'), /wrong$|Bearer/);
  await quiet(() => assert.rejects(runOcr(Buffer.from('x'), { url: 'http://127.0.0.1:1/api/read', key: 'k' }), { code: 'OCR_UNAVAILABLE' }));
});
test('online: too slow, and an answer that is not a draft', { timeout: 5000 }, async (t) => {
  const slowServer = await online(t, () => {});
  await assert.rejects(runOcr(Buffer.from('x'), { url: slowServer, key: 'k', timeoutMs: 200 }), { code: 'OCR_TIMEOUT' });
  const s = await online(t, (req, res) => { res.writeHead(200); res.end('<html>'); });
  await assert.rejects(runOcr(Buffer.from('x'), { url: s, key: 'k' }), { code: 'OCR_BAD_OUTPUT' });
});
test('a server without the Python packages or the program says "not available", it does not blame the PDF', async () => {
  const noPackages = script('nopkg.js', `console.error("ModuleNotFoundError: No module named 'cv2'");process.exit(1);`);
  const noProgram = script('noprog.js', `console.error("python3: can't open file '/x/schedule_ocr.py': [Errno 2] No such file or directory");process.exit(2);`);
  for (const s of [noPackages, noProgram]) {
    await quiet(() => assert.rejects(runOcr(Buffer.from('x'), opts(s)), { code: 'OCR_UNAVAILABLE', message: /not available right now/ }));
  }
});
