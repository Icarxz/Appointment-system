const test = require('node:test');
const assert = require('node:assert/strict');
const { monthlyCounts } = require('./monthlyCounts');

const r = (date, status) => ({ date, status });

test('counts each month by the scheduled date, across a year change, with Total = Completed + Missed + Cancelled', () => {
  const out = monthlyCounts([
    r('2026-12-30', 'COMPLETED'), r('2026-12-31', 'MISSED (STUDENT)'), r('2027-01-02', 'CANCELLED BY FACULTY'),
    r('2027-01-05', 'COMPLETED'), r('2027-01-06', 'MISSED (FACULTY)'), r('2027-01-07', 'CANCELLED BY STUDENT'),
    r('2027-01-08', 'CANCELLED (FACULTY ON LEAVE)'),
  ]);
  assert.deepEqual(out.rows.map((x) => [x.label, x.completed, x.missed, x.cancelled, x.total]),
    [['December 2026', 1, 1, 0, 2], ['January 2027', 1, 1, 3, 5]]);
  assert.deepEqual(out.total, { completed: 2, missed: 2, cancelled: 3, total: 7 });
});

test('pending, approved and rejected requests are not consultations yet', () => {
  const out = monthlyCounts([r('2026-10-01', 'PENDING'), r('2026-10-02', 'APPROVED'), r('2026-10-03', 'REJECTED'), r('2026-10-04', 'COMPLETED')]);
  assert.deepEqual(out.total, { completed: 1, missed: 0, cancelled: 0, total: 1 });
});

test('a chosen period lists its empty months too, and leaves out records outside it', () => {
  const out = monthlyCounts([r('2026-08-31', 'COMPLETED'), r('2026-10-15', 'COMPLETED'), r('2027-01-01', 'COMPLETED')], { from: '2026-09-01', to: '2026-11-30' });
  assert.deepEqual(out.rows.map((x) => [x.month, x.total]), [['2026-09', 0], ['2026-10', 1], ['2026-11', 0]]);
});

test('nothing to count gives no rows; a bad date is skipped', () => {
  assert.deepEqual(monthlyCounts([]), { rows: [], total: { completed: 0, missed: 0, cancelled: 0, total: 0 } });
  assert.deepEqual(monthlyCounts([r('', 'COMPLETED'), r('2026-13', 'COMPLETED'), null]).rows, []);
});

test('CCIS Sync 17: an offer declined is not a consultation that took place, so the log leaves it out', () => {
  const out = monthlyCounts([r('2026-12-09', 'OFFER DECLINED'), r('2026-12-10', 'COMPLETED')]);
  assert.deepEqual(out.total, { completed: 1, missed: 0, cancelled: 0, total: 1 });
});
