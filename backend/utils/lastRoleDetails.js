// CCIS Sync 10: fill lastStudentCohort / lastStaffPosition for role changes made before those fields existed, from the
// ROLE_CHANGED History events (details.previousRoleDetails.programPosition). Used by scripts/fillLastRoleDetails.js.
// Never overwrites: a field the account already has is left alone. For several role changes, the latest one wins.
const { parseCohortLabel } = require('./accountRequired');
const { isApprovedFacultyPosition } = require('./facultyPositions');

const STAFF = ['FACULTY', 'DEAN'];

// events: ROLE_CHANGED events ({ userId, occurredAt, details }); users: { _id, lastStudentCohort, lastStaffPosition }.
// Returns { updates: [{ userId, set }], counts }.
function planLastRoleDetails(events, users) {
  const byId = new Map(users.map(u => [String(u._id), u]));
  const found = new Map(); // userId -> { lastStudentCohort?, lastStaffPosition? }
  const counts = { events: events.length, used: 0, noDetails: 0, notUsable: 0, accountGone: 0, alreadySet: 0, accounts: 0 };
  const sorted = [...events].sort((a, b) => new Date(a.occurredAt) - new Date(b.occurredAt));
  for (const e of sorted) {
    const id = String(e.userId);
    const { fromRole, toRole, previousRoleDetails } = e.details || {};
    const before = previousRoleDetails && previousRoleDetails.programPosition;
    if (!before) { counts.noDetails += 1; continue; }
    if (!byId.has(id)) { counts.accountGone += 1; continue; }
    let field = '';
    if (fromRole === 'STUDENT' && STAFF.includes(toRole) && parseCohortLabel(before)) field = 'lastStudentCohort';
    else if (STAFF.includes(fromRole) && toRole === 'STUDENT' && isApprovedFacultyPosition(before)) field = 'lastStaffPosition';
    if (!field) { counts.notUsable += 1; continue; }
    if (byId.get(id)[field]) { counts.alreadySet += 1; continue; }
    counts.used += 1;
    found.set(id, { ...(found.get(id) || {}), [field]: String(before).trim() });
  }
  const updates = [...found].map(([userId, set]) => ({ userId, set }));
  counts.accounts = updates.length;
  return { updates, counts };
}

module.exports = { planLastRoleDetails };
