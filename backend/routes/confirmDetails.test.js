// CCIS Sync 10: a person confirms their own account details only when every detail but gender is filled, and a Dean chooses a
// program (no employment type). The real routes and login check run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/confirmDetails.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const USER_ID = '64b000000000000000000002';
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (done, failed) => Promise.resolve(value).then(done, failed) }; return q; };

let person, saved;
const User = require('../models/User');
const fresh = () => ({ ...person, save: async function () { saved += 1; person = { ...this }; } });
User.findById = () => query(fresh());
User.findOne = () => query(null);
require('../utils/historyEvents').appendHistoryEvent = async () => {};

const app = express().use(express.json()).use('/api/auth', require('./auth'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/auth`; });
test.after(() => server.close());

async function send(method, url, body) {
  const token = jwt.sign({ userId: USER_ID, role: person.role }, process.env.JWT_SECRET);
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const confirm = () => send('POST', '/profile/confirm-credentials', { privacyAccepted: true });

// A new Dean account waiting for confirmation (onboardingComplete false, no confirmation yet).
test.beforeEach(() => {
  saved = 0;
  person = { _id: USER_ID, name: 'Cora Lim', role: 'DEAN', accountStatus: 'ACTIVE', facultyId: '2010S-00002', programPosition: 'Dean', onboardingComplete: false, credentialsConfirmedAt: null };
});

test('a Dean cannot confirm without a program, chooses one, then confirms without a gender', async () => {
  const refused = await confirm();
  assert.deepEqual([refused.status, refused.body.field, saved], [400, 'program', 0]);
  assert.match(refused.body.error, /Choose a Program/);
  const chosen = await send('PATCH', '/profile', { program: 'BS COMSCI' });
  assert.deepEqual([chosen.status, chosen.body.profile.program, chosen.body.profile.employmentType], [200, 'BS COMSCI', '']);
  const done = await confirm();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(person.credentialsConfirmedAt);
});

test('a Dean cannot set an employment type', async () => {
  assert.equal((await send('PATCH', '/profile', { employmentType: 'Part-time' })).status, 400);
});

test('a faculty member needs a program and an employment type; a student needs the program, year and section', async () => {
  Object.assign(person, { role: 'FACULTY', programPosition: 'Faculty', program: 'BLIS' });
  assert.equal((await confirm()).body.field, 'employmentType');
  Object.assign(person, { role: 'STUDENT', schoolId: '2023-S00001', facultyId: '', programPosition: 'BS INFO' });
  assert.equal((await confirm()).body.field, 'program');
  person.programPosition = 'BS INFO 3A';
  assert.equal((await confirm()).status, 200);
});
