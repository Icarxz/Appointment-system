import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSide, crossesSides, hiddenSideNote, keepEarlierChoice, showSideSwitch, sideOfRole, SIDE_LABELS } from './consultationRoles.ts';

test('a former student with 3 requests as student and 5 as faculty gets the switch, starting on the current role', () => {
  const sides = { STUDENT: 3, FACULTY: 5 };
  assert.equal(showSideSwitch(sides), true);
  assert.equal(activeSide(sides, sideOfRole('FACULTY')), 'FACULTY');
  assert.equal(activeSide(sides, sideOfRole('DEAN')), 'FACULTY');
  assert.equal(activeSide(sides, 'STUDENT'), 'STUDENT');
  assert.deepEqual([SIDE_LABELS.FACULTY, SIDE_LABELS.STUDENT], ['As employee', 'As student']);
});

test('one side only, none, or not loaded yet: no switch, and every consultation is listed', () => {
  for (const sides of [{ STUDENT: 3, FACULTY: 0 }, { STUDENT: 0, FACULTY: 5 }, { STUDENT: 0, FACULTY: 0 }, null, undefined]) {
    assert.equal(showSideSwitch(sides), false);
    assert.equal(activeSide(sides, 'FACULTY'), '');
  }
});

test('the checkbox appears only between Student and Faculty or Dean, named after the earlier side', () => {
  assert.match(keepEarlierChoice('STUDENT', 'FACULTY').label, /visible as "As student"$/);
  assert.match(keepEarlierChoice('STUDENT', 'DEAN').label, /"As student"/);
  assert.match(keepEarlierChoice('FACULTY', 'STUDENT').label, /"As employee"/);
  assert.match(keepEarlierChoice('STUDENT', 'FACULTY').help, /Nothing is deleted/);
  assert.equal(keepEarlierChoice('FACULTY', 'DEAN'), null);
  assert.equal(keepEarlierChoice('DEAN', 'FACULTY'), null);
  assert.equal(crossesSides('ADMIN', 'STUDENT'), false);
});

test('the Admin is told when the side on screen is hidden from the person', () => {
  assert.equal(hiddenSideNote('Pat Example', ['STUDENT'], 'STUDENT'),
    'Pat Example does not see the consultations "As student" in their own History. This was chosen when the role changed.');
  assert.equal(hiddenSideNote('Pat Example', ['STUDENT'], 'FACULTY'), '');
  assert.match(hiddenSideNote('Pat Example', ['STUDENT'], ''), /"As student"/);
  assert.equal(hiddenSideNote('Pat Example', [], ''), '');
  assert.equal(hiddenSideNote('Pat Example', undefined, 'STUDENT'), '');
});
