// The period (from / to) on the Analytics requests. The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/analyticsPeriod.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY_ID = '64b000000000000000000001', OTHER_ID = '64b000000000000000000002';
let hoursAsked = 0;
Object.assign(require('../utils/scheduleResolver'), { loadDatedSchedules: async () => { hoursAsked += 1; return new Map(); } });
const query = (value) => { const q = { select: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
const User = require('../models/User');
User.find = () => query([{ _id: FACULTY_ID, name: 'Sample Faculty', role: 'FACULTY', accountStatus: 'ACTIVE' }]);
let role = 'ADMIN';
User.findById = (id) => query({ _id: id, name: 'Sample Faculty', role, accountStatus: 'ACTIVE' });
require('../models/ConsultationHours').distinct = async () => [];
require('../models/AddedConsultationHours').distinct = async () => [];

const row = (date, createdAt, facultyId = FACULTY_ID) => ({ status: 'COMPLETED', date, time: '09:00', studentId: 's1', studentName: 'Maria Santos', facultyId, reason: 'Thesis Consultation', createdAt: new Date(createdAt) });
const rows = [
  row('2026-10-20', '2026-10-15T02:00:00Z'),
  row('2027-01-05', '2026-12-31T15:59:00Z'), // sent Dec 31, 11:59 PM in Manila, for the next semester
  row('2027-01-06', '2026-12-31T16:00:00Z'), // sent Jan 1, 12:00 AM in Manila
  row('2026-03-10', '2026-03-01T02:00:00Z'),
  row('2026-10-21', '2026-10-15T02:00:00Z', OTHER_ID),
];
// The few query words the route uses, so the test fails when the route asks the database for the wrong rows.
const within = (value, rule) => value !== undefined && (rule.$gte === undefined || value >= rule.$gte) && (rule.$lte === undefined || value <= rule.$lte);
const matches = (r, filter) => Object.entries(filter).every(([key, rule]) => (key === '$or' ? rule.some((f) => matches(r, f)) : key === 'facultyId' ? String(r.facultyId) === String(rule) : within(r[key], rule)));
let loaded = 0;
require('../models/Appointment').find = (filter) => { const hit = rows.filter((r) => matches(r, filter)); loaded = hit.length; return query(hit); };

const app = express().use('/api/analytics', require('./analytics'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/analytics`;
});
test.after(() => server.close());
async function call(path, as = 'ADMIN') {
  role = as;
  const token = jwt.sign({ userId: FACULTY_ID, role: as }, process.env.JWT_SECRET);
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
}
const SEM = 'from=2026-08-01&to=2026-12-31';
const total = (series) => series.reduce((s, p) => s + p.value, 0);

test('without a period the report still has every appointment', async () => {
  const { status, body } = await call('/report');
  assert.deepEqual([status, body.kpis.requests.total, body.period], [200, 5, { from: '', to: '' }]);
});

test('with a period the report has only that period, for the Admin and the Dean', async () => {
  for (const as of ['ADMIN', 'DEAN']) {
    const { status, body } = await call(`/report?${SEM}`, as);
    assert.deepEqual([status, body.kpis.requests.total, body.period.from, body.period.to], [200, 2, '2026-08-01', '2026-12-31'], as);
    assert.equal(total(body.weeklyCreated) <= 3, true);
    assert.equal(loaded, 3); // two dated in the semester, one sent in it for the next
  }
});

test('faculty see only their own appointments in the period', async () => {
  const { status, body } = await call(`/me?${SEM}`, 'FACULTY');
  assert.deepEqual([status, body.kpis.requests.total, loaded], [200, 1, 2]);
});

test('the CSV files cover the same period as the screen', async () => {
  const shared = await call(`/report.csv?${SEM}`);
  assert.match(shared.text, /2026-08-01 to 2026-12-31/);
  assert.match(shared.text, /Requests \(total\),2\r\n/);
  const mine = await call(`/me.csv?${SEM}`, 'FACULTY');
  assert.match(mine.text, /2026-08-01 to 2026-12-31/);
  assert.match(mine.text, /Requests \(total\),1\r\n/);
});

test('a wrong date is refused with a clear message on all four requests', async () => {
  for (const [path, as] of [['/report', 'ADMIN'], ['/report.csv', 'ADMIN'], ['/me', 'FACULTY'], ['/me.csv', 'FACULTY']]) {
    const bad = await call(`${path}?from=2026-02-31`, as);
    assert.deepEqual([bad.status, bad.body.error], [400, 'Use valid from and to dates in YYYY-MM-DD format.'], path);
    const turned = await call(`${path}?from=2026-12-31&to=2026-08-01`, as);
    assert.deepEqual([turned.status, turned.body.error], [400, 'The from date must not be after the to date.'], path);
  }
});

test('a past period does not use this week\'s consultation hours', async () => {
  hoursAsked = 0;
  await call('/me?from=2020-01-01&to=2020-12-31', 'FACULTY');
  assert.equal(hoursAsked, 0);
  await call('/me', 'FACULTY');
  assert.equal(hoursAsked, 1);
});

test('who may open which report is unchanged', async () => {
  assert.deepEqual([(await call(`/report?${SEM}`, 'FACULTY')).status, (await call(`/report?${SEM}`, 'STUDENT')).status, (await call(`/me?${SEM}`, 'STUDENT')).status, (await call(`/me?${SEM}`, 'ADMIN')).status], [403, 403, 403, 403]);
});
