import assert from 'node:assert/strict';
import test from 'node:test';
import { periodRange, shiftPeriod, canShift, termOn, semesterList } from './periods.ts';

// Shape of GET /api/terms/calendar
const calendar = [
  { academicYear: '2025-2026', name: 'First Semester', startDate: '2025-08-01', endDate: '2025-12-31', source: 'default', overridden: false },
  { academicYear: '2025-2026', name: 'Second Semester', startDate: '2026-01-01', endDate: '2026-04-30', source: 'default', overridden: false },
  { academicYear: '2025-2026', name: 'Summer', startDate: '2026-05-04', endDate: '2026-07-10', source: 'admin', overridden: false },
  { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-01', endDate: '2026-12-31', source: 'default', overridden: true },
  { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-10', endDate: '2026-12-18', source: 'admin', overridden: false },
  { academicYear: '2026-2027', name: 'Second Semester', startDate: '2027-01-01', endDate: '2027-04-30', source: 'default', overridden: false },
];
const p = (kind, anchor, extra = {}) => ({ kind, anchor, customFrom: '', customTo: '', ...extra });

test('week: Monday to Sunday, label with the year (both years across New Year)', () => {
  assert.deepEqual(periodRange(p('week', '2026-11-04'), calendar), { from: '2026-11-02', to: '2026-11-08', label: 'Nov 2 – Nov 8, 2026' });
  assert.deepEqual(periodRange(p('week', '2027-01-01'), calendar), { from: '2026-12-28', to: '2027-01-03', label: 'Dec 28, 2026 – Jan 3, 2027' });
  assert.equal(shiftPeriod(p('week', '2026-12-31'), 1, calendar).anchor, '2027-01-07');
});

test('month: first to last day, February in a leap year, stepping across New Year', () => {
  assert.deepEqual(periodRange(p('month', '2026-11-20'), calendar), { from: '2026-11-01', to: '2026-11-30', label: 'November 2026' });
  assert.deepEqual(periodRange(p('month', '2028-02-10'), calendar), { from: '2028-02-01', to: '2028-02-29', label: 'February 2028' });
  assert.equal(periodRange(shiftPeriod(p('month', '2026-12-31'), 1, calendar), calendar).label, 'January 2027');
  assert.equal(periodRange(shiftPeriod(p('month', '2026-03-31'), -1, calendar), calendar).label, 'February 2026');
});

test('year: the calendar year', () => {
  assert.deepEqual(periodRange(p('year', '2026-06-15'), calendar), { from: '2026-01-01', to: '2026-12-31', label: '2026' });
  assert.equal(periodRange(shiftPeriod(p('year', '2026-06-15'), -1, calendar), calendar).label, '2025');
});

test('semester: the term on that day; Admin terms win; overridden defaults are skipped when stepping', () => {
  assert.deepEqual(periodRange(p('semester', '2026-11-04'), calendar), { from: '2026-08-10', to: '2026-12-18', label: 'First Semester 2026-2027' });
  assert.deepEqual(periodRange(p('semester', '2026-06-01'), calendar), { from: '2026-05-04', to: '2026-07-10', label: 'Summer 2025-2026' });
  const back = shiftPeriod(p('semester', '2026-11-04'), -1, calendar);
  assert.equal(periodRange(back, calendar).label, 'Summer 2025-2026');
  assert.equal(periodRange(shiftPeriod(back, -1, calendar), calendar).label, 'Second Semester 2025-2026');
  assert.equal(periodRange(shiftPeriod(p('semester', '2026-11-04'), 1, calendar), calendar).label, 'Second Semester 2026-2027');
});

test('semester: a day in a gap with no term falls back to the last term before it', () => {
  // Aug 1-9, 2026: the default First Semester is overridden, the Admin one starts Aug 10
  assert.equal(periodRange(p('semester', '2026-08-05'), calendar).label, 'Summer 2025-2026');
  // The gap between Summer and the next First Semester when there is no Summer term
  const plain = calendar.filter((t) => t.name !== 'Summer');
  assert.equal(periodRange(p('semester', '2026-06-01'), plain).label, 'Second Semester 2025-2026');
});

test('semester: the ends of the list cannot be stepped past', () => {
  assert.equal(canShift(p('semester', '2025-09-01'), -1, calendar), false);
  assert.equal(canShift(p('semester', '2025-09-01'), 1, calendar), true);
  assert.equal(canShift(p('semester', '2027-02-01'), 1, calendar), false);
  assert.equal(shiftPeriod(p('semester', '2027-02-01'), 1, calendar).anchor, '2027-02-01');
  assert.equal(canShift(p('week', '2027-02-01'), 1, calendar), true);
});

test('semester with no calendar loaded yet: no range instead of a wrong one', () => {
  assert.deepEqual(periodRange(p('semester', '2026-11-04'), []), { from: '', to: '', label: 'Loading semesters…' });
});

test('all time and custom ranges', () => {
  assert.deepEqual(periodRange(p('all', '2026-11-04'), calendar), { from: '', to: '', label: 'All dates' });
  assert.deepEqual(periodRange(p('custom', '2026-11-04', { customFrom: '2024-01-01', customTo: '2026-12-31' }), calendar),
    { from: '2024-01-01', to: '2026-12-31', label: 'Jan 1, 2024 – Dec 31, 2026' });
  assert.equal(periodRange(p('custom', 'x', { customFrom: '2026-11-01' }), calendar).label, 'From Nov 1, 2026');
  assert.equal(periodRange(p('custom', 'x', { customTo: '2026-11-01' }), calendar).label, 'Until Nov 1, 2026');
  // a reversed custom range is swapped rather than sent to the server as an error
  assert.deepEqual(periodRange(p('custom', 'x', { customFrom: '2026-12-01', customTo: '2026-11-01' }), calendar).from, '2026-11-01');
  assert.equal(canShift(p('all', 'x'), 1, calendar), false);
  assert.equal(canShift(p('custom', 'x'), 1, calendar), false);
});

test('termOn: Admin term first, then the default it overrides, then nothing (same rule as the server)', () => {
  assert.equal(termOn('2026-08-12', calendar).source, 'admin');
  assert.equal(termOn('2026-08-05', calendar).name, 'First Semester'); // default, overridden, still the term of that day
  assert.equal(termOn('2026-08-05', calendar).source, 'default');
  assert.equal(termOn('2025-07-15', calendar), null);
  assert.deepEqual(semesterList(calendar).map((t) => t.startDate), ['2025-08-01', '2026-01-01', '2026-05-04', '2026-08-10', '2027-01-01']);
});
