const test = require('node:test');
const assert = require('node:assert');
const { groupChangeNotices } = require('./groupNotice');

const m = (_id, status) => ({ _id, status, studentName: `Student ${_id}` });
const WHEN = 'Dec 9, 2026 at 3:30 PM';

test('a joiner approved: the other approved members are told, with the spots left', () => {
  const members = [m('A', 'APPROVED'), m('B', 'APPROVED')];
  const out = groupChangeNotices('JOINED', members, { _id: 'B' }, WHEN);
  assert.deepStrictEqual(out.map(n => n.appointment._id), ['A']);
  assert.strictEqual(out[0].title, 'Group consultation updated');
  assert.strictEqual(out[0].message, 'One more student joined your group consultation on Dec 9, 2026 at 3:30 PM. 1 spot left.');
});

test('the third student fills the group', () => {
  const members = [m('A', 'APPROVED'), m('B', 'APPROVED'), m('C', 'APPROVED')];
  const out = groupChangeNotices('JOINED', members, { _id: 'C' }, WHEN);
  assert.deepStrictEqual(out.map(n => n.appointment._id), ['A', 'B']);
  assert.match(out[0].message, /The group is now full\.$/);
});

test('a member leaves: remaining approved members are told; pending joiners and the leaver are not', () => {
  const members = [m('A', 'CANCELLED BY STUDENT'), m('B', 'APPROVED'), m('C', 'PENDING')];
  const out = groupChangeNotices('LEFT', members, { _id: 'A' }, WHEN);
  assert.deepStrictEqual(out.map(n => n.appointment._id), ['B']);
  // B and the pending C still hold seats: 3 - 2 = 1
  assert.strictEqual(out[0].message, 'One student left your group consultation on Dec 9, 2026 at 3:30 PM. 1 spot left.');
});

test('two spots left after a leave', () => {
  const out = groupChangeNotices('LEFT', [m('A', 'APPROVED'), m('B', 'CANCELLED BY FACULTY')], { _id: 'B' }, WHEN);
  assert.match(out[0].message, /2 spots left\.$/);
});

test('nobody to tell, and unknown kinds send nothing; names never appear', () => {
  assert.deepStrictEqual(groupChangeNotices('LEFT', [m('A', 'CANCELLED BY STUDENT')], { _id: 'A' }, WHEN), []);
  assert.deepStrictEqual(groupChangeNotices('MOVED', [m('A', 'APPROVED')], { _id: 'B' }, WHEN), []);
  const out = groupChangeNotices('JOINED', [m('A', 'APPROVED'), m('B', 'APPROVED')], { _id: 'B' }, WHEN);
  assert.ok(!out[0].message.includes('Student'));
});
