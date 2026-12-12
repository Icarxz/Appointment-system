// POST /appointments/approve-together: the faculty member approves 2 or 3 matching requests as one group session, or adds
// waiting ones to a session that is already approved. The real route and login check run over HTTP on a small stand-in
// for the appointments collection. Run from backend/: node --test routes/approveTogether.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY = '64b000000000000000000001', OTHER_FACULTY = '64b000000000000000000006', STUDENT = '64b000000000000000000002', ADMIN = '64b000000000000000000004';
const id = (n) => `64b0000000000000000000a${n}`;
const sent = [], history = [];
Object.assign(require('../utils/notify'), { notify: async (to, n) => { sent.push([String(to), n]); }, resolveStudentId: async (apt) => apt.studentId });
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async (apt, type, o) => { history.push([String(apt._id), type, o.details]); } });
let day = { classes: [], official: [], added: [] };
Object.assign(require('../utils/scheduleResolver'), { entriesOn: async () => day, loadDatedSchedule: async () => ({ forDate: () => day }) });
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const roles = { [FACULTY]: 'FACULTY', [OTHER_FACULTY]: 'FACULTY', [STUDENT]: 'STUDENT', [ADMIN]: 'ADMIN' };
require('../models/User').findById = (u) => query({ _id: u, role: roles[String(u)], name: 'Sample Faculty', accountStatus: 'ACTIVE' });

// The few filters and updates the route uses.
const Appointment = require('../models/Appointment');
let rows = [], beforeWrite = null;
const test1 = (value, want) => {
  if (want && typeof want === 'object') {
    if ('$in' in want) return want.$in.map(String).includes(String(value));
    if ('$ne' in want) return String(value) !== String(want.$ne);
    if ('$exists' in want) return (value !== undefined) === want.$exists;
  }
  return String(value) === String(want);
};
const matches = (row, filter) => Object.entries(filter).every(([k, want]) => test1(row[k], want));
const apply = (row, update) => { Object.assign(row, update.$set); Object.keys(update.$unset || {}).forEach((k) => delete row[k]); };
Appointment.find = (filter) => query(rows.filter((r) => matches(r, filter)).map((r) => ({ ...r })));
Appointment.countDocuments = async (filter) => rows.filter((r) => matches(r, filter)).length;
Appointment.findOneAndUpdate = async (filter, update) => {
  if (beforeWrite) beforeWrite(filter, update);
  const row = rows.find((r) => matches(r, filter));
  if (!row) return null;
  apply(row, update);
  return { ...row };
};
Appointment.updateMany = async (filter, update) => { rows.filter((r) => matches(r, filter)).forEach((r) => apply(r, update)); };

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());

// A weekday at least three days ahead, so no case depends on the day the tests run.
const soon = (() => { for (let i = 3; ; i++) { const d = new Date(Date.now() + i * 864e5 + 8 * 36e5); if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) return d.toISOString().slice(0, 10); } })();
const request = (n, over = {}) => ({
  _id: id(n), facultyId: FACULTY, studentId: `64b0000000000000000000b${n}`, studentName: `Student ${n}`, studentSection: 'BS INFO 4A',
  date: soon, time: '10:00', duration: 60, reason: 'Thesis Consultation', status: 'PENDING', createdAt: new Date(Date.UTC(2026, 11, 1, n)), ...over,
});
test.beforeEach(() => { rows = []; sent.length = 0; history.length = 0; beforeWrite = null; day = { classes: [], official: [], added: [] }; });

async function together(ids, extra = {}, user = FACULTY) {
  const token = jwt.sign({ userId: user, role: roles[user] }, process.env.JWT_SECRET);
  const res = await fetch(`${base}/appointments/approve-together`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ ids, ...extra }) });
  return { status: res.status, body: await res.json() };
}
const state = () => rows.map((r) => [r.status, r.groupId ? String(r.groupId) : null, r.time, r.duration]);

test('two matching requests become one group session at the requested time', async () => {
  rows = [request(1), request(2)];
  const res = await together([id(2), id(1)]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(state(), [['APPROVED', id(1), '10:00', 60], ['APPROVED', id(1), '10:00', 60]]);
  assert.equal(res.body.approved.length, 2);
  assert.deepEqual(res.body.skipped, []);
  // Each student is told once, without the other student's name.
  assert.deepEqual(sent.map(([to]) => to).sort(), [rows[0].studentId, rows[1].studentId]);
  sent.forEach(([, n]) => { assert.match(n.message, /approved as a group session/); assert.doesNotMatch(n.message, /Student \d/); });
  assert.deepEqual(history, [[id(1), 'APPOINTMENT_STATUS_CHANGED', { fromStatus: 'PENDING', toStatus: 'APPROVED' }], [id(2), 'APPOINTMENT_STATUS_CHANGED', { fromStatus: 'PENDING', toStatus: 'APPROVED' }]]);
});

test('a different start and length apply to everyone, and the first choice of each student is kept', async () => {
  rows = [request(1), request(2)];
  assert.equal((await together([id(1), id(2)], { time: '10:30', duration: 30 })).status, 200);
  assert.deepEqual(rows.map((r) => [r.time, r.duration, r.requestedTime]), [['10:30', 30, '10:00'], ['10:30', 30, '10:00']]);
  assert.match(sent[0][1].message, /at a different time/);
});

test('waiting requests are added to the approved session, at its time and length', async () => {
  rows = [request(1, { status: 'APPROVED', duration: 30 }), request(2), request(3)];
  assert.equal((await together([id(2)])).status, 200);
  assert.deepEqual(state(), [['APPROVED', id(1), '10:00', 30], ['APPROVED', id(1), '10:00', 30], ['PENDING', null, '10:00', 60]]);
  assert.equal((await together([id(3)])).status, 200);
  assert.equal(rows.filter((r) => String(r.groupId) === id(1)).length, 3);
});

test('never more than three students', async () => {
  rows = [1, 2, 3, 4].map((n) => request(n));
  const four = await together([1, 2, 3, 4].map(id));
  assert.equal(four.status, 409);
  assert.equal(four.body.error, 'A group session can have up to 3 students.');
  assert.ok(rows.every((r) => r.status === 'PENDING' && !r.groupId));
});

test('a student who takes the last seat at the same moment is not pushed over the limit', async () => {
  rows = [request(1, { status: 'APPROVED', groupId: id(1) }), request(2, { groupId: id(1) }), request(3)];
  beforeWrite = () => { beforeWrite = null; rows.push(request(4, { groupId: id(1) })); };
  const res = await together([id(3)]);
  assert.equal(res.status, 409);
  assert.deepEqual([rows[2].status, rows[2].groupId], ['PENDING', undefined]);
  assert.equal(sent.length, 0);
});

test('a student who cancels at the same moment stays cancelled; the others are approved and the faculty member is told', async () => {
  rows = [request(1), request(2), request(3)];
  beforeWrite = (_filter, update) => { if (update.$set.status === 'APPROVED') { beforeWrite = null; rows[1].status = 'CANCELLED BY STUDENT'; } };
  const res = await together([id(1), id(2), id(3)]);
  assert.equal(res.status, 200);
  assert.deepEqual(rows.map((r) => [r.status, Boolean(r.groupId)]), [['APPROVED', true], ['CANCELLED BY STUDENT', false], ['APPROVED', true]]);
  assert.deepEqual(res.body.skipped, ['Student 2']);
  assert.equal(sent.length, 2);
});

test('refused, with nothing changed: no match, a single request, no free time, a past time, or someone else\'s request', async () => {
  const refused = async (list, ids, extra, user) => {
    rows = list; const before = JSON.stringify(rows);
    const res = await together(ids, extra, user);
    assert.equal(JSON.stringify(rows), before);
    assert.equal(sent.length, 0);
    return [res.status, res.body.error];
  };
  const two = [id(1), id(2)];
  assert.deepEqual(await refused([request(1), request(2, { reason: 'Grades' })], two), [400, 'Only requests with the same date, time and Purpose can be approved together.']);
  assert.deepEqual(await refused([request(1), request(2)], [id(1)]), [400, 'Choose at least 2 students to approve together.']);
  assert.deepEqual(await refused([request(1), request(2)], [id(1), id(1)]), [400, 'Choose at least 2 students to approve together.']);
  assert.deepEqual(await refused([request(1), request(2)], ['x', id(1)]), [400, 'Choose the requests to approve.']);
  assert.equal((await refused([request(1), request(2, { status: 'REJECTED' })], two))[0], 409);
  assert.equal((await refused([request(1), request(2)], two, {}, OTHER_FACULTY))[0], 403);
  assert.equal((await refused([request(1), request(2)], two, {}, STUDENT))[0], 403);
  assert.equal((await refused([request(1), request(2)], two, {}, ADMIN))[0], 403);
  assert.deepEqual(await refused([request(1, { date: '2026-01-05' }), request(2, { date: '2026-01-05' })], two), [400, 'The requested time has already started, so these requests can no longer be answered.']);
  day = { classes: [{ dayOfWeek: new Date(`${soon}T00:00:00Z`).getUTCDay(), startTime: '08:00', endTime: '17:00' }], official: [], added: [] };
  assert.equal((await refused([request(1), request(2)], two))[0], 409);
});

test('the request list says which requests can be approved together', async () => {
  rows = [request(1), request(2), request(3, { time: '13:00' })].map((r) => ({ ...r, toObject() { return { ...this }; } }));
  Appointment.find = ((find) => (filter) => { const q = find(filter); q.populate = () => q; return q; })(Appointment.find);
  const token = jwt.sign({ userId: FACULTY, role: 'FACULTY' }, process.env.JWT_SECRET);
  const res = await fetch(`${base}/appointments/me/${FACULTY}`, { headers: { authorization: `Bearer ${token}` } });
  const list = await res.json();
  assert.equal(res.status, 200, JSON.stringify(list));
  assert.deepEqual(list.map((r) => r.groupOptions), [
    { groupIds: [], pendingIds: [id(2)], seatsLeft: 3 }, { groupIds: [], pendingIds: [id(1)], seatsLeft: 3 }, undefined,
  ]);
});
