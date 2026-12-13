// Joining a group session closes one hour before it starts, like any other request (owner decision, Dec 12, 2026).
// The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/joinGroup.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY_ID = '64b000000000000000000001', STUDENT_ID = '64b000000000000000000002', OTHER_ID = '64b000000000000000000003';
const GROUP_ID = '64b0000000000000000000a1';

// Replace what the routes use before the router is loaded (it takes these functions when it loads).
Object.assign(require('../utils/notify'), { notify: async () => {}, resolveStudentId: async () => STUDENT_ID });
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async () => {} });
Object.assign(require('../utils/scheduleResolver'), { entriesOn: async () => ({ classes: [], official: [], added: [] }) });
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
const User = require('../models/User');
User.findById = (id) => query(String(id) === FACULTY_ID
  ? { _id: FACULTY_ID, role: 'FACULTY', name: 'Sample Faculty', accountStatus: 'ACTIVE' }
  : { _id: STUDENT_ID, role: 'STUDENT', name: 'Maria Santos', accountStatus: 'ACTIVE', onboardingComplete: true, schoolId: '2024-S00001' });
User.findOne = () => User.findById(FACULTY_ID);
const Appointment = require('../models/Appointment');
let rows = [], saved = [];
Appointment.find = (filter) => query(rows.filter((r) => !filter.studentId || r.studentId === filter.studentId));
Appointment.updateMany = async () => ({});
Appointment.create = async (doc) => { const row = { _id: '64b0000000000000000000a2', ...doc }; saved.push(row); return row; };

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/faculty`;
});
test.after(() => server.close());

const REASON = 'Thesis Consultation';
// An approved session that starts this many minutes from now (Manila time).
function sessionIn(minutes) {
  const d = new Date(Date.now() + minutes * 60000 + 8 * 3600000).toISOString();
  saved = [];
  rows = [{ _id: GROUP_ID, groupId: GROUP_ID, facultyId: FACULTY_ID, studentId: OTHER_ID, date: d.slice(0, 10), time: d.slice(11, 16), duration: 60, reason: REASON, status: 'APPROVED', createdAt: new Date() }];
  return rows[0];
}
async function call(method, url, body) {
  const token = jwt.sign({ userId: STUDENT_ID, role: 'STUDENT' }, process.env.JWT_SECRET);
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() };
}
const join = (s) => call('POST', '/appointment', { facultyId: FACULTY_ID, date: s.date, time: s.time, studentName: 'Maria Santos', studentSection: 'BS INFO 3A', reason: REASON, joinGroupId: GROUP_ID });
const offers = async (s) => (await call('GET', `/group-offers?${new URLSearchParams({ facultyId: FACULTY_ID, date: s.date, time: '07:00', reason: REASON })}`)).body.offers.length;

test('a student can join a group session that starts in more than an hour', async () => {
  const s = sessionIn(90);
  const res = await join(s);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([saved.length, saved[0]?.time, saved[0]?.groupId], [1, s.time, GROUP_ID]);
});

test('a session that starts in less than an hour can no longer be joined, and the student is told why', async () => {
  const res = await join(sessionIn(30));
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'Requests close 1 hour before the start time, so this group session can no longer be joined.');
  assert.equal(saved.length, 0);
});

test('a session that has started cannot be joined', async () => {
  const res = await join(sessionIn(-5));
  assert.equal(res.status, 409);
  assert.equal(saved.length, 0);
});

test('a session is offered instead of another time only while it can still be joined', async () => {
  assert.equal(await offers(sessionIn(90)), 1);
  assert.equal(await offers(sessionIn(30)), 0);
});
