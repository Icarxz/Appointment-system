// Run from backend/: node --test utils/fileReuse.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyFileReuse, fileReuseMessage } = require('./fileReuse');

const ME = 'a1', OTHER = 'b2', GONE = 'c3', STUDENT = 'd4';
const owners = new Map([
  [OTHER, { name: 'Test Faculty Two', role: 'FACULTY', accountStatus: 'ACTIVE' }],
  [GONE, { name: 'Test Faculty Three', role: 'FACULTY', accountStatus: 'ARCHIVED' }],
  [STUDENT, { name: 'Test Student', role: 'STUDENT', accountStatus: 'ACTIVE' }],
]);
const rec = (facultyId, status, effectivityDate = '2026-08-10') => ({ facultyId, status, effectivityDate });

test('a file in use by another enabled faculty account is found; the same account only counts as "mine"', () => {
  assert.deepEqual(classifyFileReuse([rec(OTHER, 'ACTIVE')], ME, owners), { other: { facultyId: OTHER, name: 'Test Faculty Two', effectivityDate: '2026-08-10' }, mine: null });
  assert.deepEqual(classifyFileReuse([rec(ME, 'SUPERSEDED', '2026-06-01')], ME, owners), { other: null, mine: { effectivityDate: '2026-06-01' } });
});

test('scheduled and replaced imports count; failed, cancelled and rolled back ones do not', () => {
  for (const status of ['SCHEDULED', 'SUPERSEDED', 'APPLYING']) assert.ok(classifyFileReuse([rec(OTHER, status)], ME, owners).other, status);
  for (const status of ['FAILED', 'CANCELLED', 'ROLLED_BACK']) assert.equal(classifyFileReuse([rec(OTHER, status)], ME, owners).other, null, status);
});

test('a disabled account, a deleted account and an account that is now a student are ignored', () => {
  assert.equal(classifyFileReuse([rec(GONE, 'ACTIVE'), rec('zz', 'ACTIVE'), rec(STUDENT, 'ACTIVE')], ME, owners).other, null);
});

test('a faculty member or Dean is never told whose file it is; the Admin is', () => {
  const other = { name: 'Test Faculty Two', effectivityDate: '2026-08-10' };
  for (const role of ['FACULTY', 'DEAN']) {
    const text = fileReuseMessage(other, role);
    assert.equal(text, 'This file was already imported for another account. If it is your schedule, contact the System Administrator.');
    assert.doesNotMatch(text, /Test Faculty Two/);
  }
  assert.match(fileReuseMessage(other, 'ADMIN'), /already imported for Test Faculty Two \(schedule from Aug 10, 2026\)/);
});
