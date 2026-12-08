// Doc 4 step 2: one test per kind of schedule read. Every read takes its rows from makeTabSchedule (which resolves the
// tab in use on each date through resolveActiveSet), so each test checks the read picks the right tab per week.
// Schedule: Schedule 1 (s1) and Schedule 2 (s2) alternate weekly; the week of Monday 2026-12-07 is Set A (s1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeTabSchedule } = require('./scheduleSets');
const { weekPattern, inTab, tabRowFilter, onDatesUsingTab, weekHours, offersClearOfClasses } = require('./tabReads');
const { buildSlots, buildBusy, openWindow, partTimeSlots } = require('./slots');
const { validateClassBlock } = require('./classBlock');
const { fingerprint } = require('./scheduleSwap');

const log = [{ _id: 'r1', mode: 'ALTERNATE', setIds: ['s1', 's2'], anchorWeekStart: '2026-12-07', from: '1970-01-01', to: null }];
const entries = {
  classes: [
    { _id: 'c1', facultyId: 'f', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', subject: 'IT 101', room: 'R1' }, // no tab: Schedule 1
    { _id: 'c2', facultyId: 'f', scheduleSetId: 's2', dayOfWeek: 1, startTime: '13:00', endTime: '15:00', subject: 'IT 202', room: 'R2' },
  ],
  official: [
    { _id: 'o1', facultyId: 'f', scheduleSetId: 's1', dayOfWeek: 1, startTime: '13:00', endTime: '17:00' },
    { _id: 'o2', facultyId: 'f', scheduleSetId: 's2', dayOfWeek: 1, startTime: '08:00', endTime: '12:00' },
  ],
  added: [
    { _id: 'a1', facultyId: 'f', scheduleSetId: 's2', dayOfWeek: 3, startTime: '15:00', endTime: '16:00', repeat: true },
    { _id: 'a2', facultyId: 'f', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-12' },
    { _id: 'a3', facultyId: 'f', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-19' },
  ],
};
const schedule = makeTabSchedule({ log, defaultSetId: 's1', entries });
const A_MON = '2026-12-07', B_MON = '2026-12-14';
const nowMs = Date.parse('2026-12-06T08:00:00+08:00');

test('status board, booking checks and notes: forDate gives the tab in use on that date', () => {
  assert.deepEqual(schedule.forDate(A_MON).classes.map(c => c._id), ['c1']);
  assert.deepEqual(schedule.forDate(B_MON).classes.map(c => c._id), ['c2']);
  assert.equal(schedule.forDate(A_MON).week.weekSet, 'A');
});

test('slots.js buildSlots (GET /slots, POST /appointment): each week uses its own tab', () => {
  const slots = buildSlots({ appointments: [], today: A_MON, nowMs, weeks: 2, includeVacant: false, forDate: schedule.forDate });
  const on = (d) => slots.filter(s => s.date === d).map(s => s.start);
  assert.deepEqual(on(A_MON), ['13:00', '14:00', '15:00', '16:00']); // s1 hours; 9:00 is a class
  assert.deepEqual(on(B_MON), ['08:00', '09:00', '10:00', '11:00']); // s2 hours; no s1 class at 9:00 this week
  assert.deepEqual(slots.filter(s => s.kind === 'ADDED').map(s => s.date), ['2026-12-12', '2026-12-16', '2026-12-19']);
});

test('slots.js buildBusy: class blocks follow the tab of each week', () => {
  const busy = buildBusy({ appointments: [], today: A_MON, weeks: 2, forDate: schedule.forDate });
  assert.deepEqual(busy.filter(b => b.type === 'CLASS').map(b => `${b.date} ${b.start}`), [`${A_MON} 09:00`, `${B_MON} 13:00`]);
});

test('approval (PUT /appointment/:id) and the request list: the time window uses that date\'s tab', () => {
  const at = (date, time) => openWindow({ date, time, ...schedule.forDate(date), appointments: [] }).minutes;
  assert.ok(at(A_MON, '13:00') > 0);
  assert.equal(at(B_MON, '13:00'), 0); // Schedule 2 has a class then
});

test('part-time faculty (POST /appointment): class days come from the tab in use that week', () => {
  const slots = buildSlots({ appointments: [], today: A_MON, nowMs, weeks: 2, includeVacant: false, forDate: schedule.forDate });
  const kept = partTimeSlots(slots, (d) => schedule.forDate(d).classes);
  assert.deepEqual([...new Set(kept.map(s => s.date))], [A_MON, B_MON]); // Mondays only: no class on Saturdays or Wednesdays
});

test('classBlockCheck: same-tab classes overlap; only approved consultations on dates using that tab block', () => {
  const approved = [{ date: A_MON, time: '16:00', duration: 60 }, { date: '2026-12-21', time: '16:30', duration: 30 }];
  const raw = { subject: 'IT 303', room: 'R3', dayOfWeek: 1, startTime: '16:00', endTime: '17:00' };
  const forS2 = validateClassBlock(raw, schedule.forSet('s2').classes, onDatesUsingTab(approved, schedule, 's2'));
  assert.equal(forS2.ok, true); // both appointments fall in Schedule 1 weeks
  const forS1 = validateClassBlock(raw, schedule.forSet('s1').classes, onDatesUsingTab(approved, schedule, 's1'));
  assert.match(forS1.error, /approved consultation on 2026-12-07/);
  const clash = validateClassBlock({ ...raw, startTime: '14:00', endTime: '15:00' }, schedule.forSet('s2').classes, []);
  assert.match(clash.error, /Overlaps IT 202/);
  assert.equal(validateClassBlock({ ...raw, startTime: '14:00', endTime: '15:00' }, schedule.forSet('s1').classes, []).ok, true);
});

test('group offers: a session that runs into a class of that date\'s tab is not offered', () => {
  const offers = [{ time: '13:00', duration: 60 }, { time: '16:00', duration: 30 }];
  assert.equal(offersClearOfClasses(offers, schedule.forDate(A_MON), A_MON).length, 2);
  assert.deepEqual(offersClearOfClasses(offers, schedule.forDate(B_MON), B_MON).map(o => o.time), ['16:00']);
});

test('analytics hours this week: the tab in use this week, plus this week\'s one-time hours only', () => {
  const a = weekHours(schedule, '2026-12-09');
  assert.deepEqual(a.official.map(r => r._id), ['o1']);
  assert.deepEqual(a.added.map(r => r._id), ['a2']);
  const b = weekHours(schedule, '2026-12-16');
  assert.deepEqual(b.official.map(r => r._id), ['o2']);
  assert.deepEqual(b.added.map(r => r._id).sort(), ['a1', 'a3']);
});

test('weekly pattern (my-schedule, consultation-hours/:id, added-hours/of, public schedule, History, schedule modal)', () => {
  const p = weekPattern(schedule, '2026-12-17');
  assert.equal(p.week.setId, 's2');
  assert.deepEqual([p.classes, p.official, p.added].map(l => l.map(r => r._id)), [['c2'], ['o2'], ['a1']]);
  assert.deepEqual(weekPattern(schedule, '2026-12-10').classes.map(r => r._id), ['c1']); // a row with no tab is Schedule 1
  assert.deepEqual(schedule.oneTimeAdded.map(r => r._id), ['a2', 'a3']); // History lists these too
});

test('importer fingerprint and replace: exactly the rows of one tab', () => {
  const rowsOf = (setId) => entries.classes.filter(inTab(setId, 's1'));
  assert.deepEqual(rowsOf('s1').map(r => r._id), ['c1']);
  assert.deepEqual(rowsOf('s2').map(r => r._id), ['c2']);
  assert.notEqual(fingerprint(rowsOf('s1'), []), fingerprint(rowsOf('s2'), []));
  assert.deepEqual(tabRowFilter('f', 's1', 's1'), { facultyId: 'f', $or: [{ scheduleSetId: 's1' }, { scheduleSetId: null }] });
  assert.deepEqual(tabRowFilter('f', 's2', 's1'), { facultyId: 'f', scheduleSetId: 's2' });
  assert.deepEqual(tabRowFilter('f', '', ''), { facultyId: 'f' });
});

test('before the migration (no tabs): every row is one schedule, as before Doc 4', () => {
  const none = makeTabSchedule({ entries });
  assert.deepEqual(none.forDate(B_MON).classes.map(c => c._id), ['c1', 'c2']);
  assert.equal(entries.classes.filter(inTab('', '')).length, 2);
  assert.equal(onDatesUsingTab([{ date: B_MON }], none, '').length, 1);
});
