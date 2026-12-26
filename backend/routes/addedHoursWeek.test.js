// CCIS Sync 16 (panelist request, owner Dec 27 2026): the Master Schedule draws added consultation hours, "This week only"
// ones included. GET /added-hours/of/:id?withDated=1 gives the every-week hours of the tab in use that week plus the
// one-time hours dated Monday to Sunday of that week; without it, the reply is unchanged (every-week hours only).
// Run from backend/: node --test routes/addedHoursWeek.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const { makeTabSchedule } = require('../utils/scheduleSets');

const FACULTY = '64b000000000000000000021', STUDENT = '64b000000000000000000022';
const people = { [FACULTY]: { role: 'FACULTY', name: 'Sample Faculty' }, [STUDENT]: { role: 'STUDENT', name: 'Sample Student', onboardingComplete: true } };
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const User = require('../models/User');
User.findById = (u) => query(people[String(u)] ? { _id: u, accountStatus: 'ACTIVE', ...people[String(u)] } : null);

// One tab; every-week added hours on Wednesday, one-time hours on Thursday Dec 31 (this week) and Thursday Jan 7 (next week).
const schedule = makeTabSchedule({ log: [], defaultSetId: '', entries: {
  classes: [], official: [],
  added: [
    { _id: 'w1', facultyId: FACULTY, dayOfWeek: 3, startTime: '10:00', endTime: '12:00', repeat: true },
    { _id: 'o1', facultyId: FACULTY, dayOfWeek: 4, startTime: '16:00', endTime: '17:00', repeat: false, date: '2026-12-31' },
    { _id: 'o2', facultyId: FACULTY, dayOfWeek: 4, startTime: '16:00', endTime: '17:00', repeat: false, date: '2027-01-07' },
  ],
} });
const { weekPattern } = require('../utils/tabReads');
Object.assign(require('../utils/scheduleResolver'), {
  loadDatedSchedule: async () => schedule,
  weekPatternOn: async (_id, date) => weekPattern(schedule, date),
});

const app = express().use(express.json()).use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());
const token = (u) => jwt.sign({ userId: u, role: people[u].role }, process.env.JWT_SECRET);
const get = (path) => fetch(base + path, { headers: { authorization: `Bearer ${token(FACULTY)}` } }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('withDated=1: every-week hours plus the one-time hours of that week only, with repeat and date', async () => {
  const r = await get(`/added-hours/of/${FACULTY}?date=2026-12-28&withDated=1`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, [
    { _id: 'w1', dayOfWeek: 3, startTime: '10:00', endTime: '12:00', weekSet: 'ALL', repeat: true },
    { _id: 'o1', dayOfWeek: 4, startTime: '16:00', endTime: '17:00', weekSet: 'ALL', repeat: false, date: '2026-12-31' },
  ]);
  const next = await get(`/added-hours/of/${FACULTY}?date=2027-01-04&withDated=1`);
  assert.deepEqual(next.body.map((h) => h._id), ['w1', 'o2']);
});

test('without withDated the reply is unchanged: every-week hours only, no repeat or date', async () => {
  const r = await get(`/added-hours/of/${FACULTY}?date=2026-12-28`);
  assert.deepEqual(r.body, [{ _id: 'w1', dayOfWeek: 3, startTime: '10:00', endTime: '12:00', weekSet: 'ALL' }]);
});
