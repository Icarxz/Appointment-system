// Owner decision Dec 27, 2026: emails and notifications use the screens' "Old" / "New" for a schedule change. When the
// Admin edits one class of a faculty member, the notification (and its email copy) reads "Old: ... New: ...".
// The real PUT /schedule/:id runs over HTTP; the database is replaced. Run from backend/: node --test routes/classEditNotice.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const { makeTabSchedule } = require('../utils/scheduleSets');

const ADMIN = '64b000000000000000000041', FACULTY = '64b000000000000000000042', CLASS = '64b000000000000000000043';
const people = {
  [ADMIN]: { _id: ADMIN, role: 'ADMIN', name: 'Sample Admin', accountStatus: 'ACTIVE' },
  [FACULTY]: { _id: FACULTY, role: 'FACULTY', name: 'Sample Faculty', accountStatus: 'ACTIVE', googleSub: 'sample' },
};
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const User = require('../models/User');
User.findById = (id) => query(people[String(id)] || null);

const row = { _id: CLASS, facultyId: FACULTY, dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 101 (BLIS 1-A)', room: 'RM 101', weekSet: 'ALL' };
const doc = { ...row, toObject: () => ({ ...row }), save: async () => {} };
const Schedule = require('../models/Schedule');
Schedule.findById = async () => doc;
require('../models/Appointment').find = () => query([]);
require('../models/FacultySemester').findOne = () => query(null);
Object.assign(require('../utils/scheduleResolver'), {
  loadDatedSchedule: async () => makeTabSchedule({ log: [], defaultSetId: '', entries: { classes: [row], official: [], added: [] } }),
  touchSemester: async () => {},
});
Object.assign(require('../utils/scheduleSnapshotStore'), { appendScheduleEvent: async () => {} });
const sent = [];
Object.assign(require('../utils/notify'), { notify: async (to, n) => { sent.push({ to: String(to), ...n }); } });

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());

test('the Admin moves a class: the faculty member is told the Old and the New time', async () => {
  const res = await fetch(`${base}/schedule/${CLASS}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ userId: ADMIN, role: 'ADMIN' }, process.env.JWT_SECRET)}` },
    body: JSON.stringify({ dayOfWeek: 2, startTime: '10:00', endTime: '11:30', subject: 'TEST 101 (BLIS 1-A)', room: 'RM 102' }),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, FACULTY);
  assert.equal(sent[0].message, 'Old: TEST 101 (BLIS 1-A) in RM 101, Monday 8:00 AM - 9:30 AM. New: TEST 101 (BLIS 1-A) in RM 102, Tuesday 10:00 AM - 11:30 AM.');
  assert.doesNotMatch(sent[0].message, /\bis now\b|\bwas\b/);
});
