// CCIS Sync 15 (panelist request, owner Dec 26 2026): a student may request only in the faculty member's consultation hours
// (official and added), never in their vacant time. The real slots and request routes run over HTTP on stand-ins for the
// database. Run from backend/: node --test routes/requestHours.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY = '64b000000000000000000011', DEAN = '64b000000000000000000012', PART_TIME = '64b000000000000000000013', STUDENT = '64b000000000000000000014';
const people = {
  [FACULTY]: { role: 'FACULTY', name: 'Sample Faculty', employmentType: 'Full-time' },
  [DEAN]: { role: 'DEAN', name: 'Sample Dean', acceptsConsultations: true, weeklyRequestLimit: 5 },
  [PART_TIME]: { role: 'FACULTY', name: 'Sample Part-time', employmentType: 'Part-time' },
  [STUDENT]: { role: 'STUDENT', name: 'Sample Student', onboardingComplete: true, schoolId: '2023-00001' },
};
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const User = require('../models/User');
User.findById = (u) => query(people[String(u)] ? { _id: u, accountStatus: 'ACTIVE', ...people[String(u)] } : null);
User.findOne = (filter) => query(people[String(filter._id)] ? { _id: filter._id, accountStatus: 'ACTIVE', flaggedDate: '', ...people[String(filter._id)] } : null);

// Every weekday: a class 8-9:30, official consultation hours 1-3 PM, added hours 10-11 AM. Everything else 8-5 is vacant.
// The part-time faculty member has a class on Wednesdays only.
const weekly = (startTime, endTime, extra = {}) => [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startTime, endTime, ...extra }));
const dayFor = (facultyId) => ({
  classes: String(facultyId) === PART_TIME ? [{ dayOfWeek: 3, startTime: '08:00', endTime: '09:30' }] : weekly('08:00', '09:30'),
  official: weekly('13:00', '15:00'),
  added: weekly('10:00', '11:00', { repeat: true }),
});
let lastFaculty = FACULTY;
Object.assign(require('../utils/scheduleResolver'), {
  loadDatedSchedule: async (facultyId) => { lastFaculty = facultyId; return { forDate: () => dayFor(facultyId) }; },
  entriesOn: async (facultyId, date) => { const d = dayFor(facultyId); const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); return { ...d, classes: d.classes.filter((c) => c.dayOfWeek === dow) }; },
});
Object.assign(require('../utils/notify'), { notify: async () => {} });
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async () => {} });
require('../models/FacultyStatusEntry').find = () => query([]);
const Appointment = require('../models/Appointment');
let rows = [];
Appointment.find = () => query(rows.map((r) => ({ ...r })));
Appointment.create = async (doc) => { const row = { _id: `64b0000000000000000000f${rows.length}`, ...doc }; rows.push(row); return row; };
Appointment.deleteOne = async () => ({});
Appointment.updateMany = async () => ({});

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());
test.beforeEach(() => { rows = []; });

// A Wednesday at least three days ahead, so no case depends on the day the tests run.
const wednesday = (() => { for (let i = 3; ; i++) { const d = new Date(Date.now() + i * 864e5 + 8 * 36e5); if (d.getUTCDay() === 3) return d.toISOString().slice(0, 10); } })();
const thursday = (() => { const d = new Date(`${wednesday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
const token = (u) => jwt.sign({ userId: u, role: people[u].role }, process.env.JWT_SECRET);
const ask = (facultyId, date, time, reason = 'Grade Consultation') => fetch(`${base}/appointment`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token(STUDENT)}` },
  body: JSON.stringify({ facultyId, date, time, studentName: 'Sample Student', studentSection: 'BLIS 1-A', reason }),
}).then(async (r) => ({ status: r.status, body: await r.json() }));
const slotsOf = async (facultyId) => (await fetch(`${base}/slots/${facultyId}`, { headers: { authorization: `Bearer ${token(STUDENT)}` } })).json();

test('the calendar offers only consultation hours and added hours, never a vacant hour', async () => {
  const { slots } = await slotsOf(FACULTY);
  const day = slots.filter((s) => s.date === wednesday);
  assert.deepEqual(day.map((s) => [s.start, s.kind]), [['10:00', 'ADDED'], ['13:00', 'OFFICIAL'], ['14:00', 'OFFICIAL']]);
  assert.equal(slots.some((s) => s.kind === 'VACANT'), false);
});

test('a request in the official consultation hours or the added hours is accepted', async () => {
  assert.equal((await ask(FACULTY, wednesday, '13:00')).status, 200);
  assert.equal((await ask(FACULTY, thursday, '10:00', 'Thesis Consultation')).status, 200);
  assert.deepEqual(rows.map((r) => [r.date, r.time, r.status]), [[wednesday, '13:00', 'PENDING'], [thursday, '10:00', 'PENDING']]);
});

test('a request in a vacant hour is refused, even sent by hand, with the clear message', async () => {
  for (const time of ['09:30', '11:00', '15:00', '16:00']) {
    const { status, body } = await ask(FACULTY, wednesday, time);
    assert.equal(status, 400, time);
    assert.equal(body.error, "That time slot is not available. Please choose one from the faculty member's consultation hours.");
  }
  assert.equal(rows.length, 0);
});

test('the same rule for a Dean', async () => {
  const { slots } = await slotsOf(DEAN);
  assert.equal(slots.some((s) => s.kind === 'VACANT'), false);
  assert.equal((await ask(DEAN, wednesday, '14:00')).status, 200);
  assert.equal((await ask(DEAN, wednesday, '16:00')).status, 400);
});

test('part-time: consultation hours on a class day only; vacant hours never', async () => {
  const { slots, partTime } = await slotsOf(PART_TIME);
  assert.equal(partTime, true);
  assert.deepEqual([...new Set(slots.map((s) => new Date(`${s.date}T00:00:00Z`).getUTCDay()))], [3]);
  assert.equal(slots.some((s) => s.kind === 'VACANT'), false);
  assert.equal((await ask(PART_TIME, wednesday, '13:00')).status, 200);
  assert.equal((await ask(PART_TIME, wednesday, '16:00')).status, 400);
  const other = await ask(PART_TIME, thursday, '13:00');
  assert.equal(other.body.code, 'PART_TIME_DAY');
});

test('an approved appointment already in a vacant hour is left alone and keeps its hour taken', async () => {
  rows = [{ _id: '64b0000000000000000000e1', facultyId: FACULTY, studentId: '64b0000000000000000000e9', date: wednesday, time: '16:00', duration: 60, status: 'APPROVED', reason: 'Thesis Consultation' }];
  const { busy } = await slotsOf(FACULTY);
  assert.ok(busy.some((b) => b.date === wednesday && b.start === '16:00' && b.type === 'BOOKED'));
  assert.equal(rows[0].status, 'APPROVED');
});
