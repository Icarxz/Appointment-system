// The Admin changes a person's role (comment 1): the server counts the open appointments and waits for a confirmation, so the
// number cannot be skipped or out of date. The real route and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/roleChange.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const { manilaNow } = require('../utils/manilaTime');

const ADMIN_ID = '64b000000000000000000001', USER_ID = '64b000000000000000000002', OTHER_ID = '64b000000000000000000003';
const query = (value) => { const q = { select: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
const day = (n) => manilaNow(new Date(Date.now() + n * 86400000)).dateStr;

let person, saved, events, rows, adminRole;
const User = require('../models/User');
// Each read gives a fresh copy, as the database does, so a refused change leaves nothing behind.
const fresh = () => ({ ...person, save: async function () { saved += 1; person = { ...this }; } });
User.findById = (id) => query(String(id) === ADMIN_ID ? { _id: ADMIN_ID, role: adminRole, accountStatus: 'ACTIVE' } : fresh());
require('../models/Appointment').find = (filter) => query(rows.filter((r) =>
  Object.entries(filter).every(([k, v]) => (v && v.$in ? v.$in.includes(r[k]) : v && v.$gte ? r[k] >= v.$gte : r[k] === String(v)))));
require('../utils/historyEvents').appendHistoryEvent = async (event) => { events.push(event); };

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
const { info } = console;
test.before(async () => {
  console.info = () => {};
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/faculty/users/${USER_ID}/profile`;
});
test.after(() => { console.info = info; server.close(); });

test.beforeEach(() => {
  saved = 0; events = []; adminRole = 'ADMIN';
  // A complete faculty account (CCIS Sync 10: every detail but gender is required on the account as it will be saved).
  person = { _id: USER_ID, name: 'Maria Santos', role: 'FACULTY', gender: 'Female', schoolId: '2023-S00001', facultyId: '2020S-00001', programPosition: 'Faculty', program: 'BLIS', employmentType: 'Full-time' };
  rows = [];
});
const apt = (status, date, asRole = 'FACULTY') => ({ status, date, studentId: asRole === 'STUDENT' ? USER_ID : OTHER_ID, facultyId: asRole === 'STUDENT' ? OTHER_ID : USER_ID });
async function patch(body) {
  const token = jwt.sign({ userId: ADMIN_ID, role: adminRole }, process.env.JWT_SECRET);
  const res = await fetch(base, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('a role change waits for a confirmation and says how many appointments are open', async () => {
  rows = [
    apt('PENDING', day(1)), apt('PENDING', day(3)), apt('APPROVED', day(0)), // open
    apt('APPROVED', day(-1)), apt('COMPLETED', day(1)), apt('REJECTED', day(1)), apt('CANCELLED BY FACULTY', day(1)), // closed
    apt('PENDING', day(1), 'STUDENT'), // from an earlier role, not the one that is being changed
  ];
  const { status, body } = await patch({ role: 'DEAN' });
  assert.equal(status, 409);
  assert.equal(body.code, 'CONFIRM_ROLE_CHANGE');
  assert.deepEqual(body.openAppointments, { pending: 2, approved: 1 });
  assert.match(body.error, /Maria Santos has 3 open consultation appointments/);
  assert.deepEqual([saved, events.length], [0, 0]);
});

test('with the count confirmed the role is changed and recorded, and the confirmation is not listed as a profile field', async () => {
  rows = [apt('PENDING', day(1)), apt('APPROVED', day(2))];
  const { status } = await patch({ role: 'DEAN', confirmedOpenAppointments: 2 });
  assert.equal(status, 200);
  assert.deepEqual([saved, person.role], [1, 'DEAN']);
  assert.deepEqual(events.map((e) => e.eventType), ['ROLE_CHANGED']);
  assert.deepEqual([events[0].details.fromRole, events[0].details.toRole], ['FACULTY', 'DEAN']);
});

test('a new request that arrives while the Admin reads the question is counted before the role changes', async () => {
  rows = [apt('PENDING', day(1)), apt('PENDING', day(2))];
  const { status, body } = await patch({ role: 'DEAN', confirmedOpenAppointments: 1 });
  assert.deepEqual([status, body.openAppointments, saved], [409, { pending: 2, approved: 0 }, 0]);
  rows = [apt('PENDING', day(1))]; // fewer than confirmed is fine
  assert.equal((await patch({ role: 'DEAN', confirmedOpenAppointments: 2 })).status, 200);
});

test('a person without open appointments is confirmed too, with zero', async () => {
  const { status, body } = await patch({ role: 'DEAN' });
  assert.deepEqual([status, body.openAppointments], [409, { pending: 0, approved: 0 }]);
  assert.match(body.error, /no open consultation appointments/);
  assert.equal((await patch({ role: 'DEAN', confirmedOpenAppointments: 0 })).status, 200);
});

test('only a whole number of 0 or more confirms', async () => {
  for (const confirmedOpenAppointments of [true, '5', -1, 1.5, null, {}]) {
    assert.equal((await patch({ role: 'DEAN', confirmedOpenAppointments })).status, 409, JSON.stringify(confirmedOpenAppointments));
  }
  assert.equal(saved, 0);
});

test('for a student the requests they made are counted', async () => {
  Object.assign(person, { role: 'STUDENT', programPosition: 'BS INFO 3A' });
  rows = [apt('PENDING', day(1), 'STUDENT'), apt('APPROVED', day(1), 'STUDENT'), apt('PENDING', day(1))];
  const { status, body } = await patch({ role: 'FACULTY', programPosition: 'Faculty' });
  assert.deepEqual([status, body.openAppointments], [409, { pending: 1, approved: 1 }]);
});

test('a wrong field is reported before the question', async () => {
  assert.equal((await patch({ role: 'DEAN', gender: 'X' })).status, 400);
  assert.equal((await patch({ role: 'ADMIN' })).status, 400);
});

test('other edits, and sending the same role, need no confirmation', async () => {
  rows = [apt('PENDING', day(1))];
  assert.equal((await patch({ gender: 'Male' })).status, 200);
  assert.equal((await patch({ gender: 'Male', role: 'FACULTY' })).status, 200);
  assert.equal(saved, 2);
});

test('only the Admin can change a role', async () => {
  for (adminRole of ['DEAN', 'FACULTY', 'STUDENT']) assert.equal((await patch({ role: 'DEAN', confirmedOpenAppointments: 0 })).status, 403);
  assert.equal(saved, 0);
});

// CCIS Sync 10: everything but gender is required, checked on the account as it will be saved.
test('an account that misses a required detail cannot be saved until it is filled, and the missing detail is named', async () => {
  delete person.employmentType;
  const refused = await patch({ name: 'Maria Santos Cruz' });
  assert.deepEqual([refused.status, refused.body.field, refused.body.error, saved], [400, 'employmentType', 'Choose an Employment type.', 0]);
  assert.equal((await patch({ name: 'Maria Santos Cruz', employmentType: 'Part-time' })).status, 200);
  person.gender = '';
  assert.equal((await patch({ name: 'Maria S. Cruz' })).status, 200, 'gender is not required');
});

test('the missing detail is named before the role-change question', async () => {
  assert.equal((await patch({ role: 'STUDENT', program: 'BS INFO', year: '3', section: 'A' })).status, 409, 'complete: the question comes');
  person.schoolId = '';
  const missing = await patch({ role: 'STUDENT', program: 'BS INFO', year: '3', section: 'A' });
  assert.deepEqual([missing.status, saved], [400, 0]);
  assert.match(missing.body.error, /School ID/);
});

test('a Dean has no employment type, and one kept from an earlier Faculty role does not block a save', async () => {
  Object.assign(person, { role: 'DEAN', programPosition: 'Dean', employmentType: 'Part-time' });
  assert.equal((await patch({ employmentType: 'Full-time' })).status, 400);
  assert.equal((await patch({ name: 'Maria Santos Cruz' })).status, 200);
  assert.equal(person.employmentType, 'Part-time', 'the stored value is kept, not erased');
  delete person.program;
  assert.equal((await patch({ name: 'Maria Cruz' })).body.field, 'program', "a Dean's program is required");
});

test('a role change remembers the cohort or the position it overwrites', async () => {
  const toStudent = await patch({ role: 'STUDENT', program: 'BS COMSCI', year: '2', section: 'B', confirmedOpenAppointments: 0 });
  assert.equal(toStudent.status, 200);
  assert.deepEqual([person.programPosition, person.lastStaffPosition, person.facultyId], ['BS COMSCI 2B', 'Faculty', '2020S-00001']);
  const back = await patch({ role: 'FACULTY', programPosition: 'Librarian', confirmedOpenAppointments: 0 });
  assert.equal(back.status, 200);
  assert.deepEqual([person.programPosition, person.lastStudentCohort, person.schoolId, person.program], ['Librarian', 'BS COMSCI 2B', '2023-S00001', 'BLIS']);
});

// CCIS Sync 12: "Keep their earlier consultation records visible", ticked by default, only between Student and Faculty or Dean.
const toFaculty = (extra) => patch({ role: 'FACULTY', programPosition: 'Faculty', confirmedOpenAppointments: 0, ...extra });
const asStudent = () => Object.assign(person, { role: 'STUDENT', programPosition: 'BS INFO 3A' });

test('a student who becomes faculty keeps the student records by default, and the event says so', async () => {
  asStudent();
  assert.equal((await toFaculty()).status, 200);
  assert.equal(person.hiddenConsultationSides, undefined);
  assert.equal(events.find((e) => e.eventType === 'ROLE_CHANGED').details.keepEarlierRecords, true);
});

test('unticked, the student records are hidden from the person, the event records it, and the field is not a profile change', async () => {
  asStudent();
  assert.equal((await toFaculty({ keepEarlierRecords: false })).status, 200);
  assert.deepEqual(person.hiddenConsultationSides, ['STUDENT']);
  const changed = events.find((e) => e.eventType === 'ROLE_CHANGED');
  assert.equal(changed.details.keepEarlierRecords, false);
  assert.ok(!JSON.stringify(events.filter((e) => e.eventType !== 'ROLE_CHANGED')).includes('keepEarlierRecords'));
});

test('Faculty to Dean has no choice: nothing is recorded and an earlier choice stays', async () => {
  person.hiddenConsultationSides = ['STUDENT'];
  assert.equal((await patch({ role: 'DEAN', confirmedOpenAppointments: 0, keepEarlierRecords: true })).status, 200);
  assert.deepEqual(person.hiddenConsultationSides, ['STUDENT']);
  assert.equal('keepEarlierRecords' in events.find((e) => e.eventType === 'ROLE_CHANGED').details, false);
});

test('the choice must be true or false, and a refused question changes nothing', async () => {
  asStudent();
  assert.equal((await toFaculty({ keepEarlierRecords: 'no' })).status, 400);
  assert.equal((await patch({ role: 'FACULTY', programPosition: 'Faculty', keepEarlierRecords: false })).status, 409);
  assert.deepEqual([saved, person.hiddenConsultationSides], [0, undefined]);
});
