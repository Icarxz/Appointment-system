import assert from 'node:assert/strict';
import test from 'node:test';
import { tabEntries, tabBadge, scheduleLegend, affectedLine, freeSlotName, importDateBody, importTargetBody, suggestedName, startsText } from './scheduleTabs.ts';
import { diffToOps } from './scheduleEditorState.ts';

const info = {
  sets: [{ _id: 's1', name: 'Schedule 1', slot: 1, version: 0 }, { _id: 's2', name: 'Lab weeks', slot: 2, version: 0 }],
  activeSetId: 's1',
  alternate: { enabled: false, setAId: '', setBId: '', anchorWeekStart: null },
  inUse: ['s1'],
  today: { date: '2026-12-08', setId: 's1', mode: 'SINGLE', weekSet: null },
  maxSets: 4,
};

test('tab entries are every week, so a migrated Set A / Set B tag never becomes a pending change', () => {
  const entries = tabEntries({ classes: [{ _id: 'c1', subject: 'IT 1', room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'B' }] });
  assert.equal(entries[0].weekSet, 'ALL');
  const edit = { saved: { semesterKey: 's1', alternation: false, keepSet: null, version: 0, entries }, working: { alternation: false, keepSet: null, entries } };
  assert.deepEqual(diffToOps(edit), []);
});

test('badges: Active while Alternate weekly is off; Set A / Set B while it is on', () => {
  assert.equal(tabBadge(info, 's1'), 'Active');
  assert.equal(tabBadge(info, 's2'), null);
  const alt = { ...info, alternate: { enabled: true, setAId: 's2', setBId: 's1', anchorWeekStart: '2026-12-07' } };
  assert.equal(tabBadge(alt, 's2'), 'Set A');
  assert.equal(tabBadge(alt, 's1'), 'Set B');
});

test('legend uses the plain wording and names a standby tab', () => {
  assert.equal(scheduleLegend(info, 's1'), 'Alternate weekly is off. Only the active schedule is used.');
  assert.match(scheduleLegend(info, 's2'), /Lab weeks is on standby/);
  const alt = { ...info, inUse: ['s1', 's2'], alternate: { enabled: true, setAId: 's1', setBId: 's2', anchorWeekStart: '2026-12-07' }, today: { ...info.today, weekSet: 'A' } };
  assert.equal(scheduleLegend(alt, 's1'), 'Alternate weekly is on: Schedule 1 in Set A weeks, Lab weeks in Set B weeks. This week is a Set A week.');
});

test('affected appointment line', () => {
  assert.equal(affectedLine({ _id: 'a', date: '2026-12-14', time: '13:30', duration: 60, status: 'APPROVED', studentName: 'Ana Cruz' }), 'Mon, Dec 14 · 1:30 PM · Approved · Ana Cruz');
});

import { draftKey, readDraft, draftDecision, firstWeekOf } from './scheduleTabs.ts';

const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('drafts: a standby schedule restores its draft only if nobody saved it since', () => {
  const store = memory();
  const key = draftKey('f1', 's2');
  assert.equal(readDraft(store, key), null);
  store.setItem(key, JSON.stringify({ version: 3, entries: [{ key: 'new:t1', type: 'class', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'ALL' }], savedAt: '2026-12-08T01:00:00Z' }));
  const d = readDraft(store, key);
  assert.equal(draftDecision(d, { version: 3, inUse: false }), 'restore');
  assert.equal(draftDecision(d, { version: 4, inUse: false }), 'stale');
  assert.equal(draftDecision(d, { version: 3, inUse: true }), 'inUse'); // the active schedule is never drafted
  store.setItem(key, '{not json');
  assert.equal(readDraft(store, key), null);
});

test('Alternate weekly dialog starts on the current Set A week', () => {
  assert.equal(firstWeekOf(info), 'this');
  assert.equal(firstWeekOf({ ...info, alternate: { enabled: true, setAId: 's1', setBId: 's2', anchorWeekStart: '2026-12-14' }, today: { ...info.today, weekSet: 'B' } }), 'next');
});

// --- Import from PDF (Doc 8) ---
const pdf = { term: 'Second Semester', academicYear: '2025-2026' };

test('the name of a new schedule comes from the term and academic year of the PDF', () => {
  assert.equal(suggestedName(pdf, ['Schedule 1'], 'Schedule 2'), 'Second Semester 2025-2026');
});

test('a name that is taken gets a number; a PDF without a term uses the free place', () => {
  assert.equal(suggestedName(pdf, ['second semester 2025-2026'], 'Schedule 2'), 'Second Semester 2025-2026 (2)');
  assert.equal(suggestedName({ term: '', academicYear: '2025-2026' }, [], 'Schedule 2'), 'Schedule 2');
  assert.equal(suggestedName({ term: 'Second Semester', academicYear: '' }, [], 'Schedule 2'), 'Second Semester');
});

test('a suggested name is never longer than 30 characters', () => {
  const long = { term: 'Second Semester (Midyear)', academicYear: '2025-2026' };
  assert.equal(suggestedName(long, [], 'Schedule 3'), 'Second Semester (Midyear)');
  assert.equal(suggestedName({ term: 'x'.repeat(31), academicYear: '2025-2026' }, [], 'Schedule 3'), 'Schedule 3');
});

test('the free place is the lowest one, and there is none at 4 schedules', () => {
  assert.equal(freeSlotName([{ slot: 1, name: 'Schedule 1' }, { slot: 3, name: 'Finals' }], 4), 'Schedule 2');
  assert.equal(freeSlotName([{ slot: 1, name: 'Schedule 2' }], 4), 'Schedule 2 (2)');
  assert.equal(freeSlotName([1, 2, 3, 4].map(slot => ({ slot, name: `Schedule ${slot}` })), 4), '');
});

test('no schedule exists until the import is applied: the check sends a name, never the id of a schedule', () => {
  assert.deepEqual(importTargetBody({ kind: 'single', newScheduleName: ' Second Semester ', scheduleSetId: '' }), { newSchedule: { name: 'Second Semester' } });
  assert.deepEqual(importTargetBody({ kind: 'single', newScheduleName: '', scheduleSetId: 's1' }), { newSchedule: { name: '' } });
  assert.deepEqual(importTargetBody({ kind: 'single', newScheduleName: null, scheduleSetId: 's2' }), { scheduleSetId: 's2' });
  assert.deepEqual(importTargetBody({ kind: 'single', newScheduleName: null, scheduleSetId: '' }), {});
  assert.deepEqual(importTargetBody({ kind: 'bulk', newScheduleName: 'x', scheduleSetId: 's2' }), {});
});

// --- Doc 8 Part C (owner, Dec 15, 2026: option 1): the date is set at Set active ---
test('an import from Edit Schedule sends no date; several PDFs at once send the date of each form', () => {
  assert.deepEqual(importDateBody({ kind: 'single', effDate: '2027-01-11' }), {});
  assert.deepEqual(importDateBody({ kind: 'bulk', effDate: '2027-01-11' }), { effectivityDate: '2027-01-11' });
});

test('Set active says the day it starts', () => {
  assert.equal(startsText('2026-12-15'), 'Effective from: today, Tuesday, December 15, 2026');
});
