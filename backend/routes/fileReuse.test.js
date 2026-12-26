// CCIS Sync 11: a PDF already imported for another account is refused at /preview (before it is read) and at /confirm;
// the same account only gets a note. The real routes run over HTTP; the database and the PDF reader are replaced.
// Run from backend/: node --test routes/fileReuse.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const ME = '64b000000000000000000002', OTHER = '64b000000000000000000003', ADMIN = '64b000000000000000000001';
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, limit: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const people = {
  [ME]: { _id: ME, name: 'Test Faculty One', role: 'FACULTY', accountStatus: 'ACTIVE' },
  [OTHER]: { _id: OTHER, name: 'Test Faculty Two', role: 'FACULTY', accountStatus: 'ACTIVE' },
  [ADMIN]: { _id: ADMIN, name: 'Test Admin', role: 'ADMIN', accountStatus: 'ACTIVE' },
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF\n');
const HASH = crypto.createHash('sha256').update(PDF).digest('hex');

let earlier, ocrCalls;
const User = require('../models/User');
User.findById = (id) => query(people[String(id)] || null);
const roleMatches = (role, want) => (want && want.$in ? want.$in.includes(role) : role === want);
User.findOne = (f) => query(people[String(f._id)] && roleMatches(people[String(f._id)].role, f.role) ? people[String(f._id)] : null);
User.find = (f) => query(f._id.$in.map((id) => people[id]).filter(Boolean));
const ScheduleImport = require('../models/ScheduleImport');
ScheduleImport.find = (f) => query(f.fileHash === HASH ? earlier : []);
ScheduleImport.create = async () => { throw new Error('must not save'); };
const ocr = require('../utils/ocrRunner');
ocr.runOcr = async () => { ocrCalls += 1; return { status: 'OK', classes: [], consultationHours: [], metadata: {}, workload: {} }; };

const app = express().use(express.json()).use('/api/schedule-import', require('./scheduleImport'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/schedule-import`; });
test.after(() => server.close());
test.beforeEach(() => { earlier = []; ocrCalls = 0; });

const token = (user) => jwt.sign({ userId: user, role: people[user].role }, process.env.JWT_SECRET);
async function preview(user, facultyId = ME) {
  const res = await fetch(`${base}/preview?facultyId=${facultyId}`, { method: 'POST', headers: { 'content-type': 'application/pdf', authorization: `Bearer ${token(user)}` }, body: PDF });
  return { status: res.status, body: await res.json() };
}
async function confirm(user, fileHash = HASH) {
  const res = await fetch(`${base}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token(user)}` },
    body: JSON.stringify({ facultyId: ME, classes: [], consultationHours: [], metadata: {}, workload: {}, fileHash, newSchedule: { name: 'Test' } }) });
  return { status: res.status, body: await res.json() };
}

test('a file another faculty member already imported is refused before it is read, without their name', async () => {
  earlier = [{ facultyId: OTHER, status: 'ACTIVE', effectivityDate: '2026-08-10' }];
  const { status, body } = await preview(ME);
  assert.deepEqual([status, body.code, ocrCalls], [409, 'FILE_ALREADY_IMPORTED', 0]);
  assert.equal(body.error, 'This file was already imported for another account. If it is your schedule, contact the System Administrator.');
  assert.doesNotMatch(JSON.stringify(body), /Test Faculty Two|64b000000000000000000003/);
});

test('the Admin is told whose file it is', async () => {
  earlier = [{ facultyId: OTHER, status: 'SUPERSEDED', effectivityDate: '2026-08-10' }];
  const { status, body } = await preview(ADMIN);
  assert.equal(status, 409);
  assert.match(body.error, /Test Faculty Two/);
});

test('the same file for the same account is read, with a note', async () => {
  earlier = [{ facultyId: ME, status: 'ACTIVE', effectivityDate: '2026-06-01' }];
  const { status, body } = await preview(ME);
  assert.deepEqual([status, body.fileHash, body.alreadyImported, ocrCalls], [200, HASH, { effectivityDate: '2026-06-01' }, 1]);
});

test('a file that was only rolled back or failed elsewhere is not refused', async () => {
  earlier = [{ facultyId: OTHER, status: 'ROLLED_BACK', effectivityDate: '2026-08-10' }, { facultyId: OTHER, status: 'FAILED', effectivityDate: '2026-08-10' }];
  assert.equal((await preview(ME)).status, 200);
});

test('saving is refused too when another account has imported the file meanwhile', async () => {
  earlier = [{ facultyId: OTHER, status: 'ACTIVE', effectivityDate: '2026-08-10' }];
  const { status, body } = await confirm(ME);
  assert.deepEqual([status, body.code], [409, 'FILE_ALREADY_IMPORTED']);
});
