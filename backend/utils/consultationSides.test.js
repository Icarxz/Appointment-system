const test = require('node:test');
const assert = require('node:assert/strict');
const { crossesSides, hiddenSidesAfterRoleChange, sideFilter } = require('./consultationSides');

test('only a change between Student and Faculty or Dean crosses sides', () => {
  assert.equal(crossesSides('STUDENT', 'FACULTY'), true);
  assert.equal(crossesSides('STUDENT', 'DEAN'), true);
  assert.equal(crossesSides('DEAN', 'STUDENT'), true);
  assert.equal(crossesSides('FACULTY', 'DEAN'), false);
  assert.equal(crossesSides('DEAN', 'FACULTY'), false);
  assert.equal(crossesSides('ADMIN', 'STUDENT'), false);
});

test('a former student keeps the student records unless the Admin unticks the box', () => {
  assert.deepEqual(hiddenSidesAfterRoleChange([], { fromRole: 'STUDENT', toRole: 'FACULTY' }), []);
  assert.deepEqual(hiddenSidesAfterRoleChange([], { fromRole: 'STUDENT', toRole: 'FACULTY', keepEarlierRecords: true }), []);
  assert.deepEqual(hiddenSidesAfterRoleChange([], { fromRole: 'STUDENT', toRole: 'DEAN', keepEarlierRecords: false }), ['STUDENT']);
});

test('Faculty <-> Dean leaves an earlier choice as it was', () => {
  assert.deepEqual(hiddenSidesAfterRoleChange(['STUDENT'], { fromRole: 'FACULTY', toRole: 'DEAN', keepEarlierRecords: true }), ['STUDENT']);
  assert.deepEqual(hiddenSidesAfterRoleChange([], { fromRole: 'DEAN', toRole: 'FACULTY', keepEarlierRecords: false }), []);
});

test('the side of the role the person now holds is always shown again', () => {
  assert.deepEqual(hiddenSidesAfterRoleChange(['STUDENT'], { fromRole: 'FACULTY', toRole: 'STUDENT', keepEarlierRecords: false }), ['FACULTY']);
  assert.deepEqual(hiddenSidesAfterRoleChange(['STUDENT'], { fromRole: 'FACULTY', toRole: 'STUDENT' }), []);
  assert.deepEqual(hiddenSidesAfterRoleChange(['BAD', 'FACULTY'], { fromRole: 'STUDENT', toRole: 'FACULTY' }), []);
});

test('the filter keeps the old $or for both sides and leaves hidden sides out', () => {
  assert.deepEqual(sideFilter('u1'), { $or: [{ studentId: 'u1' }, { facultyId: 'u1' }] });
  assert.deepEqual(sideFilter('u1', { side: 'STUDENT' }), { studentId: 'u1' });
  assert.deepEqual(sideFilter('u1', { side: 'FACULTY' }), { facultyId: 'u1' });
  assert.deepEqual(sideFilter('u1', { hidden: ['STUDENT'] }), { facultyId: 'u1' });
  assert.deepEqual(sideFilter('u1', { side: 'STUDENT', hidden: ['STUDENT'] }), { _id: { $in: [] } });
});
