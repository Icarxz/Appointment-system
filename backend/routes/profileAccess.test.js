// GET /api/auth/me also tells My Profile which roles the account has had and whether a Dean accepts requests (comment 1).
// The real route and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/profileAccess.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const USER_ID = '64b000000000000000000001', OTHER_ID = '64b000000000000000000002';
const query = (value) => { const q = { select: () => q, sort: () => q, lean: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };
const ACTIVE = new Date('2026-08-03T01:00:00Z'), CHANGED = new Date('2026-10-05T01:00:00Z');
let person;
require('../models/User').findById = () => query(person);
const events = [
  { userId: USER_ID, eventType: 'ROLE_CHANGED', occurredAt: CHANGED, details: { fromRole: 'FACULTY', toRole: 'DEAN', previousRoleDetails: { facultyId: '2020-0001' } } },
  { userId: USER_ID, eventType: 'LOG_IN', occurredAt: CHANGED, details: {} },
  { userId: OTHER_ID, eventType: 'ROLE_CHANGED', occurredAt: CHANGED, details: { fromRole: 'STUDENT', toRole: 'FACULTY' } },
];
require('../models/HistoryEvent').find = (filter) => query(events.filter((e) => Object.entries(filter).every(([k, v]) => e[k] === String(v))));

const app = express().use('/api/auth', require('./auth'));
let server, url;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  url = `http://127.0.0.1:${server.address().port}/api/auth/me`;
});
test.after(() => server.close());
test.beforeEach(() => { person = { _id: USER_ID, name: 'Ana Cruz', email: 'a@test.invalid', role: 'DEAN', accountStatus: 'ACTIVE', activatedAt: ACTIVE, acceptsConsultations: true }; });
const me = async () => {
  const token = jwt.sign({ userId: USER_ID, role: person.role }, process.env.JWT_SECRET);
  return (await fetch(url, { headers: { authorization: `Bearer ${token}` } })).json();
};

test('the profile lists the role changes of this person only, without the old account details', async () => {
  const body = await me();
  assert.equal(body.activatedAt, ACTIVE.toISOString());
  assert.deepEqual(body.roleChanges, [{ occurredAt: CHANGED.toISOString(), details: { fromRole: 'FACULTY', toRole: 'DEAN' } }]);
});

test('it says whether a Dean accepts requests; for other roles that is always false', async () => {
  assert.equal((await me()).acceptsConsultations, true);
  person.acceptsConsultations = undefined;
  assert.equal((await me()).acceptsConsultations, false);
  person = { ...person, role: 'STUDENT', acceptsConsultations: true }; // left over from an earlier role
  assert.equal((await me()).acceptsConsultations, false);
});
