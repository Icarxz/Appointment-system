// Owner decision Dec 27, 2026: the Admin may import a schedule PDF for a Dean account (the Admin's picker lists Deans;
// before, the server answered "Faculty account not found."). Faculty and the Dean still import only for their own
// account. The real /preview route runs over HTTP; the database and the PDF reader are replaced.
// Run from backend/: node --test routes/adminImportDean.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const ADMIN = '64b000000000000000000031', DEAN = '64b000000000000000000032', FACULTY = '64b000000000000000000033', STUDENT = '64b000000000000000000034', DEAN2 = '64b000000000000000000035';
const people = {
  [ADMIN]: { _id: ADMIN, name: 'Sample Admin', role: 'ADMIN', accountStatus: 'ACTIVE' },
  [DEAN]: { _id: DEAN, name: 'Sample Dean', role: 'DEAN', accountStatus: 'ACTIVE' },
  [DEAN2]: { _id: DEAN2, name: 'Sample Dean Two', role: 'DEAN', accountStatus: 'ACTIVE' },
  [FACULTY]: { _id: FACULTY, name: 'Sample Faculty', role: 'FACULTY', accountStatus: 'ACTIVE' },
  [STUDENT]: { _id: STUDENT, name: 'Sample Student', role: 'STUDENT', accountStatus: 'ACTIVE', onboardingComplete: true },
};
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, limit: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const roleMatches = (role, want) => (want && want.$in ? want.$in.includes(role) : role === want);
const User = require('../models/User');
User.findById = (id) => query(people[String(id)] || null);
User.findOne = (f) => query(people[String(f._id)] && roleMatches(people[String(f._id)].role, f.role) ? people[String(f._id)] : null);
User.find = () => query([]);
const ScheduleImport = require('../models/ScheduleImport');
ScheduleImport.find = () => query([]);
require('../utils/ocrRunner').runOcr = async () => ({ status: 'OK', classes: [], consultationHours: [], metadata: {}, workload: {} });

const app = express().use(express.json()).use('/api/schedule-import', require('./scheduleImport'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/schedule-import`; });
test.after(() => server.close());

let n = 0; // a different (invented) file each time
const preview = async (user, facultyId) => {
  const res = await fetch(`${base}/preview?facultyId=${facultyId}`, { method: 'POST',
    headers: { 'content-type': 'application/pdf', authorization: `Bearer ${jwt.sign({ userId: user, role: people[user].role }, process.env.JWT_SECRET)}` },
    body: Buffer.from(`%PDF-1.4\n% sample ${n++}\n1 0 obj << /Type /Page >> endobj\n%%EOF\n`) });
  return { status: res.status, body: await res.json() };
};

test('the Admin can read a schedule PDF for a Dean account, as for a faculty account', async () => {
  assert.equal((await preview(ADMIN, DEAN)).status, 200);
  assert.equal((await preview(ADMIN, FACULTY)).status, 200);
});

test('the Admin still cannot import for a student (or a missing) account', async () => {
  assert.deepEqual(await preview(ADMIN, STUDENT), { status: 404, body: { error: 'Faculty account not found.' } });
  assert.equal((await preview(ADMIN, '64b0000000000000000000ff')).status, 404);
});

test('faculty and the Dean still import only for their own account', async () => {
  assert.equal((await preview(DEAN, DEAN)).status, 200);
  assert.equal((await preview(FACULTY, FACULTY)).status, 200);
  assert.equal((await preview(DEAN, DEAN2)).status, 403);
  assert.equal((await preview(DEAN, FACULTY)).status, 403);
  assert.equal((await preview(FACULTY, DEAN)).status, 403);
});
