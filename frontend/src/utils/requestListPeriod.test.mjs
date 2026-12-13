// The period on the request lists (comment 9): it shortens the answered requests only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_FILTERS, applyFilters, filterByPeriod, groupByRequestedDay, sortPendingFirst } from './requestList.ts';

const apt = (_id, status, date) => ({ _id, status, date, time: '10:00', reason: 'Thesis Consultation' });
const rows = [
  apt('waiting-before', 'PENDING', '2026-11-02'), apt('waiting-after', 'PENDING', '2027-01-05'),
  apt('before', 'COMPLETED', '2026-11-30'), apt('first', 'APPROVED', '2026-12-01'), apt('last', 'CANCELLED BY STUDENT', '2026-12-31'), apt('after', 'REJECTED', '2027-01-01'),
];
const ids = (range) => filterByPeriod(rows, range).map((a) => a._id);

test('All dates shows every request', () => {
  assert.equal(ids({ from: '', to: '' }).length, rows.length);
});

test('a request waiting for an answer stays on the list, whatever the period', () => {
  assert.deepEqual(ids({ from: '2020-01-01', to: '2020-12-31' }), ['waiting-before', 'waiting-after']);
});

test('answered requests follow the scheduled date, first and last day included', () => {
  assert.deepEqual(ids({ from: '2026-12-01', to: '2026-12-31' }), ['waiting-before', 'waiting-after', 'first', 'last']);
  assert.deepEqual(ids({ from: '2027-01-01', to: '' }), ['waiting-before', 'waiting-after', 'after']);
  assert.deepEqual(ids({ from: '', to: '2026-11-30' }), ['waiting-before', 'waiting-after', 'before']);
});

test('the other filters still apply to waiting requests', () => {
  const approved = applyFilters(filterByPeriod(rows, { from: '2026-12-01', to: '2026-12-31' }), { ...NO_FILTERS, status: 'APPROVED' }, () => []);
  assert.deepEqual(approved.map((a) => a._id), ['first']);
});

test('a waiting and an answered request of the same day are two groups, each with its own key', () => {
  const day = (a) => ({ ...a, createdAt: '2026-12-08T02:00:00Z' });
  const groups = groupByRequestedDay(sortPendingFirst([day(rows[2]), { ...day(rows[3]), createdAt: '2026-12-09T02:00:00Z' }, day(rows[0])]));
  assert.deepEqual(groups.map((g) => g.day), ['2026-12-08', '2026-12-09', '2026-12-08']);
  assert.equal(new Set(groups.map((g) => g.key)).size, 3);
});
