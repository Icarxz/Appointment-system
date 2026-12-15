import assert from 'node:assert/strict';
import test from 'node:test';
import { weekdayColumn, countText } from './weekUtils.ts';

test('the day view opens on today: Monday is column 0, Wednesday 2, Sunday 6', () => {
  assert.equal(weekdayColumn(new Date(2026, 11, 14)), 0);   // Mon, Dec 14, 2026
  assert.equal(weekdayColumn(new Date(2026, 11, 16)), 2);   // Wed, Dec 16
  assert.equal(weekdayColumn(new Date(2026, 11, 19)), 5);   // Sat, Dec 19
  assert.equal(weekdayColumn(new Date(2026, 11, 20)), 6);   // Sun, Dec 20
});

test('counts read "1 consultation", "2 consultations", "0 consultations"', () => {
  assert.equal(countText(1, 'consultation'), '1 consultation');
  assert.equal(countText(2, 'consultation'), '2 consultations');
  assert.equal(countText(0, 'consultation'), '0 consultations');
});
