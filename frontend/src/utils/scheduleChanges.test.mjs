// "What changed" and "Effective from" (comment 4), as the screens show them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changeSummary, changeText, changesFromEdit, effectiveDate, effectiveText, entryText, eventChanges, sideLabels } from './scheduleChanges.ts';

const fixtures = JSON.parse(readFileSync(new URL('../../../backend/utils/scheduleChanges.fixtures.json', import.meta.url), 'utf8'));
const cls = (id, dayOfWeek, subject, extra = {}) => ({ key: id, id, type: 'class', dayOfWeek, startTime: '08:00', endTime: '09:00', weekSet: 'ALL', subject, room: 'R1', ...extra });
const editOf = (saved, working) => ({ saved: { semesterKey: 's', alternation: false, keepSet: null, version: 1, entries: saved }, working: { alternation: false, keepSet: null, entries: working } });

test('shared fixture: the same words as the server', () => {
  for (const c of fixtures.entries) assert.equal(entryText(c.entry), c.text, c.name);
  for (const c of fixtures.changes) assert.equal(changeText(c.change), c.text, c.name);
});

test('the unsaved changes become the list: added, removed, changed, in week order', () => {
  const saved = [cls('a', 1, 'CS 101'), cls('b', 2, 'CS 102'), cls('c', 3, 'CS 103')];
  const working = [cls('a', 4, 'CS 101'), cls('c', 3, 'CS 103'), { ...cls('new:t1', 5, 'CS 104'), id: undefined, tempId: 't1' }];
  assert.deepEqual(changesFromEdit(editOf(saved, working)).map(changeText), [
    'Added: CS 104, Friday 8:00 AM - 9:00 AM, R1',
    'Removed: CS 102, Tuesday 8:00 AM - 9:00 AM, R1',
    'Changed: CS 101. Old: Monday 8:00 AM - 9:00 AM, R1. New: Thursday 8:00 AM - 9:00 AM, R1',
  ]);
  assert.deepEqual(changesFromEdit(editOf(saved, saved)), []);
});

test('the short count names only what happened', () => {
  const change = (kind) => ({ kind, type: 'class' });
  assert.equal(changeSummary([change('added'), change('added'), change('changed')]), '2 added, 1 changed');
  assert.equal(changeSummary([]), 'Nothing changed');
});

// Dec 14, 2026 is a Monday.
const tabs = (alternate) => ({
  sets: [{ _id: 's1', name: 'One' }, { _id: 's2', name: 'Two' }, { _id: 's3', name: 'Finals' }], activeSetId: 's1',
  alternate: { enabled: alternate, setAId: 's1', setBId: 's2', anchorWeekStart: alternate ? '2026-12-14' : null },
  inUse: alternate ? ['s1', 's2'] : ['s1'],
});

test('a change takes effect on the first day its schedule is used (the same answers as the server)', () => {
  assert.equal(effectiveDate(tabs(false), 's1', '2026-12-16'), '2026-12-16');
  assert.equal(effectiveDate(tabs(false), 's2', '2026-12-16'), null);
  assert.equal(effectiveDate(tabs(true), 's1', '2026-12-16'), '2026-12-16');
  assert.equal(effectiveDate(tabs(true), 's2', '2026-12-16'), '2026-12-21');
  assert.equal(effectiveDate(tabs(true), 's2', '2026-12-20'), '2026-12-21');
  assert.equal(effectiveDate(tabs(true), 's2', '2026-12-13'), '2026-12-13', 'the week before a Set A week is a Set B week');
  assert.equal(effectiveDate(tabs(true), 's3', '2026-12-16'), null);
  assert.equal(effectiveDate(null, '', '2026-12-16'), '2026-12-16', 'no list of schedules: the one in use on that date');
});

test('the date in words', () => {
  assert.equal(effectiveText({ date: '2026-12-13', today: '2026-12-13', name: 'One' }), 'today, Sunday, December 13, 2026');
  assert.equal(effectiveText({ date: '2027-01-04', today: '2026-12-13', name: 'One' }), 'Monday, January 4, 2027');
  assert.equal(effectiveText({ date: '2026-12-21', today: '2026-12-13', name: 'Two', from: '2026-12-13' }), 'Monday, December 21, 2026, the next week that uses Two');
  assert.equal(effectiveText({ date: null, today: '2026-12-13', name: 'Finals' }), 'when Finals is set active');
  assert.equal(effectiveText({ date: null, today: '2026-12-13', name: 'Finals', from: '2027-01-04' }), 'when Finals is set active (the import goes into it on Monday, January 4, 2027)');
});

test('a History entry gives its list and its date; an entry from before the list gives nothing', () => {
  const change = fixtures.changes[0].change;
  assert.deepEqual(eventChanges({ eventType: 'SCHEDULE_BATCH_SAVED', details: { scheduleName: 'One', effectiveFrom: '2026-12-13', scheduleChanges: [change] } }),
    { changes: [change], effective: 'Sunday, December 13, 2026', scheduleName: 'One', hoursChanged: false, fromDay: '2026-12-13' });
  assert.equal(eventChanges({ eventType: 'SCHEDULE_BATCH_SAVED', details: { scheduleName: 'Finals', effectiveFrom: null, scheduleChanges: [change], hoursChanged: true } }).effective, 'when Finals is set active');
  assert.deepEqual(eventChanges({ eventType: 'SCHEDULE_TAB_ACTIVATED', details: { scheduleName: 'Finals', from: '2026-12-13' } }),
    { changes: null, effective: 'Sunday, December 13, 2026', scheduleName: 'Finals', hoursChanged: false });
  assert.equal(eventChanges({ eventType: 'SCHEDULE_BATCH_SAVED', details: { created: 1 } }), null);
  assert.equal(eventChanges({ eventType: 'SCHEDULE_TAB_RENAMED', details: { from: 'One', to: 'Two' } }), null);
});

// Panelist request 4 (CCIS Sync 14): the two sides of a change are Old and New, with the day the New one starts.
test('sideLabels: Old (until) and New (from) the first day of the new schedule; plain words without a date', () => {
  assert.deepEqual(sideLabels('2027-01-12'), { old: 'Old (until Jan 12, 2027)', new: 'New (from Jan 12, 2027)' });
  assert.deepEqual(sideLabels(null), { old: 'Old', new: 'New' });
  assert.deepEqual(sideLabels(undefined), { old: 'Old', new: 'New' });
  assert.deepEqual(sideLabels('when Schedule 2 is set active'), { old: 'Old', new: 'New' });
});

test('eventChanges keeps the first day of the new schedule for the Old / New labels in History', () => {
  const kept = eventChanges({ eventType: 'SCHEDULE_IMPORTED', details: { scheduleChanges: [], effectiveFrom: '2027-01-12', scheduleName: 'Schedule 1' } });
  assert.equal(kept.fromDay, '2027-01-12');
  const standby = eventChanges({ eventType: 'SCHEDULE_IMPORTED', details: { scheduleChanges: [], scheduleName: 'Schedule 2' } });
  assert.equal(standby.fromDay, undefined);
});
