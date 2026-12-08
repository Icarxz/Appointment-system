const test = require('node:test');
const assert = require('node:assert/strict');
const { planSetMigration, summarize, weekViewFingerprints, activeSemester } = require('./scheduleSetMigration');

const cls = (id, f, extra = {}) => ({ _id: id, facultyId: f, subject: `S-${id}`, room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', ...extra });
const hrs = (id, f, extra = {}) => ({ _id: id, facultyId: f, dayOfWeek: 2, startTime: '13:00', endTime: '17:00', ...extra });

// Applies a plan to plain rows the way scripts/migrateScheduleSets.js does, for the fingerprint check.
function applyPlan(rows, plans) {
  const out = { classes: rows.classes.map(r => ({ ...r })), official: rows.official.map(r => ({ ...r })), added: rows.added.map(r => ({ ...r })) };
  const find = (kind, id) => out[kind].find(r => String(r._id) === id);
  let n = 0;
  for (const p of plans) {
    if (p.assignToExisting) for (const a of p.assignToExisting.assign) find(a.kind, a.id).scheduleSetId = p.assignToExisting.setId;
    for (const t of p.tabs) {
      const setId = `${p.facultyId}-tab${t.slot}`;
      for (const a of t.assign) find(a.kind, a.id).scheduleSetId = setId;
      for (const r of t.retag) find(r.kind, r.id).weekSet = r.weekSet;
      for (const c of t.copies) out[c.kind].push({ ...c.from, _id: `copy${++n}`, weekSet: c.weekSet, scheduleSetId: setId });
    }
  }
  return out;
}

test('rows from before Doc 1 all go into Schedule 1, which is active', () => {
  const rows = { classes: [cls('c1', 'f1'), cls('c2', 'f1')], official: [hrs('h1', 'f1')], added: [] };
  const [p] = planSetMigration({ rows });
  assert.equal(p.tabs.length, 1);
  assert.equal(p.tabs[0].name, 'Schedule 1');
  assert.deepEqual(p.tabs[0].assign.map(a => a.id), ['c1', 'c2', 'h1']);
  assert.deepEqual(p.activation, { mode: 'SINGLE', slots: [1], anchorWeekStart: null });
});

test('one-time added hours get no tab; a faculty member with only those still gets Schedule 1', () => {
  const once = { _id: 'o1', facultyId: 'f2', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-12' };
  const [p] = planSetMigration({ rows: { classes: [], official: [], added: [once] } });
  assert.equal(p.tabs.length, 1);
  assert.deepEqual(p.tabs[0].assign, []);
});

test('an alternating semester becomes two tabs and stays alternating; every-week rows are in both', () => {
  const S = '2026-2027-S1';
  const rows = {
    classes: [cls('e', 'f1', { semesterKey: S, weekSet: 'ALL' }), cls('a', 'f1', { semesterKey: S, weekSet: 'A' }), cls('b', 'f1', { semesterKey: S, weekSet: 'B' })],
    official: [hrs('h', 'f1', { semesterKey: S, weekSet: 'ALL' })],
    added: [],
  };
  const semesters = [{ facultyId: 'f1', semesterKey: S, alternation: true }];
  const [p] = planSetMigration({ rows, semesters, currentKey: S, anchorFor: () => '2026-12-07' });
  assert.deepEqual(p.tabs.map(t => [t.name, t.set]), [['Schedule 1', 'A'], ['Schedule 2', 'B']]);
  assert.deepEqual(p.tabs[0].assign.map(a => a.id).sort(), ['a', 'e', 'h']);
  assert.deepEqual(p.tabs[1].assign.map(a => a.id), ['b']);
  assert.deepEqual(p.tabs[1].copies.map(c => c.from._id).sort(), ['e', 'h']);
  assert.deepEqual(p.activation, { mode: 'ALTERNATE', slots: [1, 2], anchorWeekStart: '2026-12-07' });
  // The Doc 1 reader sees exactly the same schedule in Set A and Set B weeks afterwards.
  assert.deepEqual(weekViewFingerprints(applyPlan(rows, [p])), weekViewFingerprints(rows));
});

test('Set A / Set B turned off with Set B kept: Schedule 2 (the B tab) is the active one', () => {
  const S = '2026-2027-S1';
  const rows = { classes: [cls('a', 'f1', { semesterKey: S, weekSet: 'A' }), cls('b', 'f1', { semesterKey: S, weekSet: 'B' })], official: [], added: [] };
  const [p] = planSetMigration({ rows, semesters: [{ facultyId: 'f1', semesterKey: S, alternation: false, keepSet: 'B' }], currentKey: S });
  assert.deepEqual(p.activation, { mode: 'SINGLE', slots: [2], anchorWeekStart: null });
});

test('today\'s semester comes first; a prepared next semester gets its own tab', () => {
  const now = '2026-2027-S1', next = '2026-2027-S2';
  const rows = { classes: [cls('n', 'f1', { semesterKey: next }), cls('c', 'f1', { semesterKey: now })], official: [], added: [] };
  const [p] = planSetMigration({ rows, currentKey: now });
  assert.deepEqual(p.tabs.map(t => t.semesterKey), [now, next]);
  assert.deepEqual(p.activation.slots, [1]);
  assert.equal(activeSemester([next], now), next); // only a future one: use it
  assert.equal(activeSemester(['', now], now), now);
});

test('more than 4 tabs: skipped and listed, nothing planned for that person', () => {
  const keys = ['2025-2026-S2', '2026-2027-S1', '2026-2027-S2'];
  const rows = { classes: keys.flatMap((k, i) => [cls(`a${i}`, 'f1', { semesterKey: k, weekSet: 'A' }), cls(`b${i}`, 'f1', { semesterKey: k, weekSet: 'B' })]), official: [], added: [] };
  const [p] = planSetMigration({ rows, currentKey: '2026-2027-S1' });
  assert.match(p.skip, /needs 6 schedules/);
  assert.equal(summarize([p]).skipped, 1);
});

test('re-runnable: a second run only puts leftover rows into the first tab', () => {
  const rows = { classes: [cls('c1', 'f1', { scheduleSetId: 'set1' }), cls('late', 'f1')], official: [], added: [] };
  const plans = planSetMigration({ rows, existingSets: [{ _id: 'set2', facultyId: 'f1', slot: 2 }, { _id: 'set1', facultyId: 'f1', slot: 1 }] });
  assert.deepEqual(plans, [{ facultyId: 'f1', assignToExisting: { setId: 'set1', assign: [{ kind: 'classes', id: 'late' }] }, tabs: [], activation: null }]);
  // After everything is assigned there is nothing left to do.
  assert.deepEqual(planSetMigration({ rows: applyPlan(rows, plans), existingSets: [{ _id: 'set1', facultyId: 'f1', slot: 1 }] }), []);
});
