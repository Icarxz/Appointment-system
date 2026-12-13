import test from 'node:test';
import assert from 'node:assert/strict';
import { historyTabs, statusWindow } from './historyTabs.ts';

test('each role sees the History tabs that hold records for it', () => {
  assert.deepEqual(historyTabs('STUDENT'), ['consultations', 'account']);
  assert.deepEqual(historyTabs('FACULTY'), ['consultations', 'schedule', 'status', 'account']);
  assert.deepEqual(historyTabs('DEAN'), ['consultations', 'schedule', 'status', 'account']);
  assert.deepEqual(historyTabs('ADMIN'), ['account']); // the Admin books no consultations and has no schedule
  assert.deepEqual(historyTabs(''), ['consultations', 'account']);
});

test('a status window on one Manila day names the day once; longer ones name both days', () => {
  assert.equal(statusWindow('2026-12-09T03:00:00.000Z', '2026-12-09T05:00:00.000Z'), 'Dec 9, 2026, 11:00 AM – 1:00 PM');
  assert.equal(statusWindow('2026-12-15T00:00:00.000Z', '2026-12-16T15:59:59.000Z'), 'Dec 15, 2026, 8:00 AM – Dec 16, 2026, 11:59 PM');
  // 11 PM to 1 AM Manila crosses midnight, although both are Dec 9 in UTC
  assert.equal(statusWindow('2026-12-09T15:00:00.000Z', '2026-12-09T17:00:00.000Z'), 'Dec 9, 2026, 11:00 PM – Dec 10, 2026, 1:00 AM');
  assert.equal(statusWindow('2026-10-01T00:00:00.000Z', null), 'Oct 1, 2026, 8:00 AM');
});
