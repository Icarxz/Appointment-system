// Reads one schedule PDF and returns its draft JSON. With OCR_URL set, the reader online does it (ocr/api/read.py on Vercel; OCR_KEY is
// its key). Without it, the Python OCR program (ocr/schedule_ocr.py) runs on this computer:
// No shell is used (arguments are an array), the PDF lives in a private temp folder that is always deleted, and the run is
// time-limited. Only one OCR runs at a time: it is CPU heavy and the server is small.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

class OcrError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Not the PDF's fault, so the message never says it is. The log says what is wrong.
const unavailable = (reason) => {
  console.error('[ocr] the schedule reader is not available:', reason);
  return new OcrError('OCR_UNAVAILABLE', 'The schedule reader is not available right now. Try again later, or enter the schedule by hand.');
};

async function readOnline(buf, { url, key, timeoutMs }) {
  let res, text;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/pdf', Authorization: `Bearer ${key}` }, body: buf, signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) {
    if (e.name === 'TimeoutError') throw new OcrError('OCR_TIMEOUT', 'Reading the PDF took too long. Try a cleaner scan.');
    throw unavailable(e.cause?.code || e.message);
  }
  if (!res.ok) throw unavailable(`it answered ${res.status}`);
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!json || typeof json !== 'object') throw new OcrError('OCR_BAD_OUTPUT', 'The schedule reader could not read this PDF.');
  return json;
}

let running = false;
const isBusy = () => running;

function runOcr(buf, opts = {}) {
  const python = opts.python || process.env.OCR_PYTHON || 'python3';
  const script = opts.script || process.env.OCR_SCRIPT || path.join(__dirname, '..', '..', 'ocr', 'schedule_ocr.py');
  const timeoutMs = opts.timeoutMs || Number(process.env.OCR_TIMEOUT_MS) || 120000;
  const maxOut = 5 * 1024 * 1024;
  const url = opts.url || (!opts.script && process.env.OCR_URL);
  if (url) return readOnline(buf, { url, key: opts.key || process.env.OCR_KEY || '', timeoutMs });

  if (running) return Promise.reject(new OcrError('OCR_BUSY', 'Another schedule is being read. Try again in a minute.'));
  running = true;
  let dir;
  // On Windows a folder can stay locked for a moment after its process exits (antivirus, indexer, the killed child's working
  // directory), and one rm attempt then fails silently and leaves the folder behind for good. Retry briefly (Node's own retry:
  // up to 10 times, 50 ms apart on EBUSY / EPERM / ENOTEMPTY).
  const done = () => { running = false; if (dir) fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }, () => {}); };

  return new Promise((resolve, reject) => {
    const finish = (fn, v) => { if (finish.called) return; finish.called = true; done(); fn(v); };
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-ocr-'));
      const pdfPath = path.join(dir, 'upload.pdf');
      fs.writeFileSync(pdfPath, buf, { mode: 0o600 });
      const child = spawn(python, [script, pdfPath], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
      let out = '', err = '', tooBig = false, timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
      child.stdout.on('data', d => { out += d; if (out.length > maxOut) { tooBig = true; child.kill('SIGKILL'); } });
      child.stderr.on('data', d => { if (err.length < 5000) err += d; }); // never forwarded: it can contain file paths
      child.on('error', e => { clearTimeout(timer); finish(reject, e.code === 'ENOENT' ? unavailable('Python is not installed on this server')
        : new OcrError('OCR_FAILED', 'The schedule reader could not start.')); });
      child.on('close', code => {
        clearTimeout(timer);
        if (timedOut) return finish(reject, new OcrError('OCR_TIMEOUT', 'Reading the PDF took too long. Try a cleaner scan.'));
        if (tooBig) return finish(reject, new OcrError('OCR_BAD_OUTPUT', 'The schedule reader returned too much data.'));
        if (code !== 0 && /ModuleNotFoundError|can't open file/.test(err)) return finish(reject, unavailable('its Python packages or program are not on this server'));
        let json;
        try { json = JSON.parse(out); } catch { json = null; }
        if (!json || typeof json !== 'object') return finish(reject, new OcrError(code === 0 ? 'OCR_BAD_OUTPUT' : 'OCR_FAILED', 'The schedule reader could not read this PDF.'));
        // The program reports an unsupported layout as { status: 'FAILED', error } with exit code 2: pass it on, the reader turns it into a message
        if (code !== 0 && json.status !== 'FAILED') return finish(reject, new OcrError('OCR_FAILED', 'The schedule reader could not read this PDF.'));
        finish(resolve, json);
      });
    } catch (e) { finish(reject, new OcrError('OCR_FAILED', 'The schedule reader could not start.')); }
  });
}

module.exports = { runOcr, isBusy, OcrError };
