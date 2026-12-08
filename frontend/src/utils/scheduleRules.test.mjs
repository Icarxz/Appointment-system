import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { entriesConflict, validateEntryShape, weeklyTotalsError, findConflicts, effectiveSet } from './scheduleRules.ts';

// The same cases the server runs (backend/utils/scheduleRules.test.js), so the two copies cannot drift apart.
const fixtures = JSON.parse(readFileSync(new URL('../../../backend/utils/scheduleRules.fixtures.json', import.meta.url), 'utf8'));

test('shared fixture: overlap rule (same as the server)', () => {
  for (const c of fixtures.conflicts) {
    assert.equal(entriesConflict(c.a, c.b), c.conflict, c.name);
    assert.equal(entriesConflict(c.b, c.a), c.conflict, `${c.name} (reversed)`);
  }
});

test('shared fixture: entry shape (same as the server)', () => {
  for (const c of fixtures.shapes) {
    const r = validateEntryShape(c.type, c.raw);
    assert.equal(r.ok, c.ok, c.name);
    if (c.dayOfWeek !== undefined) assert.equal(r.value.dayOfWeek, c.dayOfWeek, `${c.name}: day from the date`);
  }
});

test('shared fixture: effective set with Set A / Set B off (same as the server)', () => {
  for (const c of fixtures.effective) assert.equal(effectiveSet(c.entry, c.semester), c.set, c.name);
});

test('the Dean has the same 4-hour rule (Doc 3 Q1)', () => {
  assert.match(weeklyTotalsError('DEAN', [{ dayOfWeek: 1, startTime: '08:00', endTime: '09:00' }], false), /exactly 4 hours/);
  assert.equal(weeklyTotalsError('DEAN', [{ dayOfWeek: 1, startTime: '08:00', endTime: '12:00' }], false), null);
});

test('weekly totals per set week', () => {
  const h = (d, s, e, w = 'ALL') => ({ dayOfWeek: d, startTime: s, endTime: e, weekSet: w });
  assert.equal(weeklyTotalsError('FACULTY', [h(1, '08:00', '10:00'), h(2, '08:00', '10:00', 'A'), h(3, '08:00', '10:00', 'B')], true), null);
  assert.match(weeklyTotalsError('FACULTY', [h(1, '08:00', '10:00'), h(2, '08:00', '10:00', 'A')], true), /Set B weeks/);
  assert.deepEqual(findConflicts([h(1, '08:00', '09:00', 'A'), h(1, '08:00', '09:00', 'B')]), []);
});
