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
