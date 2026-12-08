// Doc 4 step 3: batch save of one schedule tab, and the checks for "Set active" and Delete.
const test = require('node:test');
const assert = require('node:assert/strict');
const { planTabBatch } = require('./tabBatch');
const { applyPlan, checkSwitch, checkDelete } = require('./tabSwitch');

const cls = (id, d, s, e) => ({ _id: id, subject: `S-${id}`, room: 'R1', dayOfWeek: d, startTime: s, endTime: e });
const hr = (id, d, s, e) => ({ _id: id, dayOfWeek: d, startTime: s, endTime: e });
let n = 0;
const ctx = (extra = {}) => ({ role: 'FACULTY', today: '2026-12-08', newId: () => `new${++n}`, ...extra });
const fourHours = [hr('h1', 1, '13:00', '15:00'), hr('h2', 2, '13:00', '15:00')];

test('tab batch: creates map temp ids, unchanged rows are not rewritten, every row is every week', () => {
  const r = planTabBatch({ classes: [cls('c1', 1, '09:00', '10:00')], official: fourHours }, [
    { op: 'create', type: 'class', tempId: 't1', data: { subject: 'IT 2', room: 'R2', dayOfWeek: 1, startTime: '10:00', endTime: '11:00', weekSet: 'B' } },
    { op: 'update', type: 'class', id: 'c1', data: { subject: 'S-c1', room: 'R1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' } },
  ], ctx());
  assert.equal(r.ok, true);
  assert.equal(r.writes.create.length, 1);
  assert.equal(r.writes.create[0].data.weekSet, 'ALL'); // no Set A / Set B inside a tab
  assert.equal(r.writes.update.length, 0);
  assert.equal(r.idMap.t1, r.writes.create[0].id);
});

test('tab batch: one bad operation fails the whole save; ids from another tab are unknown', () => {
  const r = planTabBatch({ classes: [cls('c1', 1, '09:00', '10:00')] }, [
    { op: 'create', type: 'class', tempId: 't1', data: { subject: 'OK', room: 'R', dayOfWeek: 2, startTime: '09:00', endTime: '10:00' } },
    { op: 'create', type: 'class', tempId: 't2', data: { subject: 'Clash', room: 'R', dayOfWeek: 1, startTime: '09:30', endTime: '10:30' } },
    { op: 'delete', type: 'class', id: 'other-tab-row' },
  ], ctx());
  assert.equal(r.ok, false);
  assert.equal(r.writes, undefined);
  assert.ok(r.errors.some(e => e.tempId === 't2' && /overlaps/.test(e.message)));
  assert.ok(r.errors.some(e => e.opIndex === 2 && /no longer exists/.test(e.message)));
});

test('tab batch: the 4-hour total is checked only for a tab in use', () => {
  const ops = [{ op: 'delete', type: 'consultation', id: 'h2' }];
  const live = planTabBatch({ official: fourHours }, ops, ctx({ enforceTotals: true }));
  assert.equal(live.ok, false);
  assert.match(live.errors[0].message, /exactly 4 hours/);
  assert.equal(planTabBatch({ official: fourHours }, ops, ctx({ enforceTotals: false })).ok, true); // checked at Set active
});

test('tab batch: "This week only" hours only in the tab in use this week, inside the window', () => {
  const op = { op: 'create', type: 'added', tempId: 'x', data: { repeat: false, date: '2026-12-10', startTime: '15:00', endTime: '16:00' } };
  assert.match(planTabBatch({}, [op], ctx({ oneTimeWindow: null })).errors[0].message, /schedule in use this week/);
  assert.equal(planTabBatch({}, [op], ctx({ oneTimeWindow: { from: '2026-12-08', to: '2026-12-13' } })).ok, true);
  const late = { ...op, data: { ...op.data, date: '2026-12-15' } };
  assert.match(planTabBatch({}, [late], ctx({ oneTimeWindow: { from: '2026-12-08', to: '2026-12-13' } })).errors[0].message, /from 2026-12-08 to 2026-12-13/);
});

test('tab batch: appointments of dates using this tab block a covering class and removing their added hours', () => {
  const approved = [{ date: '2026-12-14', time: '09:00', duration: 60 }];
  const r = planTabBatch({}, [{ op: 'create', type: 'class', tempId: 'c', data: { subject: 'X', room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' } }], ctx({ approved }));
  assert.match(r.errors[0].message, /approved consultation on 2026-12-14/);
  const added = [{ _id: 'a1', dayOfWeek: 3, startTime: '15:00', endTime: '16:00', repeat: true }];
  const pending = [{ date: '2026-12-16', time: '15:00', duration: 60 }];
  assert.match(planTabBatch({ added }, [{ op: 'delete', type: 'added', id: 'a1' }], ctx({ pending })).errors[0].message, /upcoming requests/);
});

test('tab batch: a user who may only edit classes cannot change consultation hours', () => {
  const r = planTabBatch({ official: fourHours }, [{ op: 'delete', type: 'consultation', id: 'h1' }], ctx({ editableTypes: ['class'] }));
  assert.match(r.errors[0].message, /Only the faculty member/);
});

// Two tabs: s1 is active (since the beginning). s2 has a class on Monday 9:00 and its own hours.
const log = [{ _id: 'r1', mode: 'SINGLE', setIds: ['s1'], anchorWeekStart: null, from: '1970-01-01', to: null }];
const entries = {
  classes: [{ _id: 'c2', scheduleSetId: 's2', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', subject: 'IT 1', room: 'R' }],
  official: [
    { _id: 'o1', scheduleSetId: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '12:00' },
    { _id: 'o2', scheduleSetId: 's2', dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
  ],
  added: [],
};
const base = { role: 'FACULTY', log, defaultSetId: 's1', entries, today: '2026-12-08', names: new Map([['s1', 'Schedule 1'], ['s2', 'Schedule 2']]) };

test('Set active: the log closes yesterday and the new tab applies from today', () => {
  const r = checkSwitch(base, { mode: 'SINGLE', setIds: ['s2'] });
  assert.deepEqual(r.plan.close, { id: 'r1', to: '2026-12-07' });
  const after = applyPlan(log, r.plan);
  assert.equal(after.length, 2);
  assert.deepEqual(after[1].setIds, ['s2']);
  assert.equal(after[1].from, '2026-12-08');
});

test('Set active is blocked with the list of upcoming appointments that would no longer fit', () => {
  const appointments = [
    { _id: 'p1', date: '2026-12-14', time: '09:00', duration: 60, status: 'APPROVED' }, // Monday: s2 has a class, no hours
    { _id: 'p2', date: '2026-12-15', time: '09:00', duration: 60, status: 'PENDING' },  // Tuesday: inside s2 hours
    { _id: 'p3', date: '2026-12-01', time: '09:00', duration: 60, status: 'APPROVED' }, // past: not counted
  ];
  const r = checkSwitch({ ...base, appointments }, { mode: 'SINGLE', setIds: ['s2'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.affected.map(a => a._id), ['p1']);
});

test('Set active needs 4 hours of official consultation hours in the new tab', () => {
  const r = checkSwitch({ ...base, entries: { ...entries, official: entries.official.slice(0, 1) } }, { mode: 'SINGLE', setIds: ['s2'] });
  assert.equal(r.ok, false);
  assert.match(r.hoursErrors[0].message, /^Schedule 2: Consultation hours must total exactly 4 hours/);
  assert.equal(checkSwitch(base, { mode: 'SINGLE', setIds: ['s1'] }).plan.insert, null); // already active: nothing to do
});

test('Delete: the tab in use cannot be deleted; another tab can', () => {
  const state = { activeSetId: 's1', alternate: { enabled: false } };
  assert.equal(checkDelete(state, 's1', base).reason, 'IN_USE');
  const appointments = [{ _id: 'p1', date: '2026-12-14', time: '09:00', duration: 60 }];
  assert.deepEqual(checkDelete(state, 's2', { ...base, appointments }), { ok: true, reason: null, affected: [] });
  const alternating = { activeSetId: 's1', alternate: { enabled: true, setAId: 's1', setBId: 's2', anchorWeekStart: '2026-12-07' } };
  assert.equal(checkDelete(alternating, 's2', base).reason, 'IN_USE');
});

// --- Doc 4 step 4: Alternate weekly ----------------------------------------------------------------------------------
const { anchorFor, makeTabSchedule } = require('./scheduleSets');
const { buildSlots } = require('./slots');

test('Alternate weekly on: "Set A is next week" makes this week a Set B week', () => {
  const anchor = anchorFor('2026-12-08', 'next');
  assert.equal(anchor, '2026-12-14');
  const r = checkSwitch(base, { mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: anchor });
  const after = makeTabSchedule({ log: applyPlan(log, r.plan), defaultSetId: 's1', entries });
  assert.equal(after.weekFor('2026-12-09').setId, 's2'); // this week: Set B
  assert.equal(after.weekFor('2026-12-16').setId, 's1'); // next week: Set A
  assert.equal(after.weekFor('2026-12-01').setId, 's1'); // last week: still Schedule 1 (before the change)
});

test('Alternate weekly on is blocked only by appointments in the weeks that change schedule', () => {
  const appointments = [
    { _id: 'a-week', date: '2026-12-14', time: '09:00', duration: 60, status: 'APPROVED' }, // Set A week: s1 stays
    { _id: 'b-week', date: '2026-12-21', time: '09:00', duration: 60, status: 'PENDING' },  // Set B week: s2 class at 9:00
  ];
  const r = checkSwitch({ ...base, appointments }, { mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-14' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.affected.map(a => a._id), ['b-week']);
});

test('Alternate weekly needs 4 hours in BOTH schedules', () => {
  const r = checkSwitch({ ...base, entries: { ...entries, official: entries.official.slice(0, 1) } }, { mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07' });
  assert.deepEqual(r.hoursErrors.map(e => e.setId), ['s2']);
});

test('Alternate weekly off keeps the chosen schedule every week; the same pair again changes nothing', () => {
  const altLog = [{ _id: 'r2', mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07', from: '1970-01-01', to: null }];
  const off = checkSwitch({ ...base, log: altLog }, { mode: 'SINGLE', setIds: ['s2'] });
  const after = makeTabSchedule({ log: applyPlan(altLog, off.plan), defaultSetId: 's1', entries });
  assert.equal(after.weekFor('2026-12-09').setId, 's2');
  assert.equal(after.weekFor('2026-12-16').setId, 's2');
  assert.equal(checkSwitch({ ...base, log: altLog }, { mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07' }).plan.insert, null);
});

test('student booking calendar: each week offers only the hours of the schedule in use that week', () => {
  const altLog = [{ _id: 'r2', mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07', from: '1970-01-01', to: null }];
  const schedule = makeTabSchedule({ log: altLog, defaultSetId: 's1', entries });
  const slots = buildSlots({ appointments: [], today: '2026-12-07', nowMs: Date.parse('2026-12-06T08:00:00+08:00'), weeks: 2, includeVacant: false, forDate: schedule.forDate });
  const days = [...new Set(slots.map(s => s.date))];
  assert.deepEqual(days, ['2026-12-07', '2026-12-15']); // Set A week: Monday (s1 hours); Set B week: Tuesday (s2 hours)
});

// --- Doc 4 step 5: imports fill the chosen tab -------------------------------------------------------------------------
const { pickImportTab } = require('./importTab');
const { onDatesUsingTab } = require('./tabReads');

test('import "Which schedule?": the chosen tab, never another person\'s; no choice = the tab in use on the date', () => {
  const sets = [{ _id: 's1', name: 'Schedule 1' }, { _id: 's2', name: 'Next sem' }];
  assert.deepEqual(pickImportTab('s2', sets, { log, defaultSetId: 's1', date: '2026-12-10' }), { setId: 's2', name: 'Next sem' });
  assert.match(pickImportTab('other-person-tab', sets, { log, defaultSetId: 's1' }).error, /Choose one of the schedules/);
  assert.deepEqual(pickImportTab(undefined, sets, { log, defaultSetId: 's1', date: '2026-12-10' }), { setId: 's1', name: 'Schedule 1' });
  assert.deepEqual(pickImportTab('', [], { log: [], defaultSetId: null, date: '2026-12-10' }), { setId: '', name: null }); // before the migration
});

test('import into a standby tab is not blocked by appointments; into the active tab it is checked against them', () => {
  const schedule = makeTabSchedule({ log, defaultSetId: 's1', entries });
  const appointments = [{ date: '2026-12-14', time: '09:00', duration: 60, status: 'APPROVED' }];
  assert.equal(onDatesUsingTab(appointments, schedule, 's2').length, 0);
  assert.equal(onDatesUsingTab(appointments, schedule, 's1').length, 1);
});
