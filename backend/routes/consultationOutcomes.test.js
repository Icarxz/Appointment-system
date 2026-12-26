// CCIS Sync 13: the missed and cancelled consultations of a faculty member, with only what the log filters read, for the count per month.
// The real route and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/consultationOutcomes.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY = '64b000000000000000000001', OTHER = '64b000000000000000000002';
const query = (value) => { const q = { select: () => q, populate: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
let lastFilter, callerRole;
require('../models/User').findById = (id) => query({ _id: id, role: callerRole, accountStatus: 'ACTIVE' });
require('../models/Appointment').find = (filter) => { lastFilter = filter; return query([{ date: '2026-10-01', status: 'MISSED (STUDENT)', reason: 'Thesis Consultation', studentName: 'Test Student', studentSection: 'BS INFO 3A', studentId: { gender: 'Female' }, casePresented: 'not sent' }]); };

const app = express().use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());
const get = async (id, as, role) => {
  callerRole = role;
  const token = jwt.sign({ userId: as, role }, process.env.JWT_SECRET);
  const res = await fetch(`${base}/consultation-outcomes/${id}`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json() };
};

test('the faculty member gets their missed and cancelled consultations with only the fields the filters read', async () => {
  const { status, body } = await get(FACULTY, FACULTY, 'FACULTY');
  assert.equal(status, 200);
  assert.deepEqual(body, [{ date: '2026-10-01', status: 'MISSED (STUDENT)', reason: 'Thesis Consultation', studentName: 'Test Student', studentSection: 'BS INFO 3A', studentId: { gender: 'Female' } }]);
  assert.deepEqual(lastFilter.status.$in.sort(), ['CANCELLED (FACULTY ON LEAVE)', 'CANCELLED BY FACULTY', 'CANCELLED BY STUDENT', 'MISSED (FACULTY)', 'MISSED (STUDENT)']);
  assert.equal(lastFilter.facultyId, FACULTY);
});

test('another faculty member cannot read them; a student cannot either; the Admin can', async () => {
  assert.equal((await get(FACULTY, OTHER, 'FACULTY')).status, 403);
  assert.equal((await get(FACULTY, OTHER, 'STUDENT')).status, 403);
  assert.equal((await get(FACULTY, OTHER, 'ADMIN')).status, 200);
});
