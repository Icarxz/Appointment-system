// The Purpose filter of the consultation history (comment 9). The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/historyPurpose.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const STUDENT_ID = '64b000000000000000000001', OTHER_ID = '64b000000000000000000002', FACULTY_ID = '64b000000000000000000003';
const query = (value) => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
let role = 'STUDENT';
require('../models/User').findById = (id) => query({ _id: id, name: 'Maria Santos', role, accountStatus: 'ACTIVE' });
require('../models/Term').find = () => query([]);

let n = 0;
const apt = (reason, date, status = 'COMPLETED', studentId = STUDENT_ID) => ({ _id: String(++n), studentId, facultyId: FACULTY_ID, studentName: 'Maria Santos', date, time: '09:00', duration: 60, reason, status });
const rows = [
  apt('Thesis Consultation', '2026-10-20'), apt('thesis  consultation ', '2026-10-21'), apt('Thesis Consultation', '2026-03-10', 'REJECTED'),
  apt('Exam / Quiz (Result) Review', '2026-10-22'), apt('Exam', '2026-10-23', 'PENDING'), apt('My own topic: C++?', '2025-11-03'),
  apt('Someone else\'s topic', '2026-10-24', 'COMPLETED', OTHER_ID),
];
// One side ({ studentId } or { facultyId }, CCIS Sync 12) or both ($or).
const sidesOf = (filter) => filter.$or || [Object.fromEntries(Object.entries(filter).filter(([k]) => k === 'studentId' || k === 'facultyId'))];
const mine = (filter) => rows.filter((r) => sidesOf(filter).some((f) => Object.entries(f).every(([k, v]) => r[k] === String(v))));
const Appointment = require('../models/Appointment');
Appointment.find = (filter) => query(mine(filter).filter((r) => !filter.date || ((!filter.date.$gte || r.date >= filter.date.$gte) && (!filter.date.$lte || r.date <= filter.date.$lte))));
Appointment.distinct = async (field, filter) => [...new Set(mine(filter).map((r) => r[field]))];
Appointment.countDocuments = async (filter) => mine(filter).length;

const app = express().use('/api/history', require('./history'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/history`;
});
test.after(() => server.close());
async function call(path, params = {}, as = 'STUDENT', id = STUDENT_ID) {
  role = as;
  const token = jwt.sign({ userId: id, role: as }, process.env.JWT_SECRET);
  const res = await fetch(`${base}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
}
const reasons = ({ body }) => body.appointments.map((a) => a.reason);

test('the list offers each Purpose of this person once, sorted, also outside the chosen period', async () => {
  const all = ['Exam', 'Exam / Quiz (Result) Review', 'My own topic: C++?', 'Thesis Consultation'];
  assert.deepEqual((await call('/consultations')).body.purposes, all);
  assert.deepEqual((await call('/consultations', { from: '2026-10-01', to: '2026-10-31', status: 'PENDING', purpose: 'Exam' })).body.purposes, all);
});

test('a Purpose shows only its own consultations, whatever the capitals and spaces', async () => {
  const thesis = await call('/consultations', { purpose: 'Thesis Consultation' });
  assert.deepEqual([thesis.body.total, reasons(thesis)], [3, ['Thesis Consultation', 'thesis  consultation ', 'Thesis Consultation']]);
  assert.deepEqual(reasons(await call('/consultations', { purpose: 'Exam' })), ['Exam']); // not "Exam / Quiz (Result) Review"
  assert.deepEqual(reasons(await call('/consultations', { purpose: 'My own topic: C++?' })), ['My own topic: C++?']);
});

test('Purpose works together with the period and the status, and the status counts follow it', async () => {
  const { body } = await call('/consultations', { purpose: 'Thesis Consultation', status: 'COMPLETED', from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual([body.total, body.statusCounts], [2, { COMPLETED: 2, REJECTED: 1 }]);
});

test('a Purpose that is not in the history gives an empty list, not an error', async () => {
  const { status, body } = await call('/consultations', { purpose: 'Someone else\'s topic' });
  assert.deepEqual([status, body.total], [200, 0]);
});

test('the CSV has only the chosen Purpose', async () => {
  const { text } = await call('/consultations/export.csv', { purpose: 'Exam' });
  assert.equal(text.trim().split('\r\n').length, 3); // title, column names, one consultation
  assert.match(text, /Exam,PENDING/);
});

test('the Admin gets the same filter for one user, and nobody else does', async () => {
  const { status, body } = await call(`/users/${STUDENT_ID}/consultations`, { purpose: 'Exam' }, 'ADMIN', OTHER_ID);
  assert.deepEqual([status, body.total, body.purposes.length], [200, 1, 4]);
  for (const as of ['STUDENT', 'FACULTY', 'DEAN']) assert.equal((await call(`/users/${STUDENT_ID}/consultations`, {}, as, OTHER_ID)).status, 403, as);
});

// CCIS Sync 13: the count per month follows the period and the Purpose, not the Status filter.
test('the count per month comes with the list and ignores the Status filter', async () => {
  const october = { from: '2026-10-01', to: '2026-10-31' };
  const all = (await call('/consultations', october)).body.monthlyCounts;
  assert.deepEqual(all.rows.map((r) => [r.label, r.completed, r.total]), [['October 2026', 3, 3]]); // the PENDING one is not counted
  assert.deepEqual((await call('/consultations', { ...october, status: 'PENDING' })).body.monthlyCounts, all);
  assert.equal((await call('/consultations', { ...october, purpose: 'Thesis Consultation' })).body.monthlyCounts.total.total, 2);
});
