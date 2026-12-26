// CCIS Sync 12: History > Consultations "As employee | As student". A former student who is now faculty has 3 requests made as a
// student and 5 consultations as the faculty member. The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/historySides.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const PERSON = '64b000000000000000000001', TEACHER = '64b000000000000000000002', PUPIL = '64b000000000000000000003', ADMIN = '64b000000000000000000004';
const query = (value) => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
let hidden, viewerRole;
require('../models/User').findById = (id) => query(String(id) === ADMIN
  ? { _id: ADMIN, role: 'ADMIN', accountStatus: 'ACTIVE' }
  : { _id: id, name: 'Test Person', role: 'FACULTY', accountStatus: 'ACTIVE', hiddenConsultationSides: hidden });
require('../models/Term').find = () => query([]);

let n = 0;
const apt = (asStudent, date) => ({ _id: String(++n), studentId: asStudent ? PERSON : PUPIL, facultyId: asStudent ? TEACHER : PERSON, studentName: 'Test', date, time: '09:00', duration: 60, reason: asStudent ? 'Thesis Consultation' : 'Exam', status: 'COMPLETED' });
const rows = [apt(true, '2025-01-10'), apt(true, '2025-02-10'), apt(true, '2025-03-10'),
  apt(false, '2026-09-01'), apt(false, '2026-09-02'), apt(false, '2026-09-03'), apt(false, '2026-09-04'), apt(false, '2026-09-05')];
const sidesOf = (filter) => filter.$or || [filter];
const mine = (filter) => rows.filter((r) => sidesOf(filter).some((f) => Object.keys(f).length && Object.entries(f).every(([k, v]) => k in r && r[k] === String(v))));
const Appointment = require('../models/Appointment');
Appointment.find = (filter) => query(mine(filter));
Appointment.distinct = async (field, filter) => [...new Set(mine(filter).map((r) => r[field]))];
Appointment.countDocuments = async (filter) => mine(filter).length;
// The rest of /me is empty here; only its consultations are looked at.
require('../utils/scheduleResolver').loadDatedSchedule = async () => ({ oneTimeAdded: [] });
require('../utils/tabReads').weekPattern = () => ({ classes: [], official: [], added: [] });
for (const model of ['ScheduleImport', 'StatusHistory', 'FacultyStatusEntry']) require(`../models/${model}`).find = () => query([]);
// Appointment events are written for each person with the side they were on.
const event = (recordRole) => ({ _id: recordRole, userId: PERSON, eventType: 'APPOINTMENT_REQUESTED', actorRole: 'STUDENT', occurredAt: new Date('2025-01-10T01:00:00Z'), details: { recordRole, date: '2025-01-10', time: '09:00' } });
require('../models/HistoryEvent').find = () => query([event('STUDENT'), event('FACULTY')]);

const app = express().use('/api/history', require('./history'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/history`;
});
test.after(() => server.close());
test.beforeEach(() => { hidden = undefined; viewerRole = 'FACULTY'; });
async function call(path, params = {}) {
  const id = viewerRole === 'ADMIN' ? ADMIN : PERSON;
  const token = jwt.sign({ userId: id, role: viewerRole }, process.env.JWT_SECRET);
  const res = await fetch(`${base}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
}

test('the counts of both sides come with the list, and each side lists its own records', async () => {
  const all = await call('/consultations');
  assert.deepEqual([all.body.total, all.body.sides], [8, { STUDENT: 3, FACULTY: 5 }]);
  assert.equal('hiddenSides' in all.body, false); // the person is not told about the Admin's choice
  const asStudent = await call('/consultations', { side: 'student' });
  assert.deepEqual([asStudent.body.total, asStudent.body.appointments.every((a) => a.historyRole === 'STUDENT')], [3, true]);
  assert.deepEqual(asStudent.body.purposes, ['Thesis Consultation']);
  const asEmployee = await call('/consultations', { side: 'FACULTY' });
  assert.deepEqual([asEmployee.body.total, asEmployee.body.appointments.every((a) => a.historyRole === 'FACULTY')], [5, true]);
  assert.equal((await call('/consultations', { side: 'ADMIN' })).status, 400);
});

test('a side the Admin hid is left out of the person\'s own list, CSV and history', async () => {
  hidden = ['STUDENT'];
  const all = await call('/consultations');
  assert.deepEqual([all.body.total, all.body.sides], [5, { STUDENT: 0, FACULTY: 5 }]);
  assert.equal((await call('/consultations', { side: 'STUDENT' })).body.total, 0);
  const csv = await call('/consultations/export.csv');
  assert.equal(csv.text.includes('Thesis Consultation'), false);
  assert.equal(csv.text.includes('Exam'), true);
  const history = await call('/me');
  assert.deepEqual([history.body.appointments.length, history.body.appointments.every((a) => a.historyRole === 'FACULTY')], [5, true]);
  assert.deepEqual(history.body.events.map((e) => e.details.recordRole), ['FACULTY']);
  const meCsv = (await call('/me/export.csv')).text;
  assert.deepEqual([meCsv.includes('""recordRole"":""STUDENT""'), meCsv.includes('""recordRole"":""FACULTY""')], [false, true]);
});

test('the Admin sees both sides of that person whatever was chosen, and is told what is hidden', async () => {
  hidden = ['STUDENT'];
  viewerRole = 'ADMIN';
  const all = await call(`/users/${PERSON}/consultations`);
  assert.deepEqual([all.body.total, all.body.sides, all.body.hiddenSides], [8, { STUDENT: 3, FACULTY: 5 }, ['STUDENT']]);
  assert.equal((await call(`/users/${PERSON}/consultations`, { side: 'STUDENT' })).body.total, 3);
  assert.ok((await call(`/users/${PERSON}/consultations/export.csv`)).text.includes('Thesis Consultation'));
  assert.deepEqual((await call(`/users/${PERSON}`)).body.events.map((e) => e.details.recordRole), ['STUDENT', 'FACULTY']);
});
