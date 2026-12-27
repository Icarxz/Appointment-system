// CCIS Sync 17: the real reschedule routes over HTTP, with the database replaced by a small in-memory store.
// Invented names only. Run from backend/: JWT_SECRET=test-only node --test routes/reschedule.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const { makeTabSchedule } = require('../utils/scheduleSets');
const { manilaNow } = require('../utils/manilaTime');
const { addDays, dayOfWeekOf } = require('../utils/slots');

const FAC = '64b0000000000000000000f1', OTHER_FAC = '64b0000000000000000000f2';
const S1 = '64b0000000000000000000a1', S2 = '64b0000000000000000000a2', S3 = '64b0000000000000000000a3';
const people = {
  [FAC]: { _id: FAC, role: 'FACULTY', name: 'Prof Sample', accountStatus: 'ACTIVE' },
  [OTHER_FAC]: { _id: OTHER_FAC, role: 'FACULTY', name: 'Prof Other', accountStatus: 'ACTIVE' },
  [S1]: { _id: S1, role: 'STUDENT', name: 'Ana Sample', accountStatus: 'ACTIVE' },
  [S2]: { _id: S2, role: 'STUDENT', name: 'Ben Sample', accountStatus: 'ACTIVE' },
  [S3]: { _id: S3, role: 'STUDENT', name: 'Cy Sample', accountStatus: 'ACTIVE' },
};
const token = (id) => `Bearer ${jwt.sign({ userId: id, role: people[id].role }, process.env.JWT_SECRET)}`;

// A Wednesday at least 3 days ahead (inside the 4 weeks of open slots).
let D = addDays(manilaNow().dateStr, 3);
while (dayOfWeekOf(D) !== 3) D = addDays(D, 1);

// Wednesday: class 8:00-10:00 AM, consultation hours 1:00-5:00 PM; vacant 10:00 AM-1:00 PM.
const rows = {
  classes: [{ dayOfWeek: 3, startTime: '08:00', endTime: '10:00', subject: 'TEST 101' }],
  official: [{ dayOfWeek: 3, startTime: '13:00', endTime: '17:00' }],
  added: [],
};

// --- in-memory store: just the filters these routes use ---
const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
const same = (a, b) => (a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : String(a) === String(b));
const cmp = (a, b) => (a instanceof Date || b instanceof Date ? new Date(a).getTime() - new Date(b).getTime() : (a < b ? -1 : a > b ? 1 : 0));
function matches(doc, filter) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return cond.some(f => matches(doc, f));
    const v = get(doc, key);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !cond._bsontype && Object.keys(cond).some(k => k.startsWith('$'))) {
      return Object.entries(cond).every(([op, x]) => {
        if (op === '$in') return v !== undefined && x.some(y => same(v, y));
        if (op === '$ne') return v === undefined || !same(v, x);
        if (op === '$exists') return (v !== undefined) === x;
        if (v === undefined) return false;
        if (op === '$gte') return cmp(v, x) >= 0;
        if (op === '$gt') return cmp(v, x) > 0;
        if (op === '$lte') return cmp(v, x) <= 0;
        if (op === '$lt') return cmp(v, x) < 0;
        throw new Error(`op ${op}`);
      });
    }
    return v !== undefined && same(v, cond);
  });
}
function apply(doc, raw) {
  const update = clone(raw);
  for (const [k, v] of Object.entries(update.$set || {})) {
    if (k.includes('.')) { const [a, b] = k.split('.'); doc[a] = { ...(doc[a] || {}), [b]: v }; } else doc[k] = v;
  }
  for (const k of Object.keys(update.$unset || {})) delete doc[k];
}
let store = [];
// Copies keep ObjectIds as their hex text and Dates as Dates (structuredClone would lose an ObjectId's class).
const clone = (v) => (v instanceof Date ? new Date(v) : v && v._bsontype ? String(v) : Array.isArray(v) ? v.map(clone)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const Appointment = require('../models/Appointment');
Appointment.find = (f) => query(store.filter(d => matches(d, f)).map(clone));
Appointment.findOne = (f) => query((d => (d ? clone(d) : null))(store.find(d => matches(d, f))));
Appointment.findOneAndUpdate = async (f, u) => { const d = store.find(x => matches(x, f)); if (!d) return null; apply(d, u); return clone(d); };
Appointment.updateMany = async (f, u) => { const ds = store.filter(x => matches(x, f)); ds.forEach(d => apply(d, u)); return { modifiedCount: ds.length }; };
Appointment.countDocuments = async (f) => store.filter(d => matches(d, f)).length;

const User = require('../models/User');
User.findById = (id) => query(people[String(id)] || null);
User.findOne = (f) => query(Object.values(people).find(p => same(p._id, f._id)) || null);
require('../models/FacultyStatusEntry').find = () => query([]);
Object.assign(require('../utils/scheduleResolver'), {
  loadDatedSchedule: async () => makeTabSchedule({ log: [], defaultSetId: '', entries: rows }),
  entriesOn: async () => ({ ...rows }),
});
const history = [];
Object.assign(require('../utils/historyEvents'), { appendAppointmentHistory: async (apt, type, opts) => { history.push({ id: String(apt._id), type, ...opts.details }); } });
const sent = [];
Object.assign(require('../utils/notify'), {
  notify: async (to, n) => { sent.push({ to: String(to), ...n }); },
  resolveStudentId: async (apt) => apt.studentId,
});

const app = express().use(express.json()).use('/api/faculty', require('./faculty')).use('/api/faculty', require('./reschedule'));
const { lapseRescheduleOffers } = require('../jobs/rescheduleExpiry');
let server, base;
test.before(async () => { await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); }); base = `http://127.0.0.1:${server.address().port}/api/faculty`; });
test.after(() => server.close());

const call = async (who, method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', authorization: token(who) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const aptRow = (id, studentId, over = {}) => ({
  _id: id, facultyId: FAC, studentId, studentName: people[studentId].name, studentSection: 'BS TEST 1A',
  date: D, time: '14:00', duration: 60, reason: 'Thesis consultation', status: 'APPROVED', reminderSent: true, studentReminderSent: true, ...over,
});
const A1 = '64b0000000000000000000c1', A2 = '64b0000000000000000000c2', A3 = '64b0000000000000000000c3';
const doc = (id) => store.find(d => String(d._id) === id);
test.beforeEach(() => { store = []; sent.length = 0; history.length = 0; });

test('the faculty member is offered consultation, added and vacant times; never a class, the current time or the past', async () => {
  store = [aptRow(A1, S1)];
  const r = await call(FAC, 'GET', `/appointment/${A1}/reschedule/times`);
  assert.equal(r.status, 200);
  const onD = r.body.times.filter(t => t.date === D).map(t => t.time);
  assert.deepEqual(onD, ['10:00', '11:00', '12:00', '13:00', '15:00', '16:00']);
  assert.equal((await call(S1, 'GET', `/appointment/${A1}/reschedule/times`)).status, 409); // the student chooses only after declining
  assert.equal((await call(OTHER_FAC, 'GET', `/appointment/${A1}/reschedule/times`)).status, 404); // not theirs
});

test('offer: a reason and a listed time are required; the student is told with the approved words; the new time is held', async () => {
  store = [aptRow(A1, S1)];
  assert.equal((await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: ' ' })).status, 400);
  assert.equal((await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '09:00', reason: 'Emergency' })).status, 409); // a class
  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Emergency' })).status, 403);

  const r = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = doc(A1);
  assert.equal(a.date, D); assert.equal(a.time, '14:00'); assert.equal(a.status, 'APPROVED'); // nothing moves before the student answers
  assert.equal(a.reschedule.state, 'OPEN');
  assert.equal(new Date(a.reschedule.expiresAt).toISOString(), new Date(`${D}T13:00:00+08:00`).toISOString()); // 1 hour before 2:00 PM
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, S1);
  assert.match(sent[0].message, /^Prof Sample asked to move your consultation appointment on .+ from 2:00 PM to 4:00 PM\. Reason: Family emergency\. Please accept or decline by 1:00 PM\.$/);
  assert.deepEqual(history.map(h => [h.type, h.action, h.fromTime, h.toTime]), [['APPOINTMENT_RESCHEDULED', 'OFFERED', '14:00', '16:00']]);

  // held: students no longer see 4:00 PM, and a second offer waits for the answer
  const slots = await fetch(`${base}/slots/${FAC}`, { headers: { authorization: token(S2) } }).then(x => x.json());
  assert.ok(!slots.slots.some(s => s.date === D && s.start === '16:00'));
  assert.ok(slots.slots.some(s => s.date === D && s.start === '15:00'));
  assert.equal((await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '15:00', reason: 'Again' })).status, 409);
});

test('accept: the consultation moves (still approved), reminders start over, and the faculty member is told', async () => {
  store = [aptRow(A1, S1)];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  sent.length = 0;
  assert.equal((await call(S2, 'POST', `/appointment/${A1}/reschedule/accept`)).status, 404); // another student's
  const r = await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = doc(A1);
  assert.deepEqual([a.date, a.time, a.status, a.reschedule, a.reminderSent, a.studentReminderSent], [D, '16:00', 'APPROVED', undefined, false, false]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, FAC);
  assert.match(sent[0].message, /^Ana Sample accepted the new time\. The consultation appointment moved from .+ at 2:00 PM to .+ at 4:00 PM\.$/);
  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`)).status, 409); // nothing left to answer
});

test('accept is refused when the student has another request at the new time', async () => {
  store = [aptRow(A1, S1), aptRow(A2, S1, { facultyId: OTHER_FAC, time: '16:30', status: 'PENDING' })];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  const r = await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /another consultation appointment or request at the new time offered/);
  assert.equal(doc(A1).time, '14:00');
});

test('decline keeps the old time; the student then chooses an open consultation hour and it moves at once', async () => {
  store = [aptRow(A1, S1)];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '11:00', reason: 'A meeting' }); // vacant time
  sent.length = 0;
  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule/choose`, { date: D, time: '15:00' })).status, 409); // decline first
  const d = await call(S1, 'POST', `/appointment/${A1}/reschedule/decline`);
  assert.equal(d.status, 200);
  assert.deepEqual([doc(A1).time, doc(A1).reschedule.state], ['14:00', 'DECLINED']);
  assert.match(sent[0].message, /^Ana Sample declined the new time you offered \(.+ at 11:00 AM\)\. The consultation appointment stays on .+ at 2:00 PM until the student chooses another time or cancels\.$/);

  const t = await call(S1, 'GET', `/appointment/${A1}/reschedule/times`);
  assert.deepEqual(t.body.times.filter(x => x.date === D).map(x => x.time), ['13:00', '15:00', '16:00']); // consultation hours only
  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule/choose`, { date: D, time: '11:00' })).status, 409); // vacant: not for students
  sent.length = 0;
  const c = await call(S1, 'POST', `/appointment/${A1}/reschedule/choose`, { date: D, time: '15:00' });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.deepEqual([doc(A1).time, doc(A1).status, doc(A1).reschedule], ['15:00', 'APPROVED', undefined]);
  assert.match(sent[0].message, /^Ana Sample chose another time\. The consultation appointment moved from .+ at 2:00 PM to .+ at 3:00 PM\.$/);
  assert.deepEqual(history.map(h => h.action), ['OFFERED', 'DECLINED', 'CHOSEN']);
});

test('cancel after declining closes it as Offer declined; the faculty member is told', async () => {
  store = [aptRow(A1, S1)];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  await call(S1, 'POST', `/appointment/${A1}/reschedule/decline`);
  sent.length = 0;
  const r = await call(S1, 'POST', `/appointment/${A1}/reschedule/cancel`, {});
  assert.equal(r.status, 200);
  assert.deepEqual([doc(A1).status, doc(A1).cancelReason], ['OFFER DECLINED', 'The student declined the offered time and cancelled.']);
  assert.match(sent[0].message, /^Ana Sample declined the offered time and cancelled the consultation appointment on .+ at 2:00 PM\.$/);
  assert.equal(history.at(-1).toStatus, 'OFFER DECLINED');
});

test('a group: every student gets the offer and answers alone; those who accept are one group at the new time', async () => {
  store = [aptRow(A1, S1, { groupId: A1 }), aptRow(A2, S2, { groupId: A1 }), aptRow(A3, S3, { groupId: A1 })];
  const r = await call(FAC, 'POST', `/appointment/${A2}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(r.status, 200);
  assert.equal(r.body.students, 3);
  assert.deepEqual(sent.map(s => s.to).sort(), [S1, S2, S3].sort());
  const key = String(doc(A1).reschedule.key);
  assert.ok([A2, A3].every(id => String(doc(id).reschedule.key) === key));

  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`)).status, 200);
  assert.equal((await call(S2, 'POST', `/appointment/${A2}/reschedule/accept`)).status, 200); // the first one's move does not block it
  assert.equal((await call(S3, 'POST', `/appointment/${A3}/reschedule/decline`)).status, 200);
  assert.deepEqual([A1, A2].map(id => [doc(id).time, String(doc(id).groupId)]), [['16:00', key], ['16:00', key]]);
  assert.equal(doc(A3).time, '14:00'); // keeps the old time until they choose or cancel
  assert.ok(![A1, key].includes(String(doc(A3).groupId))); // the first student moved away: the old session got a new key
});

test('unanswered: the offer lapses, the consultation keeps its time, both are told; a late answer is refused', async () => {
  store = [aptRow(A1, S1)];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  doc(A1).reschedule.expiresAt = new Date(Date.now() - 1000);
  sent.length = 0;
  const late = await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`);
  assert.equal(late.status, 409);
  assert.equal(late.body.error, 'The time to answer has passed. Your consultation appointment stays at its old time.');
  assert.equal(await lapseRescheduleOffers(), 1);
  assert.deepEqual([doc(A1).time, doc(A1).status, doc(A1).reschedule], ['14:00', 'APPROVED', undefined]);
  assert.deepEqual(sent.map(s => s.to), [S1, FAC]);
  assert.match(sent[0].message, /^The new time Prof Sample offered \(.+ at 4:00 PM\) was not answered in time\. Your consultation appointment stays on .+ at 2:00 PM\.$/);
  assert.match(sent[1].message, /^Ana Sample did not answer the new time you offered \(.+ at 4:00 PM\) in time\./);
  assert.equal(await lapseRescheduleOffers(), 0); // safe to run again
  assert.equal(history.at(-1).action, 'LAPSED');
});

test('too late to offer: less than 1 hour before the start', async () => {
  const soon = new Date(Date.now() + 30 * 6e4 + 8 * 36e5).toISOString(); // 30 minutes from now, Manila clock
  store = [aptRow(A1, S1, { date: soon.slice(0, 10), time: soon.slice(11, 16) })];
  const r = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /^It is too late to offer this new time/);
});

test('review fixes: no request body; the 1-hour cancel cutoff; an expired offer not cleared yet; the out-of-office day', async () => {
  store = [aptRow(A1, S1)];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  await call(S1, 'POST', `/appointment/${A1}/reschedule/decline`);
  const bare = await fetch(`${base}/appointment/${A1}/reschedule/cancel`, { method: 'POST', headers: { authorization: token(S1) } });
  assert.equal(bare.status, 200); // no body: the default reason is used
  assert.equal(doc(A1).cancelReason, 'The student declined the offered time and cancelled.');

  const soon = new Date(Date.now() + 40 * 6e4 + 8 * 36e5).toISOString(); // starts in 40 minutes
  store = [aptRow(A2, S1, { date: soon.slice(0, 10), time: soon.slice(11, 16), reschedule: { state: 'DECLINED', key: A3, date: D, time: '16:00', duration: 60 } })];
  const late = await call(S1, 'POST', `/appointment/${A2}/reschedule/cancel`, {});
  assert.equal(late.status, 409);
  assert.equal(late.body.error, 'Approved appointments can only be cancelled up to 1 hour before the scheduled time.');
  assert.equal((await call(S1, 'POST', `/appointment/${A2}/reschedule/choose`, { date: D, time: '15:00' })).status, 409);

  store = [aptRow(A1, S1, { reschedule: { state: 'OPEN', key: A3, date: D, time: '16:00', duration: 60, expiresAt: new Date(Date.now() - 1000) } })];
  const again = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '15:00', reason: 'Another emergency' });
  assert.equal(again.status, 200, JSON.stringify(again.body)); // the lapse job has not run yet: no false "updated by someone else"
  assert.equal(doc(A1).reschedule.time, '15:00');

  people[FAC].flaggedDate = D;
  try {
    const accept = await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`);
    assert.equal(accept.status, 409);
    assert.equal(doc(A1).time, '14:00');
  } finally { delete people[FAC].flaggedDate; }
});

test('review fixes: the student needs at least 1 hour to answer; the consultation does not block times around itself', async () => {
  // starts in 130 minutes: the answer would be due in 70 minutes, so an offer is still possible
  const t = new Date(Date.now() + 130 * 6e4 + 8 * 36e5).toISOString();
  store = [aptRow(A1, S1, { date: t.slice(0, 10), time: t.slice(11, 16) })];
  const ok = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // starts in 110 minutes: due in 50 minutes, too little
  const u = new Date(Date.now() + 110 * 6e4 + 8 * 36e5).toISOString();
  store = [aptRow(A1, S1, { date: u.slice(0, 10), time: u.slice(11, 16) })];
  const r = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /less than 1 hour to answer/);

  // a 2-hour consultation at 1:00-3:00 PM may move one hour later, to 2:00-4:00 PM (it overlaps only itself)
  store = [aptRow(A1, S1, { time: '13:00', duration: 120 })];
  const times = await call(FAC, 'GET', `/appointment/${A1}/reschedule/times`);
  assert.ok(times.body.times.some(x => x.date === D && x.time === '14:00'), JSON.stringify(times.body.times.filter(x => x.date === D)));
  assert.equal(times.body.duration, 120);
});

test('a student still waiting to join the group session is told; the request stays at the old time', async () => {
  store = [aptRow(A1, S1, { groupId: A1 }), aptRow(A2, S2, { groupId: A1, status: 'PENDING' }), aptRow(A3, S3, { status: 'PENDING' })];
  const r = await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.students, 1); // only the approved student gets the offer
  assert.deepEqual(sent.map(s => [s.to, s.title]), [[S1, 'New time offered'], [S2, 'Group session: new time offered']]); // not S3: another request
  assert.match(sent[1].message, /^Prof Sample offered the students of the group session on .+ at 2:00 PM a new time \(.+ at 4:00 PM\)\. Your request to join is still for .+ at 2:00 PM\.$/);
  assert.equal(String(sent[1].appointmentId), A2);
  assert.equal(doc(A2).time, '14:00');
  assert.equal(doc(A2).reschedule, undefined);

  sent.length = 0; // a consultation that is not a group session: nobody else is told
  store = [aptRow(A1, S1), aptRow(A3, S3, { status: 'PENDING' })];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.deepEqual(sent.map(s => s.to), [S1]);
});

test('review fixes: when the first student of a group moves, the others at the old time get a new group key', async () => {
  store = [aptRow(A1, S1, { groupId: A1 }), aptRow(A2, S2, { groupId: A1 })];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  assert.equal((await call(S1, 'POST', `/appointment/${A1}/reschedule/accept`)).status, 200);
  assert.notEqual(String(doc(A2).groupId), A1); // no longer the moved appointment's _id
  assert.equal(doc(A2).time, '14:00');
  assert.equal(doc(A2).reschedule.state, 'OPEN'); // still has the offer to answer
  assert.equal((await call(S2, 'POST', `/appointment/${A2}/reschedule/accept`)).status, 200);
  assert.equal(String(doc(A2).groupId), String(doc(A1).groupId)); // together again at the new time
});

test('the details of a group student who declined tell the faculty member that another offer is still open', async () => {
  store = [aptRow(A1, S1, { groupId: A1 }), aptRow(A2, S2, { groupId: A1 })];
  await call(FAC, 'POST', `/appointment/${A1}/reschedule`, { date: D, time: '16:00', reason: 'Family emergency' });
  await call(S1, 'POST', `/appointment/${A1}/reschedule/decline`);
  Appointment.findById = (id) => { const d = store.find(x => String(x._id) === String(id)); const v = d && { ...clone(d), facultyId: { _id: d.facultyId, name: 'Prof Sample' } }; const q = query(v); q.populate = () => q; return q; };
  require('../models/HistoryEvent').findOne = () => { const q = query(null); q.populate = () => q; return q; };
  const r = await call(FAC, 'GET', `/appointment/${A1}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reschedule.state, 'DECLINED');
  assert.deepEqual([r.body.groupOffer.date, r.body.groupOffer.time], [D, '16:00']);
  const s = await call(S1, 'GET', `/appointment/${A1}`);
  assert.equal(s.body.groupOffer, undefined); // only for the faculty member
});
