// CCIS Sync 12: which side of a consultation a person was on, and the Admin's choice to hide an earlier one.
// STUDENT = the person made the request (studentId). FACULTY = the person answered it as faculty member or Dean (facultyId).
// Decided by the side, never by dates, so nothing is guessed from the role timeline.

const SIDES = ['STUDENT', 'FACULTY'];
const ACCOUNT_ROLES = ['STUDENT', 'FACULTY', 'DEAN'];

const sideOfRole = (role) => (role === 'STUDENT' ? 'STUDENT' : 'FACULTY');

// Only a change between Student and Faculty or Dean moves the person to the other side. Faculty <-> Dean stays an employee.
const crossesSides = (fromRole, toRole) => ACCOUNT_ROLES.includes(fromRole) && ACCOUNT_ROLES.includes(toRole)
  && sideOfRole(fromRole) !== sideOfRole(toRole);

// What User.hiddenConsultationSides becomes after a role change. The side of the role the person now holds is always shown;
// the earlier side is hidden only when the Admin unticked "Keep their earlier consultation records visible".
// A change that does not cross sides (Faculty <-> Dean) leaves an earlier choice as it was.
function hiddenSidesAfterRoleChange(current, { fromRole, toRole, keepEarlierRecords = true }) {
  const hidden = new Set((current || []).filter((side) => SIDES.includes(side)));
  if (!crossesSides(fromRole, toRole)) return [...hidden];
  hidden.delete(sideOfRole(toRole));
  if (keepEarlierRecords === false) hidden.add(sideOfRole(fromRole));
  else hidden.delete(sideOfRole(fromRole));
  return SIDES.filter((side) => hidden.has(side));
}

// The Appointment filter for a person's consultations: one side, both, minus the hidden ones. Both, nothing hidden, is
// the same $or the history always used.
function sideFilter(userId, { side = '', hidden = [] } = {}) {
  const sides = SIDES.filter((s) => !hidden.includes(s) && (!side || s === side));
  const parts = sides.map((s) => (s === 'STUDENT' ? { studentId: userId } : { facultyId: userId }));
  if (!parts.length) return { _id: { $in: [] } };
  return parts.length === 1 ? parts[0] : { $or: parts };
}

module.exports = { SIDES, sideOfRole, crossesSides, hiddenSidesAfterRoleChange, sideFilter };
