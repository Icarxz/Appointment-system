import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSaved, purposeOptions } from './savedLog.ts';

const apt = (reason, date) => ({ reason, date });
const rows = [apt('Thesis Consultation', '2026-11-30'), apt('thesis  consultation ', '2026-12-01'), apt('Exam', '2026-12-31'), apt('Exam Review', '2027-01-01'), apt('', '2026-12-05')];
const dates = (filters) => filterSaved(rows, { from: '', to: '', purpose: '', ...filters }).map((r) => r.date);

test('each Purpose is offered once, in alphabetical order, with capitals', () => {
  assert.deepEqual(purposeOptions(['thesis  consultation ', 'Exam Review', 'Thesis Consultation', 'Exam', '', null]), ['Exam', 'Exam Review', 'Thesis Consultation']);
});

test('without a period or Purpose every saved consultation is shown', () => {
  assert.equal(dates({}).length, rows.length);
});

test('the period follows the scheduled date, first and last day included', () => {
  assert.deepEqual(dates({ from: '2026-12-01', to: '2026-12-31' }), ['2026-12-01', '2026-12-31', '2026-12-05']);
  assert.deepEqual(dates({ from: '2027-01-01' }), ['2027-01-01']);
  assert.deepEqual(dates({ to: '2026-11-30' }), ['2026-11-30']);
});

test('a Purpose matches whatever the capitals and spaces, but not a longer one', () => {
  assert.deepEqual(dates({ purpose: 'Thesis Consultation' }), ['2026-11-30', '2026-12-01']);
  assert.deepEqual(dates({ purpose: 'Exam' }), ['2026-12-31']);
  assert.deepEqual(dates({ purpose: 'Thesis Consultation', from: '2026-12-01' }), ['2026-12-01']);
});
