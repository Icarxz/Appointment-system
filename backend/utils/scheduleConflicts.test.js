// Doc 11: classes that clash with another account's schedule. Invented subjects, sections, rooms and names only.
// Run from backend/: node --test utils/scheduleConflicts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { findClassConflicts, splitSubject, withConflicts } = require('./scheduleConflicts');

const draft = (o) => ({ id: 'c1', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 101', section: 'BLIS 1-A', room: 'RM 301', ...o });
const other = (classes, name = 'Pat Example') => ({ facultyId: 'o1', name, classes });
const saved = (o) => ({ dayOfWeek: 1, startTime: '09:00', endTime: '10:30', subject: 'TEST 101 (BLIS 1-A)', room: 'RM 999', ...o });

test('the section is read from the saved subject text', () => {
  assert.deepEqual(splitSubject('TEST 101 (BLIS 1-A)'), { course: 'TEST 101', section: 'BLIS 1-A' });
  assert.deepEqual(splitSubject('TEST 101'), { course: 'TEST 101', section: '' });
});

test('A: the same class at an overlapping time blocks, and a faculty member is not told whose it is', () => {
  const r = findClassConflicts([draft()], [other([saved()])], 'FACULTY');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'CLASS_IN_OTHER_SCHEDULE');
  assert.deepEqual(r.errors[0].ref, { type: 'class', id: 'c1' });
  assert.doesNotMatch(r.errors[0].message, /Pat Example|RM 999|10:30/);
  assert.match(r.errors[0].message, /another faculty member's schedule/);
});

test('A for the Admin names the account, the time and the room', () => {
  const r = findClassConflicts([draft()], [other([saved()])], 'ADMIN');
  assert.match(r.errors[0].message, /Pat Example's schedule \(Monday 9:00 AM to 10:30 AM, room RM 999\)/);
});

test('spacing, case and dashes do not hide a clash', () => {
  const r = findClassConflicts([draft({ subject: 'test101', section: 'blis 1a' })], [other([saved()])], 'DEAN');
  assert.equal(r.errors[0].code, 'CLASS_IN_OTHER_SCHEDULE');
});

test('B: the same room at an overlapping time blocks, without naming the other class', () => {
  const r = findClassConflicts([draft()], [other([saved({ subject: 'TEST 909 (BLIS 4-C)', room: 'rm301' })])], 'FACULTY');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'ROOM_IN_USE');
  assert.doesNotMatch(r.errors[0].message, /TEST 909|Pat Example|BLIS 4-C/);
  const admin = findClassConflicts([draft()], [other([saved({ subject: 'TEST 909 (BLIS 4-C)', room: 'rm301' })])], 'ADMIN');
  assert.match(admin.errors[0].message, /by Pat Example \(TEST 909 \(BLIS 4-C\), Monday 9:00 AM to 10:30 AM\)/);
});

test('C: the same section with another course only warns', () => {
  const r = findClassConflicts([draft()], [other([saved({ subject: 'TEST 505 (BLIS 1-A)' })])], 'FACULTY');
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].code, 'SECTION_BUSY');
  assert.doesNotMatch(r.warnings[0].message, /TEST 505|Pat Example/);
});

test('one clash per row: A wins over B, and C is dropped when the row is blocked', () => {
  const r = findClassConflicts([draft()], [other([saved({ room: 'RM 301' }), saved({ subject: 'TEST 505 (BLIS 1-A)' })])], 'FACULTY');
  assert.deepEqual(r.errors.map(e => e.code), ['CLASS_IN_OTHER_SCHEDULE']);
  assert.equal(r.warnings.length, 0);
});

test('no clash: touching times, another day, no section, or a room that is not a real room', () => {
  const none = (d, o) => { const r = findClassConflicts([draft(d)], [other([saved(o)])], 'FACULTY'); return r.errors.length + r.warnings.length; };
  assert.equal(none({}, { startTime: '09:30', endTime: '11:00' }), 0); // starts when mine ends
  assert.equal(none({}, { dayOfWeek: 2 }), 0);
  assert.equal(none({ section: '' }, { subject: 'TEST 101' }), 0); // two sections of a course may run at once
  assert.equal(none({ room: 'TBA' }, { subject: 'TEST 909', room: 'TBA' }), 0);
  assert.equal(none({ startTime: '' }, {}), 0); // a broken time is reported by the draft check itself
});

test('withConflicts adds the clashes to a report and updates ok and the counts', () => {
  const report = { ok: true, errors: [], warnings: [], summary: { errorCount: 0, warningCount: 0 } };
  withConflicts(report, findClassConflicts([draft()], [other([saved()])], 'FACULTY'));
  assert.equal(report.ok, false);
  assert.equal(report.summary.errorCount, 1);
});
