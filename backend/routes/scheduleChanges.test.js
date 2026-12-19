// "What changed" and "Effective from" (comment 4): a saved schedule and an import record the list, and the import check
// shows it before anything is saved. The real routes run over HTTP; only the database calls are replaced.
// Run from backend/: node --test routes/scheduleChanges.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const { manilaNow } = require('../utils/manilaTime');
const { addDays } = require('../utils/slots');

const FACULTY = '64b000000000000000000002', ADMIN = '64b000000000000000000001';
const NEW = '64b0000000000000000000a9', ONE = '64b0000000000000000000a1', TWO = '64b0000000000000000000a2';
const today = manilaNow().dateStr;
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, limit: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const copy = (v) => JSON.parse(JSON.stringify(v));

let rows, events, notices, imports, log, appointments, made, removed, bumped, failInsert;
let sets; const SETS = [{ _id: ONE, name: 'Schedule 1', slot: 1, version: 3 }, { _id: TWO, name: 'Finals', slot: 2, version: 0 }];
const User = require('../models/User');
const people = { [FACULTY]: { _id: FACULTY, name: 'Maria Santos', role: 'FACULTY', googleSub: 'g', accountStatus: 'ACTIVE' }, [ADMIN]: { _id: ADMIN, name: 'Admin', role: 'ADMIN', accountStatus: 'ACTIVE' } };
User.findById = (id) => query(copy(people[String(id)] || null));
User.findOne = (f) => query(String(f._id) === FACULTY ? copy(people[FACULTY]) : null);
User.find = () => query([]); // no other accounts, so no class clashes (Doc 11; tested in scheduleConflicts.test.js)
require('../models/Appointment').find = () => query(copy(appointments));
const ScheduleSet = require('../models/ScheduleSet');
ScheduleSet.findOne = (f) => query(copy(sets.find((s) => s._id === String(f._id)) || null));
ScheduleSet.find = () => query(copy(sets));
ScheduleSet.findOneAndUpdate = (f) => query({ ...copy(sets.find((s) => s._id === String(f._id))), version: 4 });
ScheduleSet.create = async (doc) => { const s = { ...doc, _id: NEW }; made.push(s); sets.push({ _id: NEW, name: doc.name, slot: doc.slot, version: 0 }); return s; };
ScheduleSet.deleteOne = async (f) => { removed.push(String(f._id)); sets = sets.filter((s) => s._id !== String(f._id)); };
ScheduleSet.updateOne = async (f, u) => { bumped.push([String(f._id), u]); };
const stub = (name, kind) => {
  const Model = require(`../models/${name}`);
  // An import's store asks for one tab's rows ($or on the tab); the editor loads them all.
  Model.find = (f) => query(copy(rows[kind].filter((r) => !JSON.stringify(f).includes('scheduleSetId') || JSON.stringify(f).includes(r.scheduleSetId))));
  Model.insertMany = async (docs) => { if (failInsert) throw new Error('no space'); return docs; };
  Model.updateOne = async () => ({});
  Model.deleteMany = async () => ({});
};
stub('Schedule', 'classes'); stub('ConsultationHours', 'official'); stub('AddedConsultationHours', 'added');
const setStore = require('../utils/scheduleSetStore');
setStore.ensureScheduleSets = async () => ({ sets: copy(sets), state: log[0].mode === 'SINGLE' ? { activeSetId: ONE } : { alternate: { enabled: true, setAId: ONE, setBId: TWO, anchorWeekStart: log[0].anchorWeekStart } } });
setStore.loadTabContexts = async () => new Map([[FACULTY, { log, defaultSetId: ONE }]]);
require('../utils/scheduleSnapshotStore').appendScheduleEvent = async (e) => { events.push(copy(e)); };
require('../utils/historyEvents').appendHistoryEvent = async (e) => { events.push(copy(e)); };
require('../utils/notify').notify = async (who, n) => { notices.push(n); };
const resolver = require('../utils/scheduleResolver');
resolver.importSemesterFor = async () => null;
resolver.touchSemester = async () => {};
resolver.loadDatedSchedule = async () => require('../utils/scheduleSets').makeTabSchedule({ log, defaultSetId: ONE });
const ScheduleImport = require('../models/ScheduleImport');
ScheduleImport.create = async (doc) => { const saved = { ...doc, _id: '64b0000000000000000000f1' }; imports.push(saved); return saved; };
ScheduleImport.updateMany = async () => ({});

const app = express().use(express.json()).use('/api/faculty', require('./scheduleSets')).use('/api/schedule-import', require('./scheduleImport'));
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api`; });
test.after(() => server.close());
test.beforeEach(() => {
  events = []; notices = []; imports = []; appointments = []; made = []; removed = []; bumped = []; failInsert = false; sets = copy(SETS);
  log = [{ mode: 'SINGLE', setIds: [ONE], from: '2026-01-01', to: null }];
  rows = {
    classes: [{ _id: 'c1', scheduleSetId: ONE, dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' }],
    official: [{ _id: 'h1', scheduleSetId: ONE, dayOfWeek: 2, startTime: '13:00', endTime: '17:00' }],
    added: [],
  };
});
const post = async (path, body, user = FACULTY) => {
  const token = jwt.sign({ userId: user, role: people[user].role }, process.env.JWT_SECRET);
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const move = { op: 'update', type: 'class', id: 'c1', data: { dayOfWeek: 3, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' } };
const MOVED = { kind: 'changed', type: 'class', before: { dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' }, after: { dayOfWeek: 3, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' } };

test('a save in the schedule in use records what changed, effective today', async () => {
  const r = await post(`/faculty/schedule-sets/${ONE}/batch`, { baseVersion: 3, ops: [move] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].details.scheduleChanges, [MOVED]);
  assert.equal(events[0].details.effectiveFrom, today);
});

test('a save in a schedule on standby has no date yet', async () => {
  const r = await post(`/faculty/schedule-sets/${TWO}/batch`, { baseVersion: 0, ops: [{ op: 'create', type: 'class', tempId: 't1', data: MOVED.after }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(events[0].details.effectiveFrom, null);
  assert.deepEqual(events[0].details.scheduleChanges, [{ kind: 'added', type: 'class', after: MOVED.after }]);
});

test('with Alternate weekly on, the other schedule takes effect next Monday', async () => {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, dow === 0 ? -6 : 1 - dow);
  log = [{ mode: 'ALTERNATE', setIds: [ONE, TWO], anchorWeekStart: monday, from: '2026-01-01', to: null }];
  // The save of a schedule in use needs the 4 hours only when consultation hours change, so a class alone is enough here.
  const r = await post(`/faculty/schedule-sets/${TWO}/batch`, { baseVersion: 0, ops: [{ op: 'create', type: 'class', tempId: 't1', data: MOVED.after }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(events[0].details.effectiveFrom, addDays(monday, 7));
});

test('when the Admin saves, the faculty member is told from when', async () => {
  const r = await post(`/faculty/schedule-sets/${ONE}/batch`, { facultyId: FACULTY, baseVersion: 3, ops: [move] }, ADMIN);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(notices[0].message, /^0 added, 1 changed, 0 removed in Schedule 1\. Effective from [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/);
});

const sheet = {
  facultyId: FACULTY, identityConfirmed: true, metadata: {}, workload: {},
  classes: [{ id: 'a', dayOfWeek: 3, startTime: '08:00', endTime: '09:00', subject: 'CS 101', section: '', room: 'R1' }],
  consultationHours: [{ id: 'b', dayOfWeek: 2, startTime: '13:00', endTime: '17:00' }],
};

test('checking an import lists what it would change, and saves nothing', async () => {
  const r = await post('/schedule-import/validate', sheet);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.changes, [MOVED]);
  assert.deepEqual([events, imports], [[], []]);
});

test('an import applied now records the list, effective today, even when the date on the form has passed', async () => {
  const { data } = await post('/schedule-import/validate', sheet);
  const r = await post('/schedule-import/confirm', { ...sheet, effectivityDate: addDays(today, -30), scheduleFingerprint: data.scheduleFingerprint });
  assert.equal(r.data.status, 'ACTIVE', JSON.stringify(r.data));
  assert.deepEqual(events[0].details.scheduleChanges, [MOVED]);
  assert.equal(events[0].details.effectiveFrom, today);
});

test('an import for a later date records the list with that date', async () => {
  const later = addDays(today, 20);
  const r = await post('/schedule-import/confirm', { ...sheet, effectivityDate: later });
  assert.equal(r.data.status, 'SCHEDULED', JSON.stringify(r.data));
  assert.equal(events[0].eventType, 'SCHEDULE_IMPORT_STAGED');
  assert.deepEqual(events[0].details.scheduleChanges, [MOVED]);
  assert.equal(events[0].details.effectiveFrom, later);
});

test('an import into a schedule on standby has no date yet', async () => {
  const { data } = await post('/schedule-import/validate', { ...sheet, scheduleSetId: TWO });
  assert.equal(data.changes.every((c) => c.kind === 'added'), true);
  const r = await post('/schedule-import/confirm', { ...sheet, scheduleSetId: TWO, effectivityDate: today, scheduleFingerprint: data.scheduleFingerprint });
  assert.equal(r.data.status, 'ACTIVE', JSON.stringify(r.data));
  assert.equal(events[0].details.effectiveFrom, null);
});

test('undoing an import records the list the other way', async () => {
  ScheduleImport.findById = async () => ({ _id: 'f1', facultyId: FACULTY, status: 'ACTIVE', scheduleSetId: ONE, semesterKey: 'x', effectivityDate: today, classes: rows.classes, consultationHours: rows.official, previousSnapshot: { classes: [MOVED.after], hours: rows.official } });
  ScheduleImport.updateOne = async () => ({});
  ScheduleSet.exists = async () => true;
  const r = await post('/schedule-import/64b0000000000000000000f1/rollback', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(events[0].details.scheduleChanges, [MOVED]);
  assert.equal(events[0].details.effectiveFrom, today);
});

// ---- Doc 8 (Dec 15, 2026): a PDF can become a new schedule ("Add schedule" > Import from PDF) ----
const nextClassDay = (() => { let d = addDays(today, 1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 3) d = addDays(d, 1); return d; })(); // a coming Wednesday, the day of the imported class
const booked = (status) => ({ _id: `ap-${status}`, date: nextClassDay, time: '08:00', duration: 60, status, studentName: 'Ana Cruz' });

test('checking a PDF for a new schedule creates nothing and is not blocked by appointments', async () => {
  appointments = [booked('APPROVED'), booked('PENDING')];
  const r = await post('/schedule-import/validate', { ...sheet, newSchedule: { name: 'Second Semester 2025-2026' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true, JSON.stringify(r.data.errors));
  assert.equal(r.data.scheduleName, 'Second Semester 2025-2026');
  assert.deepEqual(r.data.changes.map((c) => c.kind), ['added', 'added']); // nothing to compare with
  assert.deepEqual([made, events, imports], [[], [], []]);
});

test('confirming creates the schedule, on standby, whatever date is on the form', async () => {
  const r = await post('/schedule-import/confirm', { ...sheet, newSchedule: { name: '  Second   Semester 2025-2026 ' }, effectivityDate: addDays(today, 40) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.status, r.data.scheduleSetId, r.data.scheduleName], ['ACTIVE', NEW, 'Second Semester 2025-2026']);
  assert.deepEqual(made.map((s) => [s.name, s.nameKey, s.slot]), [['Second Semester 2025-2026', 'second semester 2025-2026', 3]]);
  assert.deepEqual(imports.map((i) => [i.status, String(i.scheduleSetId)]), [['ACTIVE', NEW]]);
  assert.deepEqual(events.map((e) => e.eventType), ['SCHEDULE_TAB_ADDED', 'SCHEDULE_IMPORT_ACTIVATED']);
  assert.equal(events[0].details.fromPdf, true);
  assert.equal(events[1].details.effectiveFrom, null); // on standby until Set active
  assert.equal(imports[0].effectivityDate, today); // Doc 8 Part C: the date is set at Set active, not taken from the form
  assert.deepEqual(notices, []); // the owner did it
});

test('without a name, or without a date on the form, it is still created', async () => {
  const r = await post('/schedule-import/confirm', { ...sheet, newSchedule: {} });
  assert.deepEqual([r.status, r.data.scheduleName], [200, 'Schedule 3'], JSON.stringify(r.data));
  assert.equal(imports[0].effectivityDate, today);
});

test('when the Admin does it, the faculty member is told once', async () => {
  const r = await post('/schedule-import/confirm', { ...sheet, newSchedule: { name: 'From the Admin' } }, ADMIN);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(notices.map((n) => n.message), ['The Admin added the schedule From the Admin from a schedule PDF.']);
});

test('a taken name and a fifth schedule are refused, at the check and at the confirm, and nothing is created', async () => {
  const taken = { ...sheet, newSchedule: { name: 'finals' } };
  assert.deepEqual((await post('/schedule-import/validate', taken)).data.errors.map((e) => e.code), ['NEW_SCHEDULE_NAME']);
  assert.equal((await post('/schedule-import/confirm', taken)).status, 400);
  sets.push({ _id: 'x3', name: 'C', slot: 3 }, { _id: 'x4', name: 'D', slot: 4 });
  const fifth = { ...sheet, newSchedule: { name: 'E' } };
  assert.deepEqual((await post('/schedule-import/validate', fifth)).data.errors.map((e) => e.code), ['NEW_SCHEDULE_LIMIT']);
  assert.equal((await post('/schedule-import/confirm', fifth)).status, 400);
  assert.deepEqual([made, imports, events], [[], [], []]);
});

test('a schedule that still has problems, or cannot be saved, leaves no new schedule behind', async () => {
  const bad = await post('/schedule-import/confirm', { ...sheet, consultationHours: [], newSchedule: { name: 'Bad' } });
  assert.equal(bad.status, 422);
  assert.deepEqual(made, []);
  failInsert = true;
  const failed = await post('/schedule-import/confirm', { ...sheet, newSchedule: { name: 'Unlucky' } });
  assert.equal(failed.status, 500);
  assert.deepEqual(removed, [NEW]);
  assert.ok(!events.some((e) => e.eventType === 'SCHEDULE_TAB_ADDED'));
});

test('importing into the schedule in use lists the appointments it would clash with', async () => {
  appointments = [booked('APPROVED'), booked('PENDING'), { ...booked('APPROVED'), _id: 'free', time: '10:00' }];
  const r = await post('/schedule-import/validate', { ...sheet, scheduleSetId: ONE });
  assert.equal(r.data.ok, false);
  assert.deepEqual(r.data.clashes.map((a) => [a._id, a.status, a.studentName]), [['ap-APPROVED', 'APPROVED', 'Ana Cruz'], ['ap-PENDING', 'PENDING', 'Ana Cruz']]);
  const standby = await post('/schedule-import/validate', { ...sheet, scheduleSetId: TWO });
  assert.deepEqual([standby.data.ok, standby.data.clashes], [true, []]);
});

test('an import marks the schedule as changed, so an editor opened before it cannot save over it', async () => {
  const { data } = await post('/schedule-import/validate', { ...sheet, scheduleSetId: TWO });
  await post('/schedule-import/confirm', { ...sheet, scheduleSetId: TWO, effectivityDate: today, scheduleFingerprint: data.scheduleFingerprint });
  assert.deepEqual(bumped, [[TWO, { $inc: { version: 1 } }]]);
});

test('an import that made a new schedule cannot be undone into an empty schedule', async () => {
  await post('/schedule-import/confirm', { ...sheet, newSchedule: { name: 'From the PDF' } });
  assert.equal(imports[0].newSchedule, true);
  ScheduleImport.findById = async () => ({ ...imports[0], facultyId: FACULTY });
  const r = await post('/schedule-import/64b0000000000000000000f1/rollback', {});
  assert.equal(r.status, 409);
  assert.match(r.data.error, /made a new schedule/);
  assert.deepEqual(events.map(e => e.eventType), ['SCHEDULE_TAB_ADDED', 'SCHEDULE_IMPORT_ACTIVATED']);
});

// ---- Doc 8 Part C (owner, Dec 15, 2026: option 1): the date is set at "Set active"; an import from Edit Schedule asks for none ----
test('an import into a schedule without a date is applied today', async () => {
  const { data } = await post('/schedule-import/validate', { ...sheet, scheduleSetId: TWO });
  const r = await post('/schedule-import/confirm', { ...sheet, scheduleSetId: TWO, scheduleFingerprint: data.scheduleFingerprint });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.status, r.data.effectivityDate, imports[0].effectivityDate], ['ACTIVE', today, today]);
});

test('a date that is given is still checked (several PDFs at once keep the date of each form)', async () => {
  const r = await post('/schedule-import/confirm', { ...sheet, scheduleSetId: TWO, effectivityDate: 'next week' });
  assert.equal(r.status, 400);
});
