// CCIS Sync 11: an import whose class is already in another account's schedule is blocked at the check and at the
// confirm, with no name for a faculty member and the name for the Admin. The real routes run over HTTP; only the
// database is replaced. Invented subjects, sections, rooms and names only.
// Run from backend/: node --test routes/classConflicts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const ME = '64b000000000000000000002', OTHER = '64b000000000000000000003', OFF = '64b000000000000000000004', ADMIN = '64b000000000000000000001';
const SET1 = '64b0000000000000000000a1';
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, limit: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const people = {
  [ME]: { _id: ME, name: 'Test Faculty One', role: 'FACULTY', accountStatus: 'ACTIVE' },
  [OTHER]: { _id: OTHER, name: 'Test Faculty Two', role: 'FACULTY', accountStatus: 'ACTIVE' },
  [OFF]: { _id: OFF, name: 'Test Faculty Off', role: 'FACULTY', accountStatus: 'ARCHIVED' },
  [ADMIN]: { _id: ADMIN, name: 'Test Admin', role: 'ADMIN', accountStatus: 'ACTIVE' },
};

let theirClasses, created;
const User = require('../models/User');
User.findById = (id) => query(people[String(id)] || null);
const roleMatches = (role, want) => (want && want.$in ? want.$in.includes(role) : role === want);
User.findOne = (f) => query(people[String(f._id)] && roleMatches(people[String(f._id)].role, f.role) ? people[String(f._id)] : null);
// The route asks for the other enabled Faculty and Dean accounts.
User.find = (f) => query(Object.values(people).filter((p) => p._id !== String(f._id.$ne) && f.role.$in.includes(p.role) && !f.accountStatus.$nin.includes(p.accountStatus)));
const ScheduleSet = require('../models/ScheduleSet');
ScheduleSet.find = (f) => query(f.facultyId === ME ? [{ _id: SET1, facultyId: ME, name: 'Schedule 1', slot: 1, deleted: false }] : []);
ScheduleSet.create = async () => { created += 1; throw new Error('must not create'); };
require('../models/ScheduleState').findOneAndUpdate = () => query({ activeSetId: SET1 });
const Activation = require('../models/ScheduleActivation');
Activation.find = () => query([]);
Activation.exists = async () => true;
require('../models/Schedule').find = (f) => query(theirClasses.filter((c) => f.facultyId.$in.map(String).includes(c.facultyId)));
require('../models/ConsultationHours').find = () => query([]);
require('../models/AddedConsultationHours').find = () => query([]);

const app = express().use(express.json()).use('/api/schedule-import', require('./scheduleImport'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/schedule-import`; });
test.after(() => server.close());
test.beforeEach(() => { theirClasses = []; created = 0; });

const token = (user) => jwt.sign({ userId: user, role: people[user].role }, process.env.JWT_SECRET);
const draft = {
  facultyId: ME, newSchedule: { name: 'Imported' }, identityConfirmed: true, workload: {},
  metadata: { term: 'First Semester', academicYear: '2026-2027', effectivityDate: '2026-08-10' },
  classes: [{ dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 101', section: 'BLIS 1-A', room: 'RM 301' }],
  consultationHours: [{ dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }, { dayOfWeek: 4, startTime: '13:00', endTime: '15:00' }],
};
async function post(path, user) {
  const res = await fetch(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token(user)}` }, body: JSON.stringify(draft) });
  return { status: res.status, body: await res.json() };
}
const theirs = (o) => ({ facultyId: OTHER, dayOfWeek: 1, startTime: '09:00', endTime: '10:30', subject: 'TEST 101 (BLIS 1-A)', room: 'RM 777', ...o });

test('the check blocks a class that is in another account\'s schedule, without their name or class', async () => {
  theirClasses = [theirs()];
  const { status, body } = await post('validate', ME);
  assert.equal(status, 200);
  assert.equal(body.ok, false);
  const e = body.errors.find((x) => x.code === 'CLASS_IN_OTHER_SCHEDULE');
  assert.ok(e, JSON.stringify(body.errors));
  assert.doesNotMatch(JSON.stringify(body), /Test Faculty Two|RM 777|64b000000000000000000003/);
});

test('the Admin is told whose schedule it is', async () => {
  theirClasses = [theirs()];
  const { body } = await post('validate', ADMIN);
  assert.match(body.errors.find((x) => x.code === 'CLASS_IN_OTHER_SCHEDULE').message, /Test Faculty Two's schedule/);
});

test('a room in use blocks, a busy section only warns, and a disabled account does not count', async () => {
  theirClasses = [theirs({ subject: 'TEST 909 (BLIS 4-C)', room: 'RM 301' })];
  let { body } = await post('validate', ME);
  assert.ok(body.errors.some((x) => x.code === 'ROOM_IN_USE'));
  theirClasses = [theirs({ subject: 'TEST 505 (BLIS 1-A)' })];
  ({ body } = await post('validate', ME));
  assert.equal(body.ok, true, JSON.stringify(body.errors));
  assert.ok(body.warnings.some((x) => x.code === 'SECTION_BUSY'));
  theirClasses = [theirs({ facultyId: OFF })];
  ({ body } = await post('validate', ME));
  assert.equal(body.ok, true, JSON.stringify(body.errors));
});

test('the confirm refuses it again and creates nothing', async () => {
  theirClasses = [theirs()];
  const { status, body } = await post('confirm', ME);
  assert.equal(status, 422);
  assert.ok(body.errors.some((x) => x.code === 'CLASS_IN_OTHER_SCHEDULE'));
  assert.equal(created, 0);
});
