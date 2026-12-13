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
  person = { _id: USER_ID, name: 'Maria Santos', role: 'FACULTY', gender: 'Female', schoolId: '2023-00001', facultyId: '', programPosition: 'Faculty' };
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
  person.role = 'STUDENT';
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
