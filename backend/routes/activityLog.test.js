// The activity log records account changes, term changes, log ins and log outs. The real server setup and routes run over
// HTTP; the database calls they make are answered here. Run from backend/: node --test routes/activityLog.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
process.env.GOOGLE_CLIENT_ID = 'test-only';
process.env.ALLOWED_EMAIL_DOMAIN = 'test.invalid';
process.env.ADMIN_EMAILS = '';
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { OAuth2Client } = require('google-auth-library');
mongoose.connect = () => new Promise(() => {}); // server.js must not reach a database or start its jobs
const app = require('../server');
const User = require('../models/User');
const Term = require('../models/Term');
const HistoryEvent = require('../models/HistoryEvent');

const ids = { ADMIN: '64b000000000000000000004', STUDENT: '64b000000000000000000002' };
let person, events, historyDown, term, match;

const thenable = (value) => ({ select: () => thenable(value), lean: async () => value, then: (ok, bad) => Promise.resolve(value).then(ok, bad) });
User.findById = (id) => thenable(String(id) === ids.ADMIN ? { _id: id, role: 'ADMIN', accountStatus: 'ACTIVE' } : person);
User.findOne = (filter) => thenable(!filter._id && filter.email === person.email ? person : null); // _id: the "is it taken by someone else" check
User.find = () => thenable([]);
Term.find = () => thenable([]);
Term.findById = async () => term;
Term.create = async (value) => ({ _id: 't1', ...value });
HistoryEvent.create = async (event) => { if (historyDown) throw new Error('history down'); events.push(event); return event; };
HistoryEvent.exists = async (filter) => events.some((e) => e.eventType === filter.eventType && e.details.session === filter['details.session']) || null;
HistoryEvent.aggregate = (pipeline) => { match = pipeline[0].$match; return { allowDiskUse: async () => [{ total: [], rows: [] }] }; };
HistoryEvent.populate = async () => {};
OAuth2Client.prototype.verifyIdToken = async () => ({ getPayload: () => ({ email: person.email, email_verified: true, hd: 'test.invalid', sub: 'g1', name: 'x' }) });

let server, base;
const { error: originalError } = console;
test.before(async () => {
  console.error = () => {};
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { console.error = originalError; server.close(); });
test.beforeEach(() => {
  events = []; historyDown = false; match = null;
  person = new User({
    _id: ids.STUDENT, role: 'STUDENT', name: 'Ana Cruz', email: 'ana@test.invalid', schoolId: '2022-S00001', programPosition: 'BS INFO 3A',
    gender: 'Female', accountStatus: 'ACTIVE', isVerified: true, onboardingComplete: true, credentialsConfirmedAt: new Date(), privacyAcceptedAt: new Date(),
  });
  person.save = async () => person;
  term = { _id: '64b0000000000000000000c1', name: 'Summer', academicYear: '2025-2026', startDate: '2026-05-04', endDate: '2026-07-03', save: async () => {}, deleteOne: async () => {} };
});

async function send(role, method, url, body) {
  const token = role && jwt.sign({ userId: ids[role], role }, process.env.JWT_SECRET);
  const res = await fetch(base + url, {
    method, body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, body: await res.json() };
}
const summary = () => events.map((e) => [e.eventType, String(e.userId), String(e.actorId), e.actorRole, e.details]);

test('changing an email records the old and the new address; the same address again records nothing', async () => {
  assert.equal((await send('ADMIN', 'PATCH', `/api/faculty/users/${ids.STUDENT}/email`, { email: 'ana.cruz@test.invalid' })).status, 200);
  assert.deepEqual(summary(), [['EMAIL_CHANGED', ids.STUDENT, ids.ADMIN, 'ADMIN', { changes: [{ field: 'email', from: 'ana@test.invalid', to: 'ana.cruz@test.invalid' }] }]]);
  events = [];
  await send('ADMIN', 'PATCH', `/api/faculty/users/${ids.STUDENT}/email`, { email: 'ana.cruz@test.invalid' });
  assert.deepEqual(events, []);
});

test('the separate name and ID forms and the full profile form all record old and new values', async () => {
  assert.equal((await send('ADMIN', 'PATCH', `/api/faculty/users/${ids.STUDENT}/name`, { name: 'Ana Reyes' })).status, 200);
  assert.equal((await send('ADMIN', 'PATCH', `/api/faculty/users/${ids.STUDENT}/id`, { idValue: '2022-S00002' })).status, 200);
  assert.equal((await send('ADMIN', 'PATCH', `/api/faculty/users/${ids.STUDENT}/profile`, { program: 'BS INFO', year: '4', section: 'A' })).status, 200);
  assert.deepEqual(events.map((e) => [e.eventType, e.details.changes]), [
    ['PROFILE_UPDATED', [{ field: 'name', from: 'Ana Cruz', to: 'Ana Reyes' }]],
    ['PROFILE_UPDATED', [{ field: 'schoolId', from: '2022-S00001', to: '2022-S00002' }]],
    ['PROFILE_UPDATED', [{ field: 'programPosition', from: 'BS INFO 3A', to: 'BS INFO 4A' }]],
  ]);
});

test('the program form records the old and the new program', async () => {
  const faculty = { _id: ids.STUDENT, role: 'FACULTY', name: 'Ben Lim', program: 'BS INFO', programPosition: 'Faculty' };
  const { findOne, findOneAndUpdate } = User;
  User.findOne = () => thenable(faculty);
  User.findOneAndUpdate = (_filter, update) => thenable({ ...faculty, program: update.$set ? update.$set.program : undefined });
  try {
    assert.equal((await send('ADMIN', 'PATCH', `/api/faculty/program/${ids.STUDENT}`, { program: 'BLIS' })).status, 200);
    await send('ADMIN', 'PATCH', `/api/faculty/program/${ids.STUDENT}`, { program: 'BS INFO' }); // not a change
  } finally { Object.assign(User, { findOne, findOneAndUpdate }); }
  assert.deepEqual(events.map((e) => [e.eventType, e.details]), [['PROFILE_UPDATED', { fields: ['program'], changes: [{ field: 'program', from: 'BS INFO', to: 'BLIS' }] }]]);
});

test('adding, changing and deleting a term is recorded; saving it without a change is not', async () => {
  const value = { name: 'Summer', academicYear: '2025-2026', startDate: '2026-05-04', endDate: '2026-07-03' };
  assert.equal((await send('ADMIN', 'POST', '/api/terms', value)).status, 201);
  assert.equal((await send('ADMIN', 'PUT', `/api/terms/${term._id}`, value)).status, 200);
  assert.equal((await send('ADMIN', 'PUT', `/api/terms/${term._id}`, { ...value, endDate: '2026-07-10' })).status, 200);
  assert.equal((await send('ADMIN', 'DELETE', `/api/terms/${term._id}`)).status, 200);
  const facts = { term: 'Summer', academicYear: '2025-2026', startDate: '2026-05-04' };
  assert.deepEqual(summary(), [
    ['TERM_ADDED', ids.ADMIN, ids.ADMIN, 'ADMIN', { ...facts, endDate: '2026-07-03' }],
    ['TERM_UPDATED', ids.ADMIN, ids.ADMIN, 'ADMIN', { ...facts, endDate: '2026-07-10', changes: [{ field: 'endDate', from: '2026-07-03', to: '2026-07-10' }] }],
    ['TERM_DELETED', ids.ADMIN, ids.ADMIN, 'ADMIN', { ...facts, endDate: '2026-07-10' }],
  ]);
});

test('a log in is recorded, and a log that cannot be written does not stop the log in', async () => {
  person.googleSub = 'g1';
  const ok = await send(null, 'POST', '/api/auth/google', { credential: 'x' });
  assert.equal(ok.status, 200);
  assert.deepEqual(summary(), [['LOG_IN', ids.STUDENT, ids.STUDENT, 'STUDENT', {}]]);
  historyDown = true;
  const still = await send(null, 'POST', '/api/auth/google', { credential: 'x' });
  assert.equal(still.status, 200);
  assert.ok(still.body.token);
});

test('a log out is recorded once for each log in, and needs a valid log in', async () => {
  assert.equal((await send('STUDENT', 'POST', '/api/auth/logout')).status, 200);
  assert.deepEqual(events.map((e) => [e.eventType, String(e.userId), e.actorRole]), [['LOG_OUT', ids.STUDENT, 'STUDENT']]);
  const iat = events[0].details.session;
  const again = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${jwt.sign({ userId: ids.STUDENT, role: 'STUDENT', iat }, process.env.JWT_SECRET)}` } });
  assert.equal(again.status, 200);
  assert.equal(events.length, 1);
  assert.equal((await send(null, 'POST', '/api/auth/logout')).status, 401);
});

test('the activity list leaves log ins out unless the Admin picks them', async () => {
  await send('ADMIN', 'GET', '/api/history/activity');
  assert.deepEqual(match, { eventType: { $nin: ['LOG_IN', 'LOG_OUT'] } });
  await send('ADMIN', 'GET', '/api/history/activity?group=LOGIN');
  assert.deepEqual(match, { eventType: { $in: ['LOG_IN', 'LOG_OUT'] } });
  assert.equal((await send('STUDENT', 'GET', '/api/history/activity?group=LOGIN')).status, 403);
});
