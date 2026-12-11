// Correcting a "missed" mark by completing the consultation (owner decision, Dec 11 2026). The real route and login check
// run over HTTP; only the database calls are replaced. Run from backend/: node --test routes/correctMissed.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY_ID = '64b000000000000000000001';
const APT_ID = '64b0000000000000000000a1';
const sent = [], logged = [];

// Replace what the route uses before the router is loaded (it takes these functions when it loads).
Object.assign(require('../utils/notify'), { notify: async (userId, n) => { sent.push(n); }, resolveStudentId: async () => 'S1' });
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async (apt, type, extra) => { logged.push({ type, ...extra.details }); } });
const User = require('../models/User');
User.findById = () => ({ select: () => ({ lean: async () => ({ role: 'FACULTY', accountStatus: 'ACTIVE' }) }) });
const Appointment = require('../models/Appointment');
let row;
Appointment.findOne = async ({ _id, facultyId }) => (row && String(_id) === APT_ID && String(facultyId) === row.facultyId ? { ...row } : null);
Appointment.findOneAndUpdate = async (filter, { $set }) => {
  if (!filter.status.$in.includes(row.status)) return null;
  row = { ...row, ...$set };
  return { ...row };
};

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/faculty`;
});
test.after(() => server.close());

const HOUR = 3600000;
async function complete(fields, userId = FACULTY_ID) {
  sent.length = 0; logged.length = 0;
  row = { _id: APT_ID, facultyId: FACULTY_ID, studentName: 'Sample Student', reason: 'Thesis', date: '2026-11-03', time: '10:00', ...fields };
  const res = await fetch(`${base}/appointment/${APT_ID}/complete`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ userId, role: 'FACULTY' }, process.env.JWT_SECRET)}` },
    body: JSON.stringify({ interventionTaken: 'Provided academic guidance' }),
  });
  return { status: res.status, body: await res.json() };
}
const ago = (hours) => new Date(Date.now() - hours * HOUR);

test('the faculty member can correct their own "Missed by Student" mark within 24 hours', async () => {
  const { status } = await complete({ status: 'MISSED (STUDENT)', missedBy: 'FACULTY', missedAt: ago(2) });
  assert.equal(status, 200);
  assert.equal(row.status, 'COMPLETED');
  assert.equal(row.correctedFrom, 'MISSED (STUDENT)'); // the old mark stays on record
  assert.ok(row.correctedAt instanceof Date);
  assert.deepEqual(logged, [{ type: 'CONSULTATION_COMPLETED', fromStatus: 'MISSED (STUDENT)', toStatus: 'COMPLETED' }]);
  assert.match(sent[0].message, /no longer counted as Missed by Student/);
});

test('a miss the system recorded (nobody completed it that day) can be corrected within 24 hours', async () => {
  const { status } = await complete({ status: 'MISSED (FACULTY)', missedBy: 'SYSTEM', missedAt: ago(8) });
  assert.equal(status, 200);
  assert.equal(row.correctedFrom, 'MISSED (FACULTY)');
});

test('a miss the student reported cannot be undone by the faculty member', async () => {
  const { status, body } = await complete({ status: 'MISSED (FACULTY)', missedBy: 'STUDENT', missedAt: ago(1) });
  assert.equal(status, 400);
  assert.match(body.error, /reported by the student/);
  assert.equal(row.status, 'MISSED (FACULTY)');
  assert.equal(sent.length, 0);
});

test('after 24 hours a miss is final', async () => {
  const { status, body } = await complete({ status: 'MISSED (STUDENT)', missedBy: 'FACULTY', missedAt: ago(25) });
  assert.equal(status, 400);
  assert.match(body.error, /within 24 hours/);
  assert.equal(row.status, 'MISSED (STUDENT)');
});

test('another faculty member cannot correct it, and an approved consultation still completes as before', async () => {
  assert.equal((await complete({ status: 'MISSED (STUDENT)', missedBy: 'FACULTY', missedAt: ago(1) }, '64b000000000000000000009')).status, 404);
  assert.equal((await complete({ status: 'APPROVED' })).status, 200);
  assert.equal(row.correctedFrom, undefined);
});
