// No internal error text reaches the browser. The real server setup and routes run over HTTP; every database query fails,
// as it does when the database cannot be reached. Run from backend/: node --test routes/serverErrors.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = 'test-only';
process.env.ALLOWED_EMAIL_DOMAIN = 'test.invalid';
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
mongoose.connect = () => new Promise(() => {}); // server.js must not reach a database or start its jobs
const app = require('../server');

const INTERNAL = 'connect ECONNREFUSED 10.0.0.5:27017 in collection "users"';
const ids = { STUDENT: '64b000000000000000000002', FACULTY: '64b000000000000000000001', ADMIN: '64b000000000000000000004' };
// Only the log in check (it reads just these two fields) gets an answer.
mongoose.Query.prototype.exec = async function () {
  const fields = Object.keys(this._fields || {}).sort().join();
  const role = Object.keys(ids).find((r) => ids[r] === String(this.getFilter()._id));
  if (this.model.modelName === 'User' && fields === 'accountStatus,role' && role) return { role, accountStatus: 'ACTIVE' };
  throw new Error(INTERNAL);
};

let server, base;
const { error: originalError } = console;
test.before(async () => {
  console.error = () => {}; // the details go to the server log; keep them out of the test output
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { console.error = originalError; server.close(); });

async function send(role, method, url, body, headers = { 'content-type': 'application/json' }) {
  const res = await fetch(base + url, {
    method, body: body instanceof FormData || typeof body === 'string' ? body : JSON.stringify(body),
    headers: { ...(body instanceof FormData ? {} : headers), authorization: `Bearer ${jwt.sign({ userId: ids[role], role }, process.env.JWT_SECRET)}` },
  });
  const text = await res.text();
  assert.match(res.headers.get('content-type') || '', /json/, `${method} ${url} did not answer with JSON: ${text.slice(0, 120)}`);
  return { status: res.status, error: JSON.parse(text).error, text };
}

test('a request the server cannot read gets a JSON reply without a stack trace', async () => {
  const bad = await send('STUDENT', 'POST', '/api/auth/google', '{"credential": oops');
  assert.equal(bad.status, 400);
  assert.equal(bad.error, 'The request could not be read. Refresh the page and try again.');
  assert.doesNotMatch(bad.text, /SyntaxError|node_modules|oops/);

  const big = await send('STUDENT', 'POST', '/api/auth/google', { credential: 'x'.repeat(200 * 1024) });
  assert.equal(big.status, 413);
  assert.equal(big.error, 'That is too large to send. Try a smaller file or less text.');
});

const X = '64b0000000000000000000a1';
const sheetRows = { rows: [{ name: 'Maria Santos', email: 'm@test.invalid' }] };
const csv = () => { const form = new FormData(); form.append('file', new Blob(['Full name,School email\nMaria Santos,m@test.invalid\n']), 'a.csv'); return form; };
const rowsForm = () => { const form = new FormData(); form.append('rows', JSON.stringify(sheetRows.rows)); return form; };
const hours = [1, 2].map((dayOfWeek) => ({ dayOfWeek, startTime: '08:00', endTime: '10:00' }));
const note = { date: '2026-12-14', startTime: '08:00', endTime: '09:00', text: 'x' };
const ROUTES = [
  ['FACULTY', 'PATCH', '/api/auth/profile', { name: 'New Name' }, 'Could not save your profile.'],
  ['FACULTY', 'POST', '/api/auth/profile/confirm-credentials', {}, 'Could not confirm your account details.'],
  ['ADMIN', 'POST', '/api/faculty/bulk/preview?template=student', csv, 'Could not read the spreadsheet.'],
  ['ADMIN', 'POST', '/api/faculty/bulk/revalidate?template=student', rowsForm, 'Could not check the edited rows.'],
  ['ADMIN', 'POST', '/api/faculty/bulk/confirm?template=student', rowsForm, 'Could not import the spreadsheet.'],
  ['FACULTY', 'POST', '/api/faculty/added-hours', { dayOfWeek: 1, startTime: '08:00', endTime: '09:00', repeat: true }, 'Could not add the hours.'],
  ['FACULTY', 'DELETE', `/api/faculty/added-hours/${X}`, {}, 'Could not remove the hours.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/verify`, {}, 'Could not approve the account.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/id`, { idValue: '2024-S00001' }, 'Could not save the ID.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/email`, { email: 'm@test.invalid' }, 'Could not change the email.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/status`, { disabled: true }, 'Could not update the account.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/profile`, { name: 'New Name' }, 'Could not save the changes.'],
  ['ADMIN', 'PATCH', `/api/faculty/users/${X}/name`, { name: 'New Name' }, 'Could not change the name.'],
  ['FACULTY', 'POST', '/api/faculty/consultation-hours', { hours }, 'Could not save the consultation hours.'],
  ['FACULTY', 'POST', `/api/faculty/notes/${ids.FACULTY}`, note, 'Could not save the note.'],
  ['FACULTY', 'PUT', `/api/faculty/notes/${X}`, note, 'Could not save the note.'],
  ['FACULTY', 'PATCH', `/api/faculty/appointment/${X}/complete`, { interventionTaken: 'x' }, 'Could not complete the consultation.'],
  ['FACULTY', 'PATCH', `/api/faculty/appointment/${X}/consultation-log`, { interventionTaken: 'x' }, 'Could not update the consultation log.'],
];
for (const [role, method, url, body, expected] of ROUTES) {
  test(`${method} ${url}: a database failure is not shown to the user`, async () => {
    const reply = await send(role, method, url, typeof body === 'function' ? body() : body);
    assert.equal(reply.error, expected);
    assert.equal(reply.status, 500);
  });
}

test('spreadsheet problems still say what is wrong with the file', async () => {
  const upload = (content, name) => {
    const form = new FormData(); form.append('file', new Blob([content]), name);
    return send('ADMIN', 'POST', '/api/faculty/bulk/preview?template=student', form);
  };
  const broken = await upload('this is not a real Excel file', 'a.xlsx');
  assert.deepEqual([broken.status, broken.error], [400, 'This file could not be opened. Save it again as .xlsx or .csv, then upload it.']);
  const empty = await upload('Full name,School email\n', 'a.csv');
  assert.deepEqual([empty.status, empty.error], [400, 'The spreadsheet is empty.']);
  const none = new FormData(); none.append('rows', '[]');
  const noRows = await send('ADMIN', 'POST', '/api/faculty/bulk/confirm?template=student', none);
  assert.equal(noRows.status, 400);
  assert.match(noRows.error, /^Send between 1 and \d+ account rows\.$/);
});

test('no route sends the text of a caught error (use sendError)', () => {
  const found = readdirSync(__dirname).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).flatMap((f) =>
    readFileSync(path.join(__dirname, f), 'utf8').split('\n')
      .map((line, i) => [line, `${f}:${i + 1}`])
      .filter(([line]) => /json\(\{ *error: *(error|err|e)\.(message|stack)\b/.test(line) && !/instanceof OcrError/.test(line)) // OcrError: sentences written for the user
      .map(([, where]) => where));
  assert.deepEqual(found, []);
});
