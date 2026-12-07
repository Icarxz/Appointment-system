const test = require('node:test');
const assert = require('node:assert');
const S = require('./scheduleSets');

test('mondayOf and weeksBetween use Monday-to-Sunday weeks', () => {
  assert.strictEqual(S.mondayOf('2026-12-07'), '2026-12-07'); // Monday
  assert.strictEqual(S.mondayOf('2026-12-13'), '2026-12-07'); // Sunday
  assert.strictEqual(S.mondayOf('2027-01-01'), '2026-12-28'); // across the year
  assert.strictEqual(S.weeksBetween('2026-12-07', '2026-12-20'), 1);
  assert.strictEqual(S.weeksBetween('2026-12-14', '2026-12-07'), -1);
});

test('weekSetFor alternates from the anchor, before it too', () => {
  const anchor = '2026-12-07';
  assert.strictEqual(S.weekSetFor('2026-12-09', anchor), 'A');
  assert.strictEqual(S.weekSetFor('2026-12-15', anchor), 'B');
  assert.strictEqual(S.weekSetFor('2026-12-19', anchor), 'B'); // Saturday of a B week
  assert.strictEqual(S.weekSetFor('2026-12-28', anchor), 'B');
  assert.strictEqual(S.weekSetFor('2026-12-01', anchor), 'B'); // the week before
  assert.strictEqual(S.weekSetFor('2027-06-07', anchor), 'A'); // keeps counting through breaks (26 weeks later)
});

test('anchorFor: Set A this week or next week', () => {
  assert.strictEqual(S.anchorFor('2026-12-09', 'this'), '2026-12-07');
  assert.strictEqual(S.anchorFor('2026-12-09', 'next'), '2026-12-14');
  assert.strictEqual(S.weekSetFor('2026-12-09', S.anchorFor('2026-12-09', 'next')), 'B');
});

const log = [
  { _id: 'r1', mode: 'SINGLE', setIds: ['s1'], from: '1970-01-01', to: '2026-12-06' },
  { _id: 'r2', mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07', from: '2026-12-07', to: '2027-01-03' },
  { _id: 'r3', mode: 'SINGLE', setIds: ['s3'], from: '2027-01-04', to: null },
];

test('resolveActiveSet follows the dated log', () => {
  assert.deepStrictEqual(S.resolveActiveSet(log, '2026-11-30'), { setId: 's1', mode: 'SINGLE', weekSet: null });
  assert.deepStrictEqual(S.resolveActiveSet(log, '2026-12-08'), { setId: 's1', mode: 'ALTERNATE', weekSet: 'A' });
  assert.deepStrictEqual(S.resolveActiveSet(log, '2026-12-15'), { setId: 's2', mode: 'ALTERNATE', weekSet: 'B' });
  assert.deepStrictEqual(S.resolveActiveSet(log, '2027-03-01'), { setId: 's3', mode: 'SINGLE', weekSet: null });
  assert.deepStrictEqual(S.resolveActiveSet([], '2027-03-01', 'd1'), { setId: 'd1', mode: 'SINGLE', weekSet: null });
  assert.deepStrictEqual(S.resolveActiveSet([], '2027-03-01'), { setId: '', mode: 'SINGLE', weekSet: null });
});

test('planActivation closes the open row the day before, or replaces one that started today', () => {
  const next = { mode: 'SINGLE', setIds: ['s2'] };
  assert.deepStrictEqual(S.planActivation(log, next, '2027-02-10'), {
    close: { id: 'r3', to: '2027-02-09' }, remove: null,
    insert: { mode: 'SINGLE', setIds: ['s2'], anchorWeekStart: null, from: '2027-02-10', to: null },
  });
  const p = S.planActivation(log, next, '2027-01-04');
  assert.strictEqual(p.remove, 'r3');
  assert.strictEqual(p.close, null);
  assert.deepStrictEqual(S.planActivation(log, { mode: 'SINGLE', setIds: ['s3'] }, '2027-02-10'), { close: null, remove: null, insert: null });
  assert.strictEqual(S.planActivation([], next, '2027-02-10').insert.from, '2027-02-10');
});

test('activationOfState and setsInUse', () => {
  const single = { activeSetId: 's1', alternate: { enabled: false } };
  const alt = { activeSetId: 's1', alternate: { enabled: true, setAId: 's1', setBId: 's2', anchorWeekStart: '2026-12-07' } };
  assert.deepStrictEqual(S.activationOfState(single), { mode: 'SINGLE', setIds: ['s1'], anchorWeekStart: null });
  assert.deepStrictEqual(S.setsInUse(alt), ['s1', 's2']);
});

const entries = {
  classes: [
    { _id: 'c1', scheduleSetId: 's1', dayOfWeek: 2, startTime: '08:00', endTime: '10:00' },
    { _id: 'c2', scheduleSetId: 's2', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' },
    { _id: 'c0', dayOfWeek: 3, startTime: '08:00', endTime: '09:00' }, // legacy: first tab
  ],
  official: [
    { _id: 'o1', scheduleSetId: 's1', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' },
    { _id: 'o2', scheduleSetId: 's2', dayOfWeek: 2, startTime: '08:00', endTime: '10:00' },
  ],
  added: [
    { _id: 'a1', scheduleSetId: 's2', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: true },
    { _id: 'a2', dayOfWeek: 2, startTime: '16:00', endTime: '17:00', repeat: false, date: '2026-12-15' },
  ],
};

test('makeTabSchedule gives each date its tab, plus one-time hours on their date', () => {
  const sched = S.makeTabSchedule({ log, defaultSetId: 's1', entries });
  const a = sched.forDate('2026-12-08');
  assert.deepStrictEqual(a.classes.map(r => r._id), ['c1', 'c0']);
  assert.deepStrictEqual(a.official.map(r => r._id), ['o1']);
  assert.deepStrictEqual(a.added.map(r => r._id), []);
  const b = sched.forDate('2026-12-15');
  assert.deepStrictEqual(b.classes.map(r => r._id), ['c2']);
  assert.deepStrictEqual(b.added.map(r => r._id), ['a1', 'a2']);
  assert.deepStrictEqual(sched.forSet('s2').added.map(r => r._id), ['a1']);
  // No tabs at all: every row applies, as before Doc 4.
  const legacy = S.makeTabSchedule({ entries: { classes: [{ _id: 'x', dayOfWeek: 1, startTime: '08:00', endTime: '09:00' }] } });
  assert.strictEqual(legacy.forDate('2026-12-07').classes.length, 1);
});

test('affectedAppointments lists only appointments that no longer fit the new tab', () => {
  const before = S.makeTabSchedule({ log: [{ mode: 'SINGLE', setIds: ['s1'], from: '1970-01-01', to: null }], entries }).forDate;
  const after = S.makeTabSchedule({ log: [{ mode: 'SINGLE', setIds: ['s2'], from: '1970-01-01', to: null }], entries }).forDate;
  const apts = [
    { _id: 'p1', date: '2026-12-08', time: '13:00', duration: 60 }, // s1 hours; s2 has a class then
    { _id: 'p2', date: '2026-12-08', time: '14:00', duration: 60 }, // also under s2's class
    { _id: 'p3', date: '2026-12-15', time: '16:00', duration: 60 }, // one-time hours, any tab
  ];
  assert.deepStrictEqual(S.affectedAppointments(apts, before, after).map(a => a._id), ['p1', 'p2']);
  assert.deepStrictEqual(S.affectedAppointments(apts, before, before), []);
});

test('tab names: required, at most 30 characters, unique ignoring case; default names fill the lowest slot', () => {
  assert.match(S.nameError('  ', []), /Enter a name/);
  assert.match(S.nameError('x'.repeat(31), []), /30/);
  assert.match(S.nameError('schedule 1', ['Schedule 1']), /already/);
  assert.strictEqual(S.nameError('Midterms', ['Schedule 1']), null);
  assert.deepStrictEqual(S.nextSlot([{ slot: 1, name: 'Schedule 1' }, { slot: 3, name: 'Schedule 2' }]), { slot: 2, name: 'Schedule 2 (2)' });
  assert.strictEqual(S.nextSlot([1, 2, 3, 4].map(slot => ({ slot, name: `S${slot}` }))), null);
});
