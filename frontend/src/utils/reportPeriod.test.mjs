import assert from 'node:assert/strict';
import test from 'node:test';
import { reportPeriod, seriesWords, trendText } from './reportPeriod.ts';
import { isCurrentPeriod } from './periods.ts';

const calendar = [
  { academicYear: '2025-2026', name: 'Second Semester', startDate: '2026-01-01', endDate: '2026-04-30', source: 'default', overridden: false },
  { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-01', endDate: '2026-12-31', source: 'default', overridden: false },
  { academicYear: '2026-2027', name: 'Second Semester', startDate: '2027-01-01', endDate: '2027-04-30', source: 'default', overridden: false },
];
const p = (kind, anchor = '2026-12-12', extra = {}) => ({ kind, anchor, customFrom: '', customTo: '', ...extra });

test('a semester is asked by its dates, and the heading names it with the dates', () => {
  const v = reportPeriod(p('semester'), calendar, false);
  assert.deepEqual([v.waiting, v.query, v.heading], [false, '?from=2026-08-01&to=2026-12-31', 'First Semester 2026-2027 (Aug 1, 2026 – Dec 31, 2026)']);
});

test('nothing is asked until the semester list is there', () => {
  assert.equal(reportPeriod(p('semester'), [], false).waiting, true);
  assert.equal(reportPeriod(p('month'), [], false).waiting, false);
});

test('when the semester list cannot be loaded the report shows all dates and says so', () => {
  const v = reportPeriod(p('semester'), [], true);
  assert.deepEqual([v.waiting, v.period.kind, v.query, v.heading], [false, 'all', '', 'All dates']);
  assert.match(v.note, /semester list could not be loaded/);
  assert.equal(reportPeriod(p('month'), [], true).note, '');
});

test('all dates, weeks and custom dates do not repeat the dates in the heading', () => {
  assert.deepEqual([reportPeriod(p('all'), calendar, false).query, reportPeriod(p('all'), calendar, false).heading], ['', 'All dates']);
  assert.equal(reportPeriod(p('week'), calendar, false).heading, 'Dec 7 – Dec 13, 2026');
  const open = reportPeriod(p('custom', undefined, { customFrom: '2026-10-01' }), calendar, false);
  assert.deepEqual([open.query, open.heading], ['?from=2026-10-01', 'From Oct 1, 2026']);
});

test('the chart words follow how the chart is cut', () => {
  assert.deepEqual(seriesWords('week', true), { per: 'per week', note: ' Last 8 weeks, weeks start on Monday.' });
  assert.deepEqual(seriesWords('week', false), { per: 'per week', note: ' Weeks start on Monday.' });
  assert.deepEqual(seriesWords('month', false), { per: 'per month', note: '' });
});

test('the "last 4 weeks" line is only for all dates', () => {
  assert.equal(trendText({ total: 5, last4: 2, prev4: 1 }), '2 in last 4 wks · 1 before');
  assert.equal(trendText({ total: 5, last4: null, prev4: null }), 'in this period');
});

test('between two semesters the last one is the current one, so there is nothing to go back to', () => {
  assert.equal(isCurrentPeriod(p('semester', '2026-06-01'), calendar, '2026-06-01'), true);
  assert.equal(isCurrentPeriod(p('semester', '2026-01-10'), calendar, '2026-12-12'), false);
  assert.equal(isCurrentPeriod(p('month', '2026-12-01'), calendar, '2026-12-12'), true);
});
