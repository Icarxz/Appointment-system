const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDatedSchedule } = require('./datedSchedule');

const S1 = '2026-2027-S1', S2 = '2026-2027-S2';
const terms = [
  { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-10', endDate: '2026-12-18' },
  { academicYear: '2026-2027', name: 'Second Semester', startDate: '2027-01-11', endDate: '2027-05-07', firstWeekSet: 'B' },
];
const c = (id, semesterKey, weekSet, dayOfWeek = 1) => ({ _id: id, semesterKey, weekSet, dayOfWeek, startTime: '09:00', endTime: '10:00', subject: id, room: 'R' });

test('legacy rows apply while the faculty has no semester records (before the migration)', () => {
  const s = makeDatedSchedule({ semesters: [], entries: { classes: [{ _id: 'x', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }] }, terms });
  const r = s.forDate('2026-12-07');
  assert.equal(r.week.legacy, true);
  assert.deepEqual(r.classes.map(x => x._id), ['x']);
});

test('alternating semester: every-week entries always, A or B by week', () => {
  const s = makeDatedSchedule({
    semesters: [{ semesterKey: S1, alternation: true }],
    entries: { classes: [c('all', S1, 'ALL'), c('a', S1, 'A'), c('b', S1, 'B')] },
    terms,
  });
  assert.deepEqual(s.forDate('2026-08-10').classes.map(x => x._id), ['all', 'a']); // week 1 = A
  assert.deepEqual(s.forDate('2026-08-17').classes.map(x => x._id), ['all', 'b']);
  assert.equal(s.forDate('2026-08-17').week.set, 'B');
});

test('next semester activates on its start date; before that the current one applies', () => {
  const s = makeDatedSchedule({
    semesters: [{ semesterKey: S1, alternation: false }, { semesterKey: S2, alternation: true }],
    entries: { classes: [c('old', S1, 'ALL'), c('newA', S2, 'A'), c('newB', S2, 'B')] },
    terms,
  });
  assert.deepEqual(s.forDate('2026-12-18').classes.map(x => x._id), ['old']);
  assert.deepEqual(s.forDate('2027-01-11').classes.map(x => x._id), ['newB']); // S2 first week is B
  assert.deepEqual(s.forDate('2027-01-18').classes.map(x => x._id), ['newA']);
});

test('nothing prepared for the new semester: the last one carries over; a break keeps the last semester', () => {
  const s = makeDatedSchedule({ semesters: [{ semesterKey: S1 }], entries: { classes: [c('old', S1, 'ALL')] }, terms });
  const jan = s.forDate('2027-02-01');
  assert.equal(jan.week.semesterKey, S1);
  assert.equal(jan.week.isFallback, true);
  assert.deepEqual(jan.classes.map(x => x._id), ['old']);
  const s2 = makeDatedSchedule({ semesters: [{ semesterKey: S2 }], entries: { classes: [c('two', S2, 'ALL')] }, terms });
  assert.deepEqual(s2.forDate('2027-06-20').classes.map(x => x._id), ['two']);
  assert.equal(s2.forDate('2027-06-20').week.ownSemesterKey, null);
});

test('only a future semester prepared: today shows nothing from it', () => {
  const s = makeDatedSchedule({ semesters: [{ semesterKey: S2 }], entries: { classes: [c('two', S2, 'ALL')] }, terms });
  assert.deepEqual(s.forDate('2026-12-07').classes, []);
  assert.deepEqual(s.forSemester(S2).classes.map(x => x._id), ['two']);
});

test('Set A / Set B off with a kept set: kept entries every week, the other set on standby (Doc 3 Q6)', () => {
  const s = makeDatedSchedule({
    semesters: [{ semesterKey: S1, alternation: false, keepSet: 'B' }],
    entries: { classes: [c('all', S1, 'ALL'), c('a', S1, 'A'), c('b', S1, 'B')] },
    terms,
  });
  for (const d of ['2026-08-10', '2026-08-17']) assert.deepEqual(s.forDate(d).classes.map(x => x._id), ['all', 'b']);
  assert.equal(s.forDate('2026-08-10').week.keepSet, 'B');
});

test('"This week only" added hours apply on their date only (Doc 3 Q2), weekly ones on any matching day', () => {
  const s = makeDatedSchedule({
    semesters: [{ semesterKey: S1, alternation: false }],
    entries: { added: [
      { _id: 'once', semesterKey: S1, dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-12' },
      { _id: 'sat', semesterKey: S1, dayOfWeek: 6, startTime: '13:00', endTime: '14:00' },
    ] },
    terms,
  });
  assert.deepEqual(s.forDate('2026-12-12').added.map(x => x._id), ['once', 'sat']);
  assert.deepEqual(s.forDate('2026-12-05').added.map(x => x._id), ['sat']);
});
