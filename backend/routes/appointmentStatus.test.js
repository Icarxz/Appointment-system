// Who may change an appointment through PUT /appointment/:id, and to what. The real route and login check run over HTTP;
// only the database calls are replaced. Run from backend/: node --test routes/appointmentStatus.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY_ID = '64b000000000000000000001';
const STUDENT_ID = '64b000000000000000000002';
const OTHER_ID = '64b000000000000000000003';
const ADMIN_ID = '64b000000000000000000004';
const DEAN_ID = '64b000000000000000000005';
const OTHER_FACULTY_ID = '64b000000000000000000006';
const APT_ID = '64b0000000000000000000a1';

// Replace what the route uses before the router is loaded (it takes these functions when it loads).
Object.assign(require('../utils/notify'), { notify: async () => {}, resolveStudentId: async () => STUDENT_ID });
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async () => {} });
const people = {
  [FACULTY_ID]: { role: 'FACULTY', name: 'Sample Faculty' },
  [STUDENT_ID]: { role: 'STUDENT', name: 'Maria Santos' },
  [OTHER_ID]: { role: 'STUDENT', name: 'Maria Santos' }, // another person with the same name
  [ADMIN_ID]: { role: 'ADMIN', name: 'Sample Admin' },
  [DEAN_ID]: { role: 'DEAN', name: 'Sample Dean' },
  [OTHER_FACULTY_ID]: { role: 'FACULTY', name: 'Other Faculty' },
};
const User = require('../models/User');
User.findById = (id) => {
  const person = people[String(id)] ? { ...people[String(id)], accountStatus: 'ACTIVE' } : null;
  return { select: () => ({ lean: async () => person, then: (done, failed) => Promise.resolve(person).then(done, failed) }) };
};
const Appointment = require('../models/Appointment');
let row;
Appointment.findById = async (id) => (row && String(id) === APT_ID ? { ...row } : null);
Appointment.findOneAndUpdate = async (filter, update) => {
  row = { ...row, ...(update.$set || update) };
  return { ...row };
};

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/faculty`;
});
test.after(() => server.close());

const inThreeDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(Date.now() + 3 * 864e5));
async function change(userId, body, fields = {}) {
  row = {
    _id: APT_ID, facultyId: FACULTY_ID, studentId: STUDENT_ID, studentName: 'Maria Santos', reason: 'Thesis Consultation',
    date: inThreeDays, time: '10:00', duration: 60, status: 'PENDING', ...fields,
  };
  const token = jwt.sign({ userId, role: people[userId].role }, process.env.JWT_SECRET);
  const res = await fetch(`${base}/appointment/${APT_ID}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const CANCEL = { status: 'CANCELLED BY STUDENT', reason: 'Schedule Change' };

test('a student can cancel their own appointment, also after the Admin corrected their name', async () => {
  assert.equal((await change(STUDENT_ID, CANCEL)).status, 200);
  assert.equal(row.status, 'CANCELLED BY STUDENT');
  assert.equal((await change(STUDENT_ID, CANCEL, { studentName: 'Maria Santoz' })).status, 200);
  assert.equal(row.status, 'CANCELLED BY STUDENT');
});

test('another student with the same name cannot cancel it, and is told why in plain words', async () => {
  const { status, body } = await change(OTHER_ID, CANCEL);
  assert.equal(status, 403);
  assert.equal(body.error, 'You can only cancel your own consultation appointments.');
  assert.equal(row.status, 'PENDING');
});

test('an older appointment without a student id is still matched by name', async () => {
  assert.equal((await change(STUDENT_ID, CANCEL, { studentId: undefined })).status, 200);
  assert.equal((await change(STUDENT_ID, CANCEL, { studentId: undefined, studentName: 'Someone Else' })).status, 403);
});

test('a student can only cancel: no approving or rejecting', async () => {
  for (const status of ['APPROVED', 'REJECTED', 'COMPLETED']) {
    assert.equal((await change(STUDENT_ID, { status, reason: 'x' })).status, 403, status);
    assert.equal(row.status, 'PENDING');
  }
});

test('the faculty member can reject a request', async () => {
  assert.equal((await change(FACULTY_ID, { status: 'REJECTED', reason: 'Official University Duties' })).status, 200);
  assert.equal(row.status, 'REJECTED');
});

test('only approve and reject are accepted from the faculty member; nothing else is ever saved', async () => {
  for (const status of ['BANANA', 'COMPLETED', 'MISSED (STUDENT)', 'CANCELLED BY STUDENT', 'PENDING', '', undefined, { $ne: 1 }, ['APPROVED']]) {
    assert.equal((await change(FACULTY_ID, { status, reason: 'x' })).status, 400, JSON.stringify(status));
    assert.equal(row.status, 'PENDING');
  }
});

// Owner decision of Dec 11, 2026: the Admin does not answer requests.
test('only the faculty member who received the request can answer it: not the Admin, a Dean or another faculty member', async () => {
  for (const userId of [ADMIN_ID, DEAN_ID, OTHER_FACULTY_ID]) {
    for (const status of ['APPROVED', 'REJECTED']) {
      const res = await change(userId, { status, reason: 'x' });
      assert.equal(res.status, 403, `${people[userId].role} ${status}`);
      assert.equal(res.body.error, 'Only the faculty member who received this request can answer it.');
      assert.equal(row.status, 'PENDING');
    }
  }
});

test('a Dean can answer a request made to the Dean', async () => {
  assert.equal((await change(DEAN_ID, { status: 'REJECTED', reason: 'Official University Duties' }, { facultyId: DEAN_ID })).status, 200);
  assert.equal(row.status, 'REJECTED');
});
