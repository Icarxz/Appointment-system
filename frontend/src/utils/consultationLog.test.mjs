import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConsultationLog, cssString, MAX_LOG_ROWS, printKindOf } from './consultationLog.ts';
import { monthlyCounts } from './monthlyCounts.ts';

const term = (name, academicYear, startDate, endDate) => ({ name, academicYear, startDate, endDate, source: 'default', overridden: false });
const calendar = [term('First Semester', '2026-2027', '2026-08-10', '2026-12-18'), term('Second Semester', '2026-2027', '2027-01-11', '2027-05-28')];
const e = (date, time = '09:00') => ({ _id: `${date}-${time}`, date, time, studentName: 'Test Student' });

test('only the Week period prints the official weekly form; every other period prints one log', () => {
  assert.equal(printKindOf('week'), 'forms');
  for (const kind of ['all', 'month', 'year', 'semester', 'academicYear', 'custom']) assert.equal(printKindOf(kind), 'log');
});

test('a semester that spans many weeks is one log, oldest first, never split into weeks', () => {
  const entries = [e('2026-12-01'), e('2026-08-12', '10:00'), e('2026-08-12', '08:00'), e('2026-10-20')];
  const log = buildConsultationLog(entries, { from: '2026-08-10', to: '2026-12-18' }, calendar);
  assert.deepEqual(log.entries.map((x) => x._id), ['2026-08-12-08:00', '2026-08-12-10:00', '2026-10-20-09:00', '2026-12-01-09:00']);
  assert.equal(log.scheduleLabel, 'Aug 10 – Dec 18, 2026');
  assert.deepEqual(log.terms, [{ name: 'First Semester', academicYear: '2026-2027' }]);
});

test('a range that crosses a term lists both terms; All dates uses the first and last consultation', () => {
  const log = buildConsultationLog([e('2026-12-10'), e('2027-01-20'), e('2026-12-28')], { from: '', to: '' }, calendar);
  assert.equal(log.scheduleLabel, 'Dec 10, 2026 – Jan 20, 2027');
  assert.deepEqual(log.terms.map((t) => t.name), ['First Semester', 'Second Semester']); // Dec 28 is between terms
  assert.deepEqual(buildConsultationLog([], { from: '', to: '' }, calendar), { entries: [], scheduleLabel: '', terms: [], overCap: false });
});

test('too many rows is refused, not printed half', () => {
  const many = Array.from({ length: MAX_LOG_ROWS + 1 }, (_, i) => e('2026-09-01', String(i).padStart(5, '0')));
  const log = buildConsultationLog(many, { from: '', to: '' }, calendar);
  assert.deepEqual([log.overCap, log.entries.length], [true, 0]);
});

test('the footer text is a safe CSS string', () => {
  assert.equal(cssString('Ana "AJ" Cruz\\x'), '"Ana \\"AJ\\" Cruz\\\\x"');
  assert.equal(cssString('a\nb'), '"a b"');
});

test('the count per month: Completed, Missed, Cancelled and Total, across a year, empty months included', () => {
  const rows = [
    { date: '2026-12-30', status: 'COMPLETED' }, { date: '2026-12-31', status: 'MISSED (FACULTY)' },
    { date: '2027-02-02', status: 'CANCELLED BY STUDENT' }, { date: '2027-02-03', status: 'PENDING' }, { date: '2027-02-04', status: 'REJECTED' },
    { date: '2027-02-05', status: 'CANCELLED (FACULTY ON LEAVE)' },
  ];
  const out = monthlyCounts(rows, { from: '2026-12-01', to: '2027-02-28' });
  assert.deepEqual(out.rows.map((r) => [r.label, r.completed, r.missed, r.cancelled, r.total]),
    [['December 2026', 1, 1, 0, 2], ['January 2027', 0, 0, 0, 0], ['February 2027', 0, 0, 2, 2]]);
  assert.deepEqual(out.total, { completed: 1, missed: 1, cancelled: 2, total: 4 });
  assert.deepEqual(monthlyCounts([]).rows, []);
});

test('CCIS Sync 17: an offer declined is not counted in the log (same rule as the server)', () => {
  const out = monthlyCounts([{ date: '2026-12-09', status: 'OFFER DECLINED' }, { date: '2026-12-10', status: 'COMPLETED' }]);
  assert.deepEqual(out.total, { completed: 1, missed: 0, cancelled: 0, total: 1 });
});
