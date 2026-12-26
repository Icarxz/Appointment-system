import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPicks, groupMates, matchLine } from './groupMates.ts';

const apt = (_id, over = {}) => ({ _id, status: 'APPROVED', groupId: 'g1', studentName: `Student ${_id}`, ...over });

test('the others in a group session, with who still waits; cancelled and rejected students are out', () => {
  const me = apt('1');
  const all = [me, apt('2'), apt('3', { status: 'PENDING' }), apt('4', { status: 'CANCELLED BY STUDENT' }), apt('5', { status: 'REJECTED' }), apt('6', { groupId: 'g2' }), apt('7', { groupId: undefined })];
  assert.deepEqual(groupMates(me, all), ['Student 2', 'Student 3 (pending)']);
  assert.deepEqual(groupMates(all[3], all), []); // left the group
  assert.deepEqual(groupMates(apt('7', { groupId: undefined }), all), []);
});

test('the first choice is this student, then those who asked first, up to the places left', () => {
  assert.deepEqual(defaultPicks('a', ['b', 'c', 'd'], 3), ['a', 'b', 'c']);
  assert.deepEqual(defaultPicks('a', ['b'], 1), ['a']);
});

test('the line under a request says what can be done', () => {
  assert.equal(matchLine({ groupIds: [], pendingIds: ['b'], seatsLeft: 3 }), '1 other student requested the same date, time and Purpose.');
  assert.equal(matchLine({ groupIds: [], pendingIds: ['b', 'c'], seatsLeft: 3 }), '2 other students requested the same date, time and Purpose.');
  assert.equal(matchLine({ groupIds: ['x'], pendingIds: ['b'], seatsLeft: 2 }), 'You already approved this date, time and Purpose for 1 student. 2 spots are left.');
  assert.equal(matchLine({ groupIds: ['x', 'y'], pendingIds: [], seatsLeft: 1 }), 'You already approved this date, time and Purpose for 2 students. 1 spot is left.');
});

test('CCIS Sync 17: a student who declined the new time and cancelled has left the group', () => {
  const me = apt('1');
  assert.deepEqual(groupMates(me, [me, apt('2', { status: 'OFFER DECLINED' }), apt('3')]), ['Student 3']);
  assert.deepEqual(groupMates(apt('2', { status: 'OFFER DECLINED' }), [me]), []);
});
