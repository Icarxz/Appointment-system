import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWeeklyForms, termLine, MAX_FORMS } from './consultationForms.ts';

const calendar = [
  { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-01', endDate: '2026-12-31', source: 'default', overridden: false },
  { academicYear: '2026-2027', name: 'Second Semester', startDate: '2027-01-01', endDate: '2027-04-30', source: 'default', overridden: false },
  { academicYear: '2025-2026', name: 'Second Semester', startDate: '2026-01-01', endDate: '2026-04-30', source: 'default', overridden: false },
];
const entry = (date, name = 'Ana', time = '09:00') => ({ _id: `${date}-${name}-${time}`, date, time, studentName: name });

test('one form per week, Monday to Sunday, with the week and term filled in, oldest first', () => {
  const { forms, overCap } = buildWeeklyForms(
    [entry('2026-11-10'), entry('2026-11-03'), entry('2026-11-04', 'Ben')],
    { from: '2026-11-01', to: '2026-11-30' }, calendar, { includeEmpty: false },
  );
  assert.equal(overCap, false);
  assert.deepEqual(forms.map((f) => [f.from, f.to, f.scheduleLabel, f.term?.name, f.entries.length, f.sheet, f.sheetCount]), [
    ['2026-11-02', '2026-11-08', 'Nov 2 – Nov 8, 2026', 'First Semester', 2, 1, 1],
    ['2026-11-09', '2026-11-15', 'Nov 9 – Nov 15, 2026', 'First Semester', 1, 1, 1],
  ]);
  assert.deepEqual(forms[0].entries.map((e) => e.date), ['2026-11-03', '2026-11-04']);
});

test('only entries inside the range are printed', () => {
  const { forms } = buildWeeklyForms([entry('2026-10-31'), entry('2026-11-01')], { from: '2026-11-01', to: '2026-11-30' }, calendar, { includeEmpty: false });
  assert.equal(forms.length, 1);
  assert.deepEqual(forms[0].entries.map((e) => e.date), ['2026-11-01']);
  assert.equal(forms[0].from, '2026-10-26'); // the form still covers its whole week
});

test('a week that crosses New Year and a term boundary becomes two forms, each with its own term and dates', () => {
  const { forms } = buildWeeklyForms([entry('2026-12-30'), entry('2027-01-02')], { from: '', to: '' }, calendar, { includeEmpty: false });
  assert.deepEqual(forms.map((f) => [f.from, f.to, f.scheduleLabel, termLine(f.term)]), [
    ['2026-12-28', '2026-12-31', 'Dec 28 – Dec 31, 2026', 'First Sem, AY 2026-2027'],
    ['2027-01-01', '2027-01-03', 'Jan 1 – Jan 3, 2027', 'Second Sem, AY 2026-2027'],
  ]);
});

test('16 consultations in one week make two sheets of at most 15 rows', () => {
  const many = Array.from({ length: 16 }, (_, i) => entry('2026-11-04', `S${String(i).padStart(2, '0')}`, `${String(8 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`));
  const { forms } = buildWeeklyForms(many, { from: '', to: '' }, calendar, { includeEmpty: false });
  assert.deepEqual(forms.map((f) => [f.sheet, f.sheetCount, f.entries.length, f.firstRow]), [[1, 2, 15, 1], [2, 2, 1, 16]]);
  assert.equal(forms[1].entries[0].studentName, 'S15'); // sorted by date and time
});

test('a week with no term prints a blank term line, not a wrong one', () => {
  const { forms } = buildWeeklyForms([entry('2026-06-10')], { from: '', to: '' }, calendar, { includeEmpty: false });
  assert.equal(forms.length, 1);
  assert.equal(forms[0].term, null);
  assert.equal(termLine(null), '');
  assert.equal(termLine({ name: 'Summer', academicYear: '2025-2026' }), 'Summer, AY 2025-2026');
});

test('empty weeks are skipped unless asked for; an empty range gives no forms', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' };
  assert.equal(buildWeeklyForms([entry('2026-11-10')], range, calendar, { includeEmpty: false }).forms.length, 1);
  const withEmpty = buildWeeklyForms([entry('2026-11-10')], range, calendar, { includeEmpty: true }).forms;
  assert.deepEqual(withEmpty.map((f) => f.from), ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.ok(withEmpty.filter((f) => f.from !== '2026-11-09').every((f) => f.entries.length === 0));
  assert.deepEqual(buildWeeklyForms([], range, calendar, { includeEmpty: false }).forms, []);
  // All dates and no consultations: nothing to print, even with empty weeks on
  assert.deepEqual(buildWeeklyForms([], { from: '', to: '' }, calendar, { includeEmpty: true }).forms, []);
});

test('ranges too long to print are refused with the form count, not built', () => {
  const result = buildWeeklyForms([], { from: '2020-01-01', to: '2026-12-31' }, calendar, { includeEmpty: true });
  assert.equal(result.overCap, true);
  assert.ok(result.total > MAX_FORMS);
  assert.deepEqual(result.forms, []);
});

test('entries without a valid date are left out', () => {
  const { forms } = buildWeeklyForms([entry(''), { _id: 'x', studentName: 'No date' }, entry('2026-11-04')], { from: '', to: '' }, calendar, { includeEmpty: false });
  assert.equal(forms.length, 1);
  assert.equal(forms[0].entries.length, 1);
});
