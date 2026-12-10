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
