const test = require('node:test');
const assert = require('node:assert/strict');
const { canViewAppointment } = require('./appointmentAccess');

// History lists every appointment a person was part of, under any role
// (personalAppointmentFilter matches studentId OR facultyId), so the details
// drawer must open the same set.
test('canViewAppointment: a user can open appointments from an earlier role', () => {
  const apt = { studentId: 'U1', facultyId: { _id: 'F9', name: 'Prof' } };
  // U1 booked this as a student, then became Faculty, then Dean is covered by the staff rule.
  assert.equal(canViewAppointment({ role: 'FACULTY', userId: 'U1' }, apt), true);
  // A student who used to be the faculty on a record (role moved down) still sees it.
  assert.equal(canViewAppointment({ role: 'STUDENT', userId: 'F9' }, apt), true);
});

test('canViewAppointment: people who were not part of the appointment still cannot open it', () => {
  const apt = { studentId: 'U1', facultyId: 'F9' };
  assert.equal(canViewAppointment({ role: 'FACULTY', userId: 'F2' }, apt), false);
  assert.equal(canViewAppointment({ role: 'STUDENT', userId: 'S2' }, apt), false);
  assert.equal(canViewAppointment({ role: 'FACULTY', userId: 'U1' }, { facultyId: 'F9' }), false);
  assert.equal(canViewAppointment({ role: 'GUEST', userId: 'U1' }, apt), false);
});

// CCIS Sync 12: a side the Admin hid at a role change is closed here too, so a notification link cannot reopen it.
test('canViewAppointment: a hidden side cannot be opened; the other side and staff are unaffected', () => {
  const asStudent = { studentId: 'U1', facultyId: 'F9' };
  const asFaculty = { studentId: 'S5', facultyId: 'U1' };
  const me = { role: 'FACULTY', userId: 'U1' };
  assert.equal(canViewAppointment(me, asStudent, ['STUDENT']), false);
  assert.equal(canViewAppointment(me, asFaculty, ['STUDENT']), true);
  assert.equal(canViewAppointment(me, asStudent, []), true);
  assert.equal(canViewAppointment(me, asStudent, undefined), true);
  assert.equal(canViewAppointment({ role: 'STUDENT', userId: 'U1' }, asFaculty, ['FACULTY']), false);
  assert.equal(canViewAppointment({ role: 'ADMIN', userId: 'A1' }, asStudent, ['STUDENT']), true);
});
