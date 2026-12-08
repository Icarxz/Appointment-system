const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshotFromRows, patternFromSnapshot, weekEndInstant } = require('./scheduleSnapshot');
const { makeTabSchedule } = require('./scheduleSets');
const { weekPattern } = require('./tabReads');

// Two tabs. From Nov 2, 2026 they alternate: Nov 2 week = Set A (tab T1), Nov 9 week = Set B (tab T2).
const sets = [
  { _id: 'T1', name: 'Regular', slot: 1, deleted: false, version: 3, nameKey: 'regular' },
  { _id: 'T2', name: 'Exam week', slot: 2, deleted: false },
];
const log = [
  { _id: 'L1', facultyId: 'F', mode: 'SINGLE', setIds: ['T1'], anchorWeekStart: null, from: '1970-01-01', to: '2026-11-01' },
  { _id: 'L2', facultyId: 'F', mode: 'ALTERNATE', setIds: ['T1', 'T2'], anchorWeekStart: '2026-11-02', from: '2026-11-02', to: null },
];
const classes = [
  { _id: 'c1', facultyId: 'F', scheduleSetId: 'T1', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'IT 101', room: 'R1', weekSet: 'ALL', semesterKey: '2026-1', isDemo: true },
  { _id: 'c2', facultyId: 'F', scheduleSetId: 'T2', dayOfWeek: 2, startTime: '10:00', endTime: '12:00', subject: 'IT 202', room: 'R2', weekSet: 'ALL' },
];
const official = [{ _id: 'o1', facultyId: 'F', scheduleSetId: 'T1', dayOfWeek: 3, startTime: '13:00', endTime: '15:00', weekSet: 'ALL' }];
const added = [
  { _id: 'a1', facultyId: 'F', scheduleSetId: 'T2', dayOfWeek: 4, startTime: '09:00', endTime: '10:00', repeat: true, weekSet: 'ALL' },
  { _id: 'a2', facultyId: 'F', scheduleSetId: null, dayOfWeek: 5, startTime: '14:00', endTime: '15:00', repeat: false, date: '2026-11-13', expiredNotifiedAt: null },
];
const snap = snapshotFromRows({ sets, log, defaultSetId: 'T1', classes, official, added });

test('a snapshot keeps the tabs, the activation log and the rows, and nothing else', () => {
  assert.equal(snap.v, 1);
  assert.equal(snap.defaultSetId, 'T1');
  assert.deepEqual(snap.tabs, [
    { setId: 'T1', name: 'Regular', slot: 1, deleted: false },
    { setId: 'T2', name: 'Exam week', slot: 2, deleted: false },
  ]);
  assert.deepEqual(snap.log[1], { mode: 'ALTERNATE', setIds: ['T1', 'T2'], anchorWeekStart: '2026-11-02', from: '2026-11-02', to: null });
  assert.deepEqual(snap.classes[0], { _id: 'c1', scheduleSetId: 'T1', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'IT 101', room: 'R1', weekSet: 'ALL' });
  assert.deepEqual(snap.added[1], { _id: 'a2', scheduleSetId: null, dayOfWeek: 5, startTime: '14:00', endTime: '15:00', weekSet: 'ALL', repeat: false, date: '2026-11-13' });
  assert.equal(JSON.stringify(snap).includes('facultyId'), false);
  assert.equal(JSON.stringify(snap).includes('semesterKey'), false);
});

test('a past week reads the tab that was in use that week, as the live reader does', () => {
  const live = makeTabSchedule({ log, defaultSetId: 'T1', entries: { classes, official, added } });
  for (const date of ['2026-10-28', '2026-11-04', '2026-11-11']) {
    const fromSnap = patternFromSnapshot(snap, date);
    const fromLive = weekPattern(live, date);
    assert.deepEqual(fromSnap.classes.map((r) => r._id), fromLive.classes.map((r) => String(r._id)), date);
    assert.deepEqual(fromSnap.official.map((r) => r._id), fromLive.official.map((r) => String(r._id)), date);
    assert.deepEqual(fromSnap.week, fromLive.week, date);
  }
  assert.equal(patternFromSnapshot(snap, '2026-11-11').tabName, 'Exam week');
  assert.equal(patternFromSnapshot(snap, '2026-11-04').tabName, 'Regular');
});

test('"This week only" hours appear in the week of their date only', () => {
  assert.deepEqual(patternFromSnapshot(snap, '2026-11-11').added.map((r) => r._id), ['a1', 'a2']);
  assert.deepEqual(patternFromSnapshot(snap, '2026-11-18').added.map((r) => r._id), []); // Set A week, a2 is not this week
});

test('a tab deleted later still shows in a snapshot taken before the deletion', () => {
  // After the change: T2 deleted and the schedule back on T1 from Nov 16.
  const after = snapshotFromRows({
    sets: [sets[0], { ...sets[1], deleted: true }],
    log: [log[0], { ...log[1], to: '2026-11-15' }, { mode: 'SINGLE', setIds: ['T1'], anchorWeekStart: null, from: '2026-11-16', to: null }],
    defaultSetId: 'T1', classes, official, added,
  });
  // Before the deletion, the Nov 9 week was Exam week (T2):
  assert.deepEqual(patternFromSnapshot(snap, '2026-11-11').classes.map((r) => r.subject), ['IT 202']);
  // The later snapshot still knows the Nov 9 week used T2 (rows of deleted tabs stay on file) ...
  assert.equal(patternFromSnapshot(after, '2026-11-11').tabName, 'Exam week');
  assert.equal(patternFromSnapshot(after, '2026-11-11').tabDeleted, true);
  // ... and from Nov 16 it is T1 every week.
  assert.deepEqual(patternFromSnapshot(after, '2026-11-25').classes.map((r) => r.subject), ['IT 101']);
});

test('a person with no tabs: every row is the schedule', () => {
  const flat = snapshotFromRows({ sets: [], log: [], defaultSetId: null, classes, official, added });
  assert.deepEqual(patternFromSnapshot(flat, '2026-11-04').classes.map((r) => r._id), ['c1', 'c2']);
  assert.equal(patternFromSnapshot(flat, '2026-11-04').tabName, null);
});

test('missing or unknown snapshots read as no snapshot', () => {
  assert.equal(patternFromSnapshot(null, '2026-11-04'), null);
  assert.equal(patternFromSnapshot({ v: 99 }, '2026-11-04'), null);
  assert.equal(patternFromSnapshot(snap, 'not-a-date'), null);
});

test('weekEndInstant is the last moment of the week (Sunday 23:59:59.999 in Manila)', () => {
  assert.equal(weekEndInstant('2026-11-04').toISOString(), '2026-11-08T15:59:59.999Z');
  assert.equal(weekEndInstant('2026-11-08').toISOString(), '2026-11-08T15:59:59.999Z');
  assert.equal(weekEndInstant('2026-11-09').toISOString(), '2026-11-15T15:59:59.999Z');
});
