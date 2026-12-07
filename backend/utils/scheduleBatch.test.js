const test = require('node:test');
const assert = require('node:assert/strict');
const { planBatch, applyWrites } = require('./scheduleBatch');

const cls = (id, d, s, e, w = 'ALL') => ({ _id: id, subject: `S-${id}`, room: 'R1', dayOfWeek: d, startTime: s, endTime: e, weekSet: w });
const hr = (id, d, s, e, w = 'ALL') => ({ _id: id, dayOfWeek: d, startTime: s, endTime: e, weekSet: w });
let n = 0;
const ctx = (extra = {}) => ({ role: 'FACULTY', alternationBefore: false, newId: () => `new${++n}`, ...extra });
const fourHours = [hr('h1', 1, '13:00', '15:00'), hr('h2', 2, '13:00', '15:00')];

test('creates map temp ids to real ids; unchanged rows are not rewritten', () => {
  const r = planBatch({ classes: [cls('c1', 1, '09:00', '10:00')], official: fourHours }, [
    { op: 'create', type: 'class', tempId: 't1', data: { subject: 'IT 2', room: 'R2', dayOfWeek: 1, startTime: '10:00', endTime: '11:00' } },
    { op: 'update', type: 'class', id: 'c1', data: { subject: 'S-c1', room: 'R1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' } },
  ], ctx());
  assert.equal(r.ok, true);
  assert.equal(r.writes.create.length, 1);
  assert.equal(r.writes.update.length, 0);
  assert.equal(r.idMap.t1, r.writes.create[0].id);
});

test('one bad operation fails the whole batch and says which one', () => {
  const r = planBatch({ classes: [cls('c1', 1, '09:00', '10:00')] }, [
    { op: 'create', type: 'class', tempId: 't1', data: { subject: 'OK', room: 'R', dayOfWeek: 2, startTime: '09:00', endTime: '10:00' } },
    { op: 'create', type: 'class', tempId: 't2', data: { subject: 'Clash', room: 'R', dayOfWeek: 1, startTime: '09:30', endTime: '10:30' } },
    { op: 'delete', type: 'class', id: 'missing' },
  ], ctx());
  assert.equal(r.ok, false);
  assert.equal(r.writes, undefined);
  assert.ok(r.errors.some(e => e.opIndex === 2));
  assert.ok(r.errors.some(e => e.tempId === 't2' && /overlaps/.test(e.message)));
});

test('Set A and Set B entries may overlap; a set needs alternation on', () => {
  const ops = [
    { op: 'create', type: 'class', tempId: 'a', data: { subject: 'A', room: 'R', dayOfWeek: 3, startTime: '09:00', endTime: '10:00', weekSet: 'A' } },
    { op: 'create', type: 'class', tempId: 'b', data: { subject: 'B', room: 'R', dayOfWeek: 3, startTime: '09:00', endTime: '10:00', weekSet: 'B' } },
  ];
  assert.equal(planBatch({}, ops, ctx({ alternation: true })).ok, true);
  const off = planBatch({}, ops, ctx());
  assert.equal(off.ok, false);
  assert.match(off.errors[0].message, /Turn on Set A/);
});

test('turning Set A / Set B off: pick the set to keep; the other stays on standby, never deleted (Doc 3 Q6)', () => {
  const both = { classes: [cls('a', 1, '09:00', '10:00', 'A'), cls('b', 1, '09:00', '10:00', 'B'), cls('w', 2, '09:00', '10:00')] };
  const blocked = planBatch(both, [], ctx({ alternationBefore: true, alternation: false }));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errors[0].field, 'keepSet');
  assert.deepEqual(blocked.errors[0].counts, { A: 1, B: 1 });
  const ok = planBatch(both, [], ctx({ alternationBefore: true, alternation: false, keepSet: 'A' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.keepSet, 'A');
  assert.deepEqual(ok.writes, { create: [], update: [], delete: [] }); // nothing is rewritten or removed
  // No set entries left: nothing to keep.
  const none = planBatch({ classes: [cls('w', 2, '09:00', '10:00')] }, [], ctx({ alternationBefore: true, alternation: false, keepSet: 'B' }));
  assert.equal(none.keepSet, null);
});

test('while off, standby entries cannot be changed (only removed) and do not block new entries', () => {
  const sem = { classes: [cls('a', 1, '09:00', '10:00', 'A'), cls('b', 1, '11:00', '12:00', 'B')] };
  const base = ctx({ alternationBefore: false, keepSetBefore: 'A' });
  const edit = planBatch(sem, [{ op: 'update', type: 'class', id: 'b', data: { subject: 'S', room: 'R', dayOfWeek: 1, startTime: '13:00', endTime: '14:00', weekSet: 'B' } }], base);
  assert.equal(edit.ok, false);
  assert.match(edit.errors[0].message, /on standby \(Set B\)/);
  assert.equal(planBatch(sem, [{ op: 'delete', type: 'class', id: 'b' }], base).ok, true);
  // A new every-week class at the standby entry's time is fine while it is off...
  const add = [{ op: 'create', type: 'class', tempId: 'n', data: { subject: 'N', room: 'R', dayOfWeek: 1, startTime: '11:00', endTime: '12:00' } }];
  assert.equal(planBatch(sem, add, base).ok, true);
  // ...but it clashes with the kept set, which now applies every week.
  const clash = [{ op: 'create', type: 'class', tempId: 'n', data: { subject: 'N', room: 'R', dayOfWeek: 1, startTime: '09:30', endTime: '10:30' } }];
  assert.equal(planBatch(sem, clash, base).ok, false);
});

test('turning Set A / Set B back on checks the entries that come back from standby', () => {
  const sem = { classes: [cls('b', 1, '11:00', '12:00', 'B'), cls('n', 1, '11:00', '12:00')] }; // n was added while B was on standby
  const r = planBatch(sem, [], ctx({ alternationBefore: false, keepSetBefore: 'A', alternation: true }));
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /overlaps/);
});

test('"This week only" added hours: date window, current semester only, finished ones ignored (Doc 3 Q2)', () => {
  const once = (date, s = '09:00', e = '10:00') => ({ repeat: false, date, startTime: s, endTime: e });
  const win = { today: '2026-12-08', oneTimeWindow: { from: '2026-12-08', to: '2026-12-13' } };
  assert.equal(planBatch({}, [{ op: 'create', type: 'added', tempId: 'x', data: once('2026-12-12') }], ctx(win)).ok, true);
  assert.match(planBatch({}, [{ op: 'create', type: 'added', tempId: 'x', data: once('2026-12-15') }], ctx(win)).errors[0].message, /from 2026-12-08 to 2026-12-13/);
  assert.match(planBatch({}, [{ op: 'create', type: 'added', tempId: 'x', data: once('2026-12-12') }], ctx({ ...win, oneTimeWindow: null })).errors[0].message, /current semester/);
  // A finished one-time entry (Monday Dec 7) does not block a weekly entry at the same time.
  const old = { added: [{ _id: 'o', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-07' }] };
  assert.equal(planBatch(old, [{ op: 'create', type: 'added', tempId: 'w', data: { dayOfWeek: 1, startTime: '09:00', endTime: '10:00' } }], ctx(win)).ok, true);
  // Saturday weekly added hours are allowed (Doc 3 Q4).
  assert.equal(planBatch({}, [{ op: 'create', type: 'added', tempId: 's', data: { dayOfWeek: 6, startTime: '09:00', endTime: '10:00' } }], ctx(win)).ok, true);
});

test('removing one-time added hours with a request on its date is refused; another date is not affected', () => {
  const row = { _id: 'o', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', repeat: false, date: '2026-12-12' };
  const del = [{ op: 'delete', type: 'added', id: 'o' }];
  assert.equal(planBatch({ added: [row] }, del, ctx({ pending: [{ date: '2026-12-12', time: '09:00', duration: 60, set: null }] })).ok, false);
  assert.equal(planBatch({ added: [row] }, del, ctx({ pending: [{ date: '2026-12-19', time: '09:00', duration: 60, set: null }] })).ok, true);
});

test('consultation total is checked per set week when hours change', () => {
  const r = planBatch({ official: fourHours }, [
    { op: 'update', type: 'consultation', id: 'h2', data: { dayOfWeek: 2, startTime: '13:00', endTime: '15:00', weekSet: 'A' } },
  ], ctx({ alternationBefore: true }));
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /Set B weeks/);
});

test('consultation vs class conflict is caught; untouched old clashes do not block', () => {
  const current = { classes: [cls('c1', 1, '13:00', '14:00')], official: fourHours }; // old clash c1 / h1
  assert.equal(planBatch(current, [{ op: 'create', type: 'class', tempId: 'x', data: { subject: 'X', room: 'R', dayOfWeek: 4, startTime: '08:00', endTime: '09:00' } }], ctx()).ok, true);
  const r = planBatch(current, [{ op: 'update', type: 'class', id: 'c1', data: { subject: 'S', room: 'R', dayOfWeek: 2, startTime: '14:00', endTime: '15:00' } }], ctx());
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /consultation hours/);
});

test('approved appointments block a class only in weeks it takes place', () => {
  const apt = { date: '2026-12-07', time: '09:00', duration: 60, set: 'B' }; // a Monday in a B week
  const mk = (w) => [{ op: 'create', type: 'class', tempId: 't', data: { subject: 'S', room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: w } }];
  assert.equal(planBatch({}, mk('A'), ctx({ alternation: true, approved: [apt] })).ok, true);
  assert.equal(planBatch({}, mk('B'), ctx({ alternation: true, approved: [apt] })).ok, false);
  assert.equal(planBatch({}, mk('ALL'), ctx({ alternation: true, approved: [apt] })).ok, false);
});

test('added hours with upcoming requests cannot be removed; permissions per type', () => {
  const added = [hr('ad', 3, '08:00', '09:00')];
  const pending = [{ date: '2026-12-09', time: '08:00', duration: 60, set: null }];
  assert.equal(planBatch({ added }, [{ op: 'delete', type: 'added', id: 'ad' }], ctx({ pending })).ok, false);
  const r = planBatch({ added }, [{ op: 'delete', type: 'added', id: 'ad' }], ctx({ editableTypes: ['class'] }));
  assert.match(r.errors[0].message, /Only the faculty member/);
});

test('applyWrites undoes completed steps when a later step fails', async () => {
  const db = { class: new Map([['c1', { subject: 'Old' }], ['c2', { subject: 'Gone' }]]) };
  const store = {
    async insert(t, docs) { docs.forEach(d => db[t].set(d._id, d)); },
    async update(t, id, data) { db[t].set(id, { ...db[t].get(id), ...data }); },
    async remove(t, ids) { if (ids.includes('c2')) throw new Error('disk'); ids.forEach(i => db[t].delete(i)); },
    async restore(t, docs) { docs.forEach(d => db[t].set(d._id, d)); },
  };
  const writes = {
    create: [{ type: 'class', id: 'n1', data: { subject: 'New' } }],
    update: [{ type: 'class', id: 'c1', before: { subject: 'Old', room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }, data: { subject: 'Changed' } }],
    delete: [{ type: 'class', id: 'c2', before: { subject: 'Gone' } }],
  };
  await assert.rejects(applyWrites(store, writes), e => e.code === 'APPLY_FAILED');
  assert.equal(db.class.has('n1'), false);
  assert.equal(db.class.get('c1').subject, 'Old');
  assert.equal(db.class.has('c2'), true);
});

test('invertWrites puts a finished save back exactly (for a later semester failing in the same save)', async () => {
  const { invertWrites } = require('./scheduleBatch');
  const db = new Map([['c1', { _id: 'c1', subject: 'Old', room: 'R', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', weekSet: 'ALL' }], ['c2', { _id: 'c2', subject: 'Gone', room: 'R', dayOfWeek: 2, startTime: '09:00', endTime: '10:00', weekSet: 'ALL' }]]);
  const norm = () => JSON.stringify([...db.values()].map(d => Object.keys(d).sort().map(k => [k, d[k]])).sort());
  const snapshot = norm();
  const store = {
    async insert(_t, docs) { docs.forEach(d => db.set(String(d._id), { ...d })); },
    async update(_t, id, data) { db.set(id, { ...db.get(id), ...data }); },
    async remove(_t, ids) { ids.forEach(i => db.delete(String(i))); },
    async restore(_t, docs) { docs.forEach(d => db.set(String(d._id), { ...d })); },
  };
  const r = planBatch({ classes: [...db.values()] }, [
    { op: 'create', type: 'class', tempId: 't', data: { subject: 'New', room: 'R', dayOfWeek: 3, startTime: '09:00', endTime: '10:00' } },
    { op: 'update', type: 'class', id: 'c1', data: { subject: 'Changed', room: 'R', dayOfWeek: 1, startTime: '10:00', endTime: '11:00' } },
    { op: 'delete', type: 'class', id: 'c2' },
  ], ctx());
  await applyWrites(store, r.writes);
  assert.equal(db.size, 2);
  await applyWrites(store, invertWrites(r.writes));
  assert.equal(norm(), snapshot);
});
