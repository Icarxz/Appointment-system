// The complete information of a consultation appointment (comment 6): who approved it and when, and the end time in the CSV.
// The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/appointmentDetails.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const STUDENT_ID = '64b000000000000000000001', FACULTY_ID = '64b000000000000000000002', OTHER_ID = '64b000000000000000000003';
const APT = '64b0000000000000000000a1', APT2 = '64b0000000000000000000a2';
const query = (value) => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
const at = (path, row) => path.split('.').reduce((v, k) => v && v[k], row);
const matches = (filter, row) => Object.entries(filter).every(([k, v]) => String(at(k, row)) === String(v));

let role, rows, events;
let hidden;
require('../models/User').findById = (id) => query({ _id: id, name: 'Ana Cruz', role, accountStatus: 'ACTIVE', hiddenConsultationSides: hidden });
require('../models/Term').find = () => query([]);
const Appointment = require('../models/Appointment');
Appointment.findById = (id) => query(rows.find((r) => r._id === String(id)) || null);
Appointment.find = () => query(rows);
Appointment.distinct = async () => [];
Appointment.countDocuments = async () => 0;
require('../models/HistoryEvent').findOne = (filter) => query(events.filter((e) => matches(filter, e)).at(-1) || null);

const app = express().use('/api/faculty', require('./faculty')).use('/api/history', require('./history'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const APPROVED_AT = new Date('2026-12-10T02:15:00Z');
const event = (toStatus, over = {}) => ({
  userId: FACULTY_ID, eventType: 'APPOINTMENT_STATUS_CHANGED', occurredAt: APPROVED_AT, actorRole: 'FACULTY',
  actorId: { _id: FACULTY_ID, name: 'Ana Cruz' }, details: { appointmentId: APT, fromStatus: 'PENDING', toStatus }, ...over,
});
test.beforeEach(() => {
  role = 'STUDENT'; events = []; hidden = undefined;
  rows = [
    { _id: APT, studentId: STUDENT_ID, facultyId: { _id: FACULTY_ID, name: 'Ana Cruz' }, studentName: 'Maria Santos', date: '2026-12-17', time: '10:30', duration: 45, reason: 'Exam', status: 'APPROVED' },
    { _id: APT2, studentId: STUDENT_ID, facultyId: { _id: FACULTY_ID, name: 'Ana Cruz' }, studentName: 'Maria Santos', date: '2026-12-18', time: '09:00', reason: 'Exam', status: 'APPROVED' },
  ];
});
async function get(path, id = STUDENT_ID) {
  const token = jwt.sign({ userId: id, role }, process.env.JWT_SECRET);
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
}

test('the details say who approved the appointment and when', async () => {
  events = [event('APPROVED')];
  const { status, body } = await get(`/faculty/appointment/${APT}`);
  assert.equal(status, 200);
  assert.deepEqual(body.approval, { name: 'Ana Cruz', byAdmin: false, at: APPROVED_AT.toISOString() });
  assert.equal(body.reason, 'Exam'); // the rest of the appointment is still there
});

test('it stays after the consultation is completed or cancelled', async () => {
  events = [event('APPROVED'), event('CANCELLED BY FACULTY', { occurredAt: new Date('2026-12-11T02:15:00Z') })];
  rows[0].status = 'CANCELLED BY FACULTY';
  assert.equal((await get(`/faculty/appointment/${APT}`)).body.approval.at, APPROVED_AT.toISOString());
});

test('without an approval on record nothing is claimed', async () => {
  events = [event('REJECTED'), event('APPROVED', { details: { appointmentId: APT2, toStatus: 'APPROVED' } })];
  assert.equal((await get(`/faculty/appointment/${APT}`)).body.approval, null);
});

test('an older approval by the Admin, or by a deleted account, is told as it was', async () => {
  events = [event('APPROVED', { actorRole: 'ADMIN', actorId: { name: 'Office Admin' } })];
  assert.deepEqual((await get(`/faculty/appointment/${APT}`)).body.approval, { name: 'Office Admin', byAdmin: true, at: APPROVED_AT.toISOString() });
  events = [event('APPROVED', { actorId: null })];
  assert.equal((await get(`/faculty/appointment/${APT}`)).body.approval.name, '');
});

test('someone who may not see the appointment learns nothing', async () => {
  events = [event('APPROVED')];
  const { status, body } = await get(`/faculty/appointment/${APT}`, OTHER_ID);
  assert.deepEqual([status, body], [404, { error: 'Appointment not found.' }]);
});

test('the consultation history CSV has the end time and the length', async () => {
  const { text } = await get('/history/consultations/export.csv');
  const lines = text.split(/\r?\n/);
  assert.match(lines.find((l) => /Date/.test(l) && /Purpose/.test(l)), /Date.*Start time.*End time.*Length \(minutes\).*Faculty/);
  assert.match(lines.find((l) => l.includes('2026-12-17')), /10:30.*11:15.*45/);
  assert.match(lines.find((l) => l.includes('2026-12-18')), /09:00.*10:00.*60/); // an old record without a length
});

// CCIS Sync 12: the student who became faculty with "Keep their earlier consultation records visible" unticked.
test('a request from a side the Admin hid cannot be opened from a link; the Admin still can', async () => {
  role = 'FACULTY'; hidden = ['STUDENT'];
  assert.equal((await get(`/faculty/appointment/${APT}`)).status, 404);
  hidden = undefined;
  assert.equal((await get(`/faculty/appointment/${APT}`)).status, 200);
  role = 'ADMIN'; hidden = ['STUDENT'];
  assert.equal((await get(`/faculty/appointment/${APT}`, OTHER_ID)).status, 200);
});
