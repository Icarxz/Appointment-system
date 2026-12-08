const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./scheduleRules.fixtures.json');
const { entriesConflict, findConflicts, validateEntryShape, weeklyTotalsError, isExpired } = require('./scheduleRules');

test('shared fixture: overlap rule', () => {
  for (const c of fixtures.conflicts) {
    assert.equal(entriesConflict(c.a, c.b), c.conflict, c.name);
    assert.equal(entriesConflict(c.b, c.a), c.conflict, `${c.name} (reversed)`);
  }
});

test('shared fixture: entry shape', () => {
  for (const c of fixtures.shapes) {
    const r = validateEntryShape(c.type, c.raw);
    assert.equal(r.ok, c.ok, c.name);
    if (c.dayOfWeek !== undefined) assert.equal(r.value.dayOfWeek, c.dayOfWeek, `${c.name}: day from the date`);
  }
});

test('added hours: every week by default, this week only takes the day from its date', () => {
  const weekly = validateEntryShape('added', { dayOfWeek: 2, startTime: '09:00', endTime: '10:00' });
  assert.deepEqual([weekly.value.repeat, weekly.value.date], [true, null]);
  const once = validateEntryShape('added', { repeat: false, date: '2026-12-13', dayOfWeek: 2, startTime: '09:00', endTime: '10:00' });
  assert.deepEqual([once.value.dayOfWeek, once.value.repeat], [0, false]);
  assert.equal(isExpired(once.value, '2026-12-14'), true);
  assert.equal(isExpired(once.value, '2026-12-13'), false);
});

// Doc 4 target behaviour. Skipped until the editor, utils/scheduleBatch.js and utils/datedSchedule.js move to schedule
// tabs (utils/scheduleSets.js): while they still use Set A / Set B, dropping weekSet would turn every Set A/B row into
// "Every week" on its next save.
test.skip('a stray weekSet from an old client is dropped', () => {
  const r = validateEntryShape('consultation', { dayOfWeek: 2, startTime: '13:00', endTime: '15:00', weekSet: 'B' });
  assert.equal(r.ok, true);
  assert.equal('weekSet' in r.value, false);
});

test('findConflicts lists each clashing pair once, across entry types', () => {
  const list = [
    { type: 'class', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' },
    { type: 'consultation', dayOfWeek: 1, startTime: '10:00', endTime: '10:30' },
    { type: 'added', dayOfWeek: 1, startTime: '09:30', endTime: '10:30' },
  ];
  assert.deepEqual(findConflicts(list), [[0, 2], [1, 2]]);
});

test('weekly total: exactly 4 hours in one tab, the Dean included (Doc 3 Q1)', () => {
  const h = (d, s, e) => ({ dayOfWeek: d, startTime: s, endTime: e });
  assert.equal(weeklyTotalsError('FACULTY', [h(1, '08:00', '12:00')]), null);
  assert.equal(weeklyTotalsError('DEAN', [h(1, '08:00', '10:00'), h(3, '13:00', '15:00')]), null);
  assert.match(weeklyTotalsError('FACULTY', [h(1, '08:00', '11:00')]), /exactly 4 hours/);
  assert.match(weeklyTotalsError('DEAN', [h(1, '08:00', '09:00')]), /exactly 4 hours/);
});
