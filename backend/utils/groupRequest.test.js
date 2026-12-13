const test = require('node:test');
const assert = require('node:assert/strict');
const { canJoin, joinOffers, starterOf, isGroupable } = require('./groupRequest');

const m = (o) => ({ facultyId: 'F1', date: '2026-12-02', time: '10:00', duration: 60, reason: 'OJT', status: 'APPROVED', groupId: 'G1', createdAt: '2026-11-29T01:00:00Z', ...o });
const want = (o) => ({ facultyId: 'F1', date: '2026-12-02', time: '10:00', reason: 'ojt.', ...o });

test('others never groups', () => { assert.equal(isGroupable('Others'), false); assert.equal(canJoin([m()], want({ reason: 'Others' })).code, 'NOT_GROUPABLE'); });
test('join needs the starter approved first', () => assert.equal(canJoin([m({ status: 'PENDING' })], want()).code, 'NOT_APPROVED_YET'));
test('same faculty, date, time, purpose can join', () => assert.equal(canJoin([m()], want()).ok, true));
test('different time or purpose cannot', () => {
  assert.equal(canJoin([m()], want({ time: '11:00' })).code, 'MISMATCH');
  assert.equal(canJoin([m()], want({ reason: 'Thesis' })).code, 'MISMATCH');
});
test('cap of 3 counts pending and approved, not cancelled', () => {
  const three = [m(), m({ status: 'PENDING' }), m({ status: 'APPROVED' })];
  assert.equal(canJoin(three, want()).code, 'FULL');
  assert.equal(canJoin([m(), m({ status: 'PENDING' }), m({ status: 'CANCELLED BY STUDENT' })], want()).ok, true);
});
test('starter leaving: earliest approved member takes over', () => {
  const ms = [m({ status: 'CANCELLED BY STUDENT', createdAt: '2026-11-29T01:00:00Z' }), m({ _id: 'B', createdAt: '2026-11-29T03:00:00Z' }), m({ _id: 'C', createdAt: '2026-11-29T02:00:00Z' })];
  assert.equal(starterOf(ms)._id, 'C');
});
test('offers: other time, seats left, no names, not for Others', () => {
  const offers = joinOffers([m(), m()], want({ time: '14:00' }));
  assert.deepEqual(offers, [{ groupId: 'G1', time: '10:00', duration: 60, seatsLeft: 1 }]);
  assert.deepEqual(joinOffers([m()], want({ time: '10:00' })), []);
  assert.deepEqual(joinOffers([m()], want({ time: '14:00', reason: 'Others' })), []);
  assert.deepEqual(joinOffers([m(), m(), m()], want({ time: '14:00' })), []);
});

// Approving matching requests together (owner decision, Dec 12, 2026)
const { groupOptionsFor, planGroup } = require('./groupRequest');
const req = (_id, over = {}) => ({ _id, facultyId: 'f1', studentId: `s-${_id}`, date: '2026-12-14', time: '10:00', duration: 60, reason: 'Thesis Consultation', status: 'PENDING', createdAt: `2026-12-10T0${_id.slice(-1)}:00:00Z`, ...over });

test('a waiting request lists the other waiting requests with the same date, time and Purpose, oldest first', () => {
  const a = req('a1');
  const all = [req('a3'), a, req('a2', { reason: 'thesis  consultation.' }), req('a4', { time: '11:00' }), req('a5', { date: '2026-12-15' }), req('a6', { reason: 'Grades' }), req('a7', { status: 'REJECTED' })];
  assert.deepEqual(groupOptionsFor(a, all), { groupIds: [], pendingIds: ['a2', 'a3'], seatsLeft: 3 });
});

test('a waiting request lists the approved session it can be added to, with the seats left', () => {
  const a = req('a1');
  const all = [a, req('b1', { status: 'APPROVED', groupId: 'b1' }), req('b2', { groupId: 'b1' })]; // b2 asked to join and holds a seat
  assert.deepEqual(groupOptionsFor(a, all), { groupIds: ['b1', 'b2'], pendingIds: [], seatsLeft: 1 });
  assert.equal(groupOptionsFor(a, [...all, req('b3', { groupId: 'b1' })]), null); // full
  // a request without a group id that was approved alone is a session of one
  assert.deepEqual(groupOptionsFor(a, [a, req('b1', { status: 'APPROVED' })]), { groupIds: ['b1'], pendingIds: [], seatsLeft: 2 });
});

test('nothing to group: no match, "Others", already in that session, or already answered', () => {
  const a = req('a1');
  assert.equal(groupOptionsFor(a, [a]), null);
  const other = req('a1', { reason: 'Others' });
  assert.equal(groupOptionsFor(other, [other, req('a2', { reason: 'Others' })]), null);
  const joined = req('a1', { groupId: 'b1' });
  assert.equal(groupOptionsFor(joined, [joined, req('b1', { status: 'APPROVED', groupId: 'b1' })]), null);
  const done = req('a1', { status: 'APPROVED' });
  assert.equal(groupOptionsFor(done, [done, req('a2')]), null);
});

test('planGroup: two or three matching requests start a group under the oldest one', () => {
  const [a, b, c, d] = ['a1', 'a2', 'a3', 'a4'].map((id) => req(id));
  assert.deepEqual(planGroup([b, a], [a, b, c, d]), { ok: true, key: 'a1', starter: null });
  assert.equal(planGroup([a, b, c], [a, b, c, d]).ok, true);
  assert.equal(planGroup([a, b, c, d], [a, b, c, d]).code, 'FULL');
  assert.equal(planGroup([a], [a, b]).code, 'TOO_FEW');
  assert.equal(planGroup([], [a, b]).code, 'TOO_FEW');
});

test('planGroup: requests join the approved session of the same time and Purpose while there are seats', () => {
  const b1 = req('b1', { status: 'APPROVED', groupId: 'b1' });
  const [a, b, c] = ['a1', 'a2', 'a3'].map((id) => req(id));
  const plan = planGroup([a], [a, b1]);
  assert.deepEqual([plan.ok, plan.key, plan.starter._id], [true, 'b1', 'b1']);
  assert.equal(planGroup([a, b], [a, b, b1]).ok, true);
  assert.equal(planGroup([a, b, c], [a, b, c, b1]).code, 'FULL');
});

test('planGroup: refuses requests that do not match or were already answered', () => {
  const a = req('a1');
  for (const over of [{ time: '11:00' }, { date: '2026-12-15' }, { reason: 'Grades' }, { facultyId: 'f2' }]) {
    const b = req('a2', over);
    assert.equal(planGroup([a, b], [a, b]).code, 'MISMATCH');
  }
  const o = [req('a1', { reason: 'Others' }), req('a2', { reason: 'Others' })];
  assert.equal(planGroup(o, o).code, 'MISMATCH');
  const gone = req('a2', { status: 'CANCELLED BY STUDENT' });
  assert.equal(planGroup([a, gone], [a]).code, 'CHANGED');
});
