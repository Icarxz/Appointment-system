// Who may open one appointment's details (the drawer a notification link opens).
//   - a student or faculty member: appointments they were part of, as the student or
//     as the faculty, whatever their role is now. History lists those same records
//     (personalAppointmentFilter), so a user whose role changed can still open them.
//   - the Dean and Admin: any appointment (they already see every record in their reports)
// `apt.studentId` / `apt.facultyId` may be plain ids or populated user objects.

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : '');

function canViewAppointment(user, apt) {
  if (!user || !apt) return false;
  if (user.role === 'ADMIN' || user.role === 'DEAN') return true;
  if (user.role !== 'FACULTY' && user.role !== 'STUDENT') return false;
  const me = String(user.userId || '');
  if (!me) return false;
  return idOf(apt.studentId) === me || idOf(apt.facultyId) === me;
}

module.exports = { canViewAppointment };
