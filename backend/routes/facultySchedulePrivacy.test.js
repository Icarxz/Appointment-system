// What the schedule routes send to each role. The real router and login check run over HTTP; only the database reads are
// replaced, so no database is needed. Run from backend/: node --test routes/facultySchedulePrivacy.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');

const FACULTY_ID = '64b000000000000000000001';
const VIEWER_ID = '64b000000000000000000002';
const ROWS = {
  classes: [{ _id: 'c1', facultyId: FACULTY_ID, subject: 'IT 301', room: 'Lab 2', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'ALL' }],
  official: [{ _id: 'h1', facultyId: FACULTY_ID, dayOfWeek: 1, startTime: '13:00', endTime: '14:00', weekSet: 'ALL' }],
  added: [],
};

// Replace the database reads before the router is loaded (it takes these functions when it loads).
const resolver = require('../utils/scheduleResolver');
Object.assign(resolver, {
  weekPatternOn: async () => ROWS,
  loadTerms: async () => [],
  loadSemesterSchedule: async () => ({ weekFor: () => ({ semesterKey: null }), forSemester: () => ROWS }),
  editorSemesters: async () => ({ currentKey: null, nextKey: null, legacy: true }),
});
const User = require('../models/User');
let role = 'STUDENT';
User.findById = () => ({ select: () => ({ lean: async () => ({ role, accountStatus: 'ACTIVE' }) }) });

const app = express().use('/api/faculty', require('./faculty'));
let server, base;
test.before(async () => {
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/faculty`;
});
test.after(() => server.close());

async function get(path, as) {
  if (as) role = as;
  const headers = as ? { authorization: `Bearer ${jwt.sign({ userId: VIEWER_ID, role: as }, process.env.JWT_SECRET)}` } : {};
  const res = await fetch(`${base}/${path}`, { headers });
  return { status: res.status, text: await res.text() };
}

for (const path of [`my-schedule/${FACULTY_ID}`, `semester-schedule/${FACULTY_ID}`]) {
  const name = path.split('/')[0];
  test(`${name}: a student gets the class times but not the subject or room`, async () => {
    const { status, text } = await get(path, 'STUDENT');
    assert.equal(status, 200);
    assert.match(text, /"startTime":"09:00"/);
    assert.doesNotMatch(text, /IT 301|"subject"/);
    assert.doesNotMatch(text, /Lab 2|"room"/);
  });
  test(`${name}: faculty, Dean and Admin still get the subject and room`, async () => {
    for (const as of ['FACULTY', 'DEAN', 'ADMIN']) {
      const { status, text } = await get(path, as);
      assert.equal(status, 200, as);
      assert.match(text, /IT 301/, as);
      assert.match(text, /Lab 2/, as);
    }
  });
}

test('public-schedule: refused without logging in, open to every role after logging in', async () => {
  const path = `faculty/${FACULTY_ID}/public-schedule`;
  assert.equal((await get(path)).status, 401);
  for (const as of ['STUDENT', 'FACULTY', 'DEAN', 'ADMIN']) {
    const { status, text } = await get(path, as);
    assert.equal(status, 200, as);
    assert.match(text, /"startTime":"09:00"/);
    assert.doesNotMatch(text, /IT 301|Lab 2/);
  }
});
