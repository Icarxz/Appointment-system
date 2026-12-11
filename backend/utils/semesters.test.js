const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isSemesterKey, previousSemesterKey, nextSemesterKey, semesterKeyForDate, ceilingKeyForDate, semesterInfo, weekSetForDate, mondayOf, semesterLabel,
} = require('./semesters');

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

test('notices show a semester in words, never the key', () => {
  assert.equal(semesterLabel('2026-2027-S1'), '1st Semester 2026-2027');
  assert.equal(semesterLabel('2026-2027-S2'), '2nd Semester 2026-2027');
  assert.equal(semesterLabel(null), 'this semester');
});

test('semester keys: format, order and neighbours', () => {
  assert.ok(isSemesterKey('2026-2027-S1'));
  assert.ok(!isSemesterKey('2026-2028-S1'));
  assert.ok(!isSemesterKey('2026-2027-S3'));
  assert.equal(previousSemesterKey('2026-2027-S1'), '2025-2026-S2');
  assert.equal(previousSemesterKey('2026-2027-S2'), '2026-2027-S1');
  assert.equal(nextSemesterKey('2026-2027-S2'), '2027-2028-S1');
  assert.ok('2025-2026-S2' < '2026-2027-S1' && '2026-2027-S1' < '2026-2027-S2');
});

test('semester of a date: default calendar, breaks, and Admin terms', () => {
  assert.equal(semesterKeyForDate('2026-12-04'), '2026-2027-S1');
  assert.equal(semesterKeyForDate('2027-02-01'), '2026-2027-S2');
  assert.equal(semesterKeyForDate('2027-06-15'), null);
  assert.equal(ceilingKeyForDate('2027-06-15'), '2026-2027-S2');
  const terms = [
    { academicYear: '2026-2027', name: '1st Sem', startDate: '2026-08-10', endDate: '2026-12-18' },
    { academicYear: '2026-2027', name: 'Summer', startDate: '2027-05-10', endDate: '2027-07-02' },
    { academicYear: '2026-2027', name: 'Term Two', semester: 2, startDate: '2027-01-11', endDate: '2027-05-07' },
  ];
  assert.equal(semesterKeyForDate('2026-08-10', terms), '2026-2027-S1');
  assert.equal(semesterKeyForDate('2027-05-03', terms), '2026-2027-S2'); // explicit semester field
  assert.equal(semesterKeyForDate('2027-06-01', terms), null);           // Summer is a break
  assert.equal(ceilingKeyForDate('2027-06-01', terms), '2026-2027-S2');
  assert.equal(semesterInfo('2026-2027-S1', terms).startDate, '2026-08-10');
  assert.deepEqual(
    { s: semesterInfo('2026-2027-S2').startDate, f: semesterInfo('2026-2027-S2').firstWeekSet },
    { s: '2027-01-01', f: 'A' },
  );
});

test('week parity alternates across a whole semester starting on a Monday', () => {
  const info = { startDate: '2026-08-10', firstWeekSet: 'A' };
  for (let i = 0; i < 7 * 19; i++) {
    const d = addDays('2026-08-10', i);
    assert.equal(weekSetForDate(d, info), Math.floor(i / 7) % 2 === 0 ? 'A' : 'B', d);
  }
});

test('week parity: mid-week start, weekend start, first week B, dates before the start, year boundary', () => {
  assert.equal(weekSetForDate('2026-08-10', { startDate: '2026-08-12' }), 'A'); // Wednesday start: its Monday is week 1
  assert.equal(weekSetForDate('2026-08-17', { startDate: '2026-08-12' }), 'B');
  assert.equal(weekSetForDate('2026-08-03', { startDate: '2026-08-01' }), 'A'); // Saturday start: the next Monday is week 1
  assert.equal(weekSetForDate('2026-08-10', { startDate: '2026-08-01' }), 'B');
  assert.equal(weekSetForDate('2026-08-10', { startDate: '2026-08-10', firstWeekSet: 'B' }), 'B');
  assert.equal(weekSetForDate('2026-08-03', { startDate: '2026-08-10' }), 'B'); // one week before
  assert.equal(weekSetForDate('2026-07-27', { startDate: '2026-08-10' }), 'A'); // two weeks before
  assert.equal(weekSetForDate('2026-12-31', { startDate: '2027-01-01' }), 'A'); // Friday Jan 1: same week as Dec 31
  assert.equal(weekSetForDate('2027-01-04', { startDate: '2027-01-01' }), 'B');
  assert.equal(mondayOf('2027-01-03'), '2026-12-28');
  assert.throws(() => weekSetForDate('2026-02-30', { startDate: '2026-01-05' }));
});
