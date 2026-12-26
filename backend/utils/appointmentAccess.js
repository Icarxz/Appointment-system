// Who may open one appointment's details (the drawer a notification link opens).
//   - a student or faculty member: appointments they were part of, as the student or
//     as the faculty, whatever their role is now. History lists those same records
//     (personalAppointmentFilter), so a user whose role changed can still open them.
//     Except a side the Admin hid at a role change (CCIS Sync 12, User.hiddenConsultationSides): History leaves those out,
//     so a notification link to one is closed too.
//   - the Dean and Admin: any appointment (they already see every record in their reports)
// `apt.studentId` / `apt.facultyId` may be plain ids or populated user objects.

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : '');

function canViewAppointment(user, apt, hiddenSides = []) {
  if (!user || !apt) return false;
  if (user.role === 'ADMIN' || user.role === 'DEAN') return true;
  if (user.role !== 'FACULTY' && user.role !== 'STUDENT') return false;
  const me = String(user.userId || '');
  if (!me) return false;
  const hidden = hiddenSides || [];
  return (idOf(apt.studentId) === me && !hidden.includes('STUDENT')) || (idOf(apt.facultyId) === me && !hidden.includes('FACULTY'));
}

module.exports = { canViewAppointment };
