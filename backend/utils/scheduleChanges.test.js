// "What changed" and "Effective from" (comment 4).
const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./scheduleChanges.fixtures.json');
const { entryText, changeText, changesFromWrites, changesBetween, firstUse, staffDetails, changeLines } = require('./scheduleChanges');
const { makeTabSchedule } = require('./scheduleSets');
const { planBatch } = require('./scheduleBatch');

const cls = (dayOfWeek, startTime, endTime, subject, room = 'R1') => ({ dayOfWeek, startTime, endTime, subject, room });
const hour = (dayOfWeek, startTime, endTime) => ({ dayOfWeek, startTime, endTime });
const brief = (changes) => changes.map(changeText);

test('shared fixture: the words for an entry and for a change', () => {
  for (const c of fixtures.entries) assert.equal(entryText(c.entry), c.text, c.name);
  for (const c of fixtures.changes) assert.equal(changeText(c.change), c.text, c.name);
});

test('a saved batch becomes a list: added, then removed, then changed, each in week order', () => {
  const current = { classes: [{ _id: 'c1', ...cls(1, '08:00', '09:00', 'CS 101') }, { _id: 'c2', ...cls(2, '08:00', '09:00', 'CS 102') }], official: [], added: [] };
  const plan = planBatch(current, [
    { op: 'update', type: 'class', id: 'c1', data: cls(3, '08:00', '09:00', 'CS 101') },
    { op: 'delete', type: 'class', id: 'c2' },
    { op: 'create', type: 'class', tempId: 't1', data: cls(5, '08:00', '09:00', 'CS 104') },
    { op: 'create', type: 'class', tempId: 't2', data: cls(4, '08:00', '09:00', 'CS 103') },
  ], { role: 'FACULTY' });
  assert.equal(plan.ok, true);
  const changes = changesFromWrites(plan.writes);
  assert.deepEqual(brief(changes), [
    'Added: CS 103, Thursday 8:00 AM - 9:00 AM, R1',
    'Added: CS 104, Friday 8:00 AM - 9:00 AM, R1',
    'Removed: CS 102, Tuesday 8:00 AM - 9:00 AM, R1',
    'Changed: CS 101. Old: Monday 8:00 AM - 9:00 AM, R1. New: Wednesday 8:00 AM - 9:00 AM, R1',
  ]);
  assert.equal(JSON.stringify(changes).includes('_id'), false, 'no database ids are stored');
});

test('an import is compared with the schedule it replaces: the same rows are not changes', () => {
  const before = { classes: [cls(1, '08:00', '09:00', 'CS 101'), cls(3, '08:00', '09:00', 'CS 101')], hours: [hour(2, '13:00', '17:00')] };
  const same = { classes: [cls('3', '08:00', '09:00', ' CS 101 '), cls(1, '08:00', '09:00', 'CS 101')], hours: [hour(2, '13:00', '17:00')] };
  assert.deepEqual(changesBetween(before, same), []);
});

test('an import that moves a class reads as Changed, and only for the meeting that moved', () => {
  const before = { classes: [cls(1, '08:00', '09:00', 'CS 101'), cls(3, '08:00', '09:00', 'CS 101')], hours: [] };
  const after = { classes: [cls(1, '08:00', '09:00', 'CS 101'), cls(3, '10:00', '11:00', 'cs 101')], hours: [] };
  assert.deepEqual(brief(changesBetween(before, after)), ['Changed: Old: CS 101, Wednesday 8:00 AM - 9:00 AM, R1. New: cs 101, Wednesday 10:00 AM - 11:00 AM, R1']);
});

test('two meetings of one subject pair with the same day first', () => {
  const before = { classes: [cls(1, '08:00', '09:00', 'CS 101'), cls(3, '08:00', '09:00', 'CS 101')], hours: [] };
  const after = { classes: [cls(3, '10:00', '11:00', 'CS 101'), cls(1, '13:00', '14:00', 'CS 101')], hours: [] };
  assert.deepEqual(brief(changesBetween(before, after)), [
    'Changed: CS 101. Old: Monday 8:00 AM - 9:00 AM, R1. New: Monday 1:00 PM - 2:00 PM, R1',
    'Changed: CS 101. Old: Wednesday 8:00 AM - 9:00 AM, R1. New: Wednesday 10:00 AM - 11:00 AM, R1',
  ]);
});

test('another subject at the same day and time is a change; at another time it is removed and added', () => {
  assert.deepEqual(brief(changesBetween({ classes: [cls(1, '08:00', '09:00', 'CS 101')], hours: [] }, { classes: [cls(1, '08:00', '09:00', 'CS 101 (3A)')], hours: [] })),
    ['Changed: Old: CS 101, Monday 8:00 AM - 9:00 AM, R1. New: CS 101 (3A), Monday 8:00 AM - 9:00 AM, R1']);
  assert.deepEqual(brief(changesBetween({ classes: [cls(1, '08:00', '09:00', 'CS 101')], hours: [] }, { classes: [cls(2, '08:00', '09:00', 'IT 201')], hours: [] })),
    ['Added: IT 201, Tuesday 8:00 AM - 9:00 AM, R1', 'Removed: CS 101, Monday 8:00 AM - 9:00 AM, R1']);
});

test('consultation hours pair on the same day; another day is removed and added', () => {
  assert.deepEqual(brief(changesBetween({ classes: [], hours: [hour(1, '08:00', '10:00'), hour(2, '08:00', '10:00')] }, { classes: [], hours: [hour(1, '09:00', '11:00'), hour(4, '08:00', '10:00')] })), [
    'Added: Consultation hours, Thursday 8:00 AM - 10:00 AM',
    'Removed: Consultation hours, Tuesday 8:00 AM - 10:00 AM',
    'Changed: Consultation hours. Old: Monday 8:00 AM - 10:00 AM. New: Monday 9:00 AM - 11:00 AM',
  ]);
});

test('an import into an empty schedule adds everything', () => {
  assert.equal(changesBetween(undefined, { classes: [cls(1, '08:00', '09:00', 'CS 101')], hours: [hour(2, '08:00', '12:00')] }).every((c) => c.kind === 'added'), true);
});

// Dec 14, 2026 is a Monday.
test('a change takes effect on the first day its schedule is used', () => {
  const single = makeTabSchedule({ log: [{ mode: 'SINGLE', setIds: ['s1'], from: '2026-08-01', to: null }], defaultSetId: 's1' });
  assert.equal(firstUse(single, 's1', '2026-12-16'), '2026-12-16');
  assert.equal(firstUse(single, 's2', '2026-12-16'), null, 'on standby: no date yet');
  const two = makeTabSchedule({ log: [{ mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-14', from: '2026-12-01', to: null }], defaultSetId: 's1' });
  assert.equal(firstUse(two, 's1', '2026-12-16'), '2026-12-16');
  assert.equal(firstUse(two, 's2', '2026-12-16'), '2026-12-21', 'the Monday of its next week');
  assert.equal(firstUse(two, 's2', '2026-12-20'), '2026-12-21', 'a Sunday still belongs to the week before');
  assert.equal(firstUse(two, 's3', '2026-12-16'), null);
  assert.equal(firstUse(makeTabSchedule({}), '', '2026-12-16'), '2026-12-16', 'no schedule tabs yet: one schedule, always in use');
});

const classChange = { kind: 'added', type: 'class', after: cls(1, '08:00', '09:00', 'CS 101') };
const hourChange = { kind: 'removed', type: 'consultation', before: hour(2, '13:00', '15:00') };

test('the Admin sees the class changes only, and that consultation hours changed too (Doc 3)', () => {
  const details = { scheduleName: 'Schedule 1', effectiveFrom: '2026-12-13', scheduleChanges: [classChange, hourChange] };
  const shown = staffDetails(details);
  assert.deepEqual(shown.scheduleChanges, [classChange]);
  assert.equal(shown.hoursChanged, true);
  assert.equal(details.scheduleChanges.length, 2, 'the stored details are not changed');
  const classesOnly = staffDetails({ scheduleChanges: [classChange] });
  assert.equal('hoursChanged' in classesOnly, false);
  assert.deepEqual(staffDetails({ fields: ['name'] }), { fields: ['name'] }, 'other events are left alone');
});

test('the lines for the activity list and the CSV', () => {
  const details = { scheduleName: 'Schedule 1', effectiveFrom: '2026-12-13', scheduleChanges: [classChange, hourChange] };
  assert.deepEqual(changeLines('SCHEDULE_BATCH_SAVED', details), [
    'Schedule: Schedule 1', 'Effective from: Dec 13, 2026', 'Added: CS 101, Monday 8:00 AM - 9:00 AM, R1', 'Removed: Consultation hours, Tuesday 1:00 PM - 3:00 PM',
  ]);
  assert.deepEqual(changeLines('SCHEDULE_BATCH_SAVED', staffDetails(details)).slice(2), [
    'Added: CS 101, Monday 8:00 AM - 9:00 AM, R1', 'Consultation hours also changed. Only the faculty member can see them.',
  ]);
  assert.deepEqual(changeLines('SCHEDULE_BATCH_SAVED', { scheduleName: 'Finals', effectiveFrom: null, scheduleChanges: [classChange] }).slice(0, 2),
    ['Schedule: Finals', 'Effective from: when Finals is set active']);
  assert.deepEqual(changeLines('SCHEDULE_IMPORT_ACTIVATED', { effectiveFrom: '2026-12-13', scheduleChanges: [] }), ['Effective from: Dec 13, 2026', 'Nothing changed: the same schedule was imported again.']);
});

test('an old event without a list gives no lines, and choosing the active schedule gives its start date', () => {
  assert.deepEqual(changeLines('SCHEDULE_BATCH_SAVED', { scheduleName: 'Schedule 1', created: 1 }), []);
  assert.deepEqual(changeLines('SCHEDULE_TAB_ACTIVATED', { scheduleName: 'Finals', from: '2026-12-13' }), ['Schedule: Finals', 'Effective from: Dec 13, 2026']);
  assert.deepEqual(changeLines('SCHEDULE_ALTERNATE_ON', { setAName: 'One', setBName: 'Two', from: '2026-12-13' }), ['Effective from: Dec 13, 2026']);
  assert.deepEqual(changeLines('SCHEDULE_TAB_RENAMED', { from: 'One', to: 'Two' }), []);
});

// ---- where the list is shown --------------------------------------------------------------------------------------
const { historyForSelf, historyForStaff, personalHistoryCsv } = require('./personalHistory');
const { activityRow } = require('./activityFeed');
const event = {
  _id: 'e1', eventType: 'SCHEDULE_BATCH_SAVED', actorRole: 'FACULTY', occurredAt: '2026-12-13T02:00:00.000Z', userId: 'f1',
  details: { scheduleName: 'Schedule 1', created: 1, updated: 0, removed: 1, effectiveFrom: '2026-12-13', scheduleChanges: [classChange, hourChange] },
};

test('the faculty member sees the whole list in their own history and in its CSV', () => {
  const own = historyForSelf({ events: [event] });
  assert.equal(own.events[0].details.scheduleChanges.length, 2);
  const csv = personalHistoryCsv(own);
  assert.match(csv, /What changed/);
  assert.match(csv, /Effective from: Dec 13, 2026; Added: CS 101, Monday 8:00 AM - 9:00 AM, R1; Removed: Consultation hours, Tuesday 1:00 PM - 3:00 PM/);
  assert.doesNotMatch(csv, /scheduleChanges/, 'the list is not repeated as raw data');
});

test('the Admin never gets the consultation hours: not in the person\'s history, its CSV, or the activity list', () => {
  const staff = historyForStaff({ events: [event] });
  const row = activityRow(event, new Map([['f1', { name: 'Maria Santos', role: 'FACULTY' }]]));
  for (const shown of [JSON.stringify(staff), personalHistoryCsv(staff, { own: false }), JSON.stringify(row)]) {
    assert.match(shown, /CS 101/);
    assert.doesNotMatch(shown, /13:00|1:00 PM/);
  }
  assert.deepEqual(row.detailLines, ['Schedule: Schedule 1', 'Effective from: Dec 13, 2026', 'Added: CS 101, Monday 8:00 AM - 9:00 AM, R1', 'Consultation hours also changed. Only the faculty member can see them.']);
});
