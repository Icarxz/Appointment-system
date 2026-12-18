// Run from backend/: node --test utils/lastRoleDetails.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { planLastRoleDetails } = require('./lastRoleDetails');

const ev = (userId, day, fromRole, toRole, programPosition) => ({
  userId, occurredAt: `2026-12-${day}T08:00:00Z`, details: { fromRole, toRole, ...(programPosition === undefined ? {} : { previousRoleDetails: { programPosition } }) },
});

test('a student who became Faculty keeps the cohort; a faculty member who became a Student keeps the position', () => {
  const { updates, counts } = planLastRoleDetails(
    [ev('a', 10, 'STUDENT', 'FACULTY', 'BS INFO 3A'), ev('b', 11, 'DEAN', 'STUDENT', 'Dean')],
    [{ _id: 'a' }, { _id: 'b' }],
  );
  assert.deepEqual(updates, [{ userId: 'a', set: { lastStudentCohort: 'BS INFO 3A' } }, { userId: 'b', set: { lastStaffPosition: 'Dean' } }]);
  assert.deepEqual([counts.used, counts.accounts], [2, 2]);
});

test('the latest role change wins, and both fields can be filled for one account', () => {
  const { updates } = planLastRoleDetails([
    ev('a', 12, 'STUDENT', 'FACULTY', 'BLIS 2B'), ev('a', 10, 'STUDENT', 'FACULTY', 'BS INFO 3A'), ev('a', 11, 'FACULTY', 'STUDENT', 'Librarian'),
  ], [{ _id: 'a' }]);
  assert.deepEqual(updates, [{ userId: 'a', set: { lastStudentCohort: 'BLIS 2B', lastStaffPosition: 'Librarian' } }]);
});

test('nothing is overwritten, and unusable events are counted and skipped', () => {
  const { updates, counts } = planLastRoleDetails([
    ev('a', 10, 'STUDENT', 'FACULTY', 'BS INFO 3A'), // already set
    ev('b', 10, 'FACULTY', 'DEAN', 'Faculty'),          // staff to staff: nothing is overwritten that matters
    ev('c', 10, 'STUDENT', 'FACULTY'),                 // no details (approximate History row)
    ev('d', 10, 'STUDENT', 'FACULTY', 'BS INFO 3A'),   // account deleted
    ev('e', 10, 'STUDENT', 'FACULTY', 'BS INFO 9Z'),   // not a real cohort
  ], [{ _id: 'a', lastStudentCohort: 'BLIS 1A' }, { _id: 'b' }, { _id: 'c' }, { _id: 'e' }]);
  assert.deepEqual(updates, []);
  assert.deepEqual(counts, { events: 5, used: 0, noDetails: 1, notUsable: 2, accountGone: 1, alreadySet: 1, accounts: 0 });
});
