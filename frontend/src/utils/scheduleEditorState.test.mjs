import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fromServer, diffToOps, changeCount, conflictPairs, overlapsWith, totalsProblem, setAlternation, errorsByKey, semesterLabel,
  isStandbyEntry, weeklyHoursProblem,
} from './scheduleEditorState.ts';

const saved = fromServer({
  classes: [{ _id: 'c1', subject: 'IT 1', room: 'R1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }],
  official: [{ _id: 'h1', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }, { _id: 'h2', dayOfWeek: 3, startTime: '13:00', endTime: '15:00' }],
});
const edit = (entries, alternation = false, keepSet = null) => ({ saved: { semesterKey: '2026-2027-S1', alternation: false, keepSet: null, version: 3, entries: saved }, working: { alternation, keepSet, entries } });

test('no changes: nothing to send', () => {
  assert.deepEqual(diffToOps(edit(saved)), []);
  assert.equal(changeCount(edit(saved)), 0);
});

test('every kind of change becomes one operation, all sent together', () => {
  const working = [
    { ...saved[0], startTime: '08:00', endTime: '09:00' },                // dragged up
    saved[1],                                                               // unchanged
    { key: 'new:t1', tempId: 't1', type: 'class', subject: 'IT 2', room: 'R2', dayOfWeek: 4, startTime: '10:00', endTime: '11:00', weekSet: 'ALL' },
  ];                                                                        // h2 deleted
  const ops = diffToOps(edit(working));
  assert.deepEqual(ops.map(o => o.op).sort(), ['create', 'delete', 'update']);
  assert.equal(ops.find(o => o.op === 'update').data.startTime, '08:00');
  assert.equal(changeCount(edit(working, true)), 4); // plus the Set A / Set B switch
});

test('conflicts use the shared rule: A and B never clash, every week clashes with both', () => {
  const a = { key: 'a', type: 'class', subject: 'A', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'A' };
  const b = { ...a, key: 'b', weekSet: 'B' };
  const all = { ...a, key: 'all', type: 'consultation', weekSet: 'ALL' };
  assert.deepEqual(conflictPairs([a, b]), []);
  assert.deepEqual(conflictPairs([a, b, all]), [['a', 'all'], ['b', 'all']]);
  assert.deepEqual(overlapsWith(a, [a, b, all]).map(e => e.key), ['all']);
});

test('weekly hours are checked only when consultation hours or the set switch changed', () => {
  assert.equal(totalsProblem(edit(saved), 'FACULTY'), null);
  const less = saved.filter(e => e.key !== 'h2');
  assert.match(totalsProblem(edit(less), 'FACULTY'), /exactly 4 hours/);
});

test('Set A / Set B off: asks which set to keep; the other stays on standby, nothing deleted (Doc 3 Q6)', () => {
  const a = { key: 'a', id: 'a', type: 'class', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'A' };
  const b = { ...a, key: 'b', id: 'b', weekSet: 'B' };
  const ask = setAlternation({ alternation: true, keepSet: null, entries: [a, b] }, false);
  assert.equal(ask.ok, false);
  assert.equal(ask.needsChoice, true);
  assert.deepEqual(ask.counts, { A: 1, B: 1 });
  const keepB = setAlternation({ alternation: true, keepSet: null, entries: [a, b] }, false, 'B');
  assert.equal(keepB.ok && keepB.working.keepSet, 'B');
  assert.deepEqual(keepB.working.entries.map(e => e.weekSet), ['A', 'B']); // tags kept
  // Standby entries take no part in overlaps: the Set A class does not clash with a new every-week class at its time.
  const n = { key: 'new:x', tempId: 'x', type: 'class', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'ALL' };
  assert.deepEqual(conflictPairs([a, b, n], keepB.working), [['b', 'new:x']]);
  assert.equal(isStandbyEntry(a, keepB.working), true);
  // Only one set used: it is kept without asking.
  const single = setAlternation({ alternation: true, keepSet: null, entries: [a] }, false);
  assert.equal(single.ok && single.working.keepSet, 'A');
  // The kept set counts as a change.
  assert.equal(changeCount(edit(saved, false, 'A')), 1);
});

test('"This week only" added hours are sent with their date; weekly ones with repeat true (Doc 3 Q2)', () => {
  const once = { key: 'new:o', tempId: 'o', type: 'added', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', weekSet: 'ALL', repeat: false, date: '2026-12-12' };
  const ops = diffToOps(edit([...saved, once]));
  assert.deepEqual(ops[0].data, { dayOfWeek: 6, startTime: '09:00', endTime: '10:00', weekSet: 'ALL', repeat: false, date: '2026-12-12' });
  const rows = fromServer({ added: [{ _id: 'w', dayOfWeek: 0, startTime: '09:00', endTime: '10:00' }] });
  assert.deepEqual([rows[0].repeat, rows[0].date], [true, null]);
});

test('the Dean is held to exactly 4 hours too (Doc 3 Q1)', () => {
  const one = fromServer({ official: [{ _id: 'h', dayOfWeek: 1, startTime: '13:00', endTime: '14:00' }] });
  assert.match(weeklyHoursProblem({ alternation: false, keepSet: null, entries: one }, 'DEAN'), /exactly 4 hours/);
});

test('server errors point at the entry that failed', () => {
  const ops = [{ op: 'create', type: 'class', tempId: 't9', data: {} }, { op: 'delete', type: 'added', id: 'x' }];
  const { byKey, general } = errorsByKey([
    { semesterKey: 'S', opIndex: 0, message: 'overlap' },
    { semesterKey: 'S', opIndex: 1, id: 'x', message: 'requests' },
    { semesterKey: 'S', opIndex: null, field: 'totals', message: 'total' },
    { semesterKey: 'OTHER', opIndex: 0, message: 'skip' },
  ], 'S', ops);
  assert.equal(byKey.get('new:t9'), 'overlap');
  assert.equal(byKey.get('x'), 'requests');
  assert.deepEqual(general, ['total']);
  assert.equal(semesterLabel('2026-2027-S2'), '2nd Semester 2026-2027');
});
