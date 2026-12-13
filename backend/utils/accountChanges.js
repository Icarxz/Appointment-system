// What changed in an account, for the activity log: the old and new value of the identity facts below.
// Any other field (gender, photo, employment type) is listed by name only. The values are shown to the Admin only
// (historyForSelf in personalHistory.js removes them from a person's own history).
const TRACKED = ['name', 'schoolId', 'facultyId', 'program', 'programPosition'];

// Call before the first edit, and again by profileUpdate after the save. A student's programPosition is their program,
// year and section; a faculty or Dean position has its own event (POSITION_CHANGED), so it is left out here.
const trackedValues = (user) => Object.fromEntries(TRACKED.map((field) => [
  field, field === 'programPosition' && user.role !== 'STUDENT' ? '' : String(user[field] || ''),
]));

// The fields of a request that end up in a tracked value.
const STORED_IN = {
  name: ['name'], idValue: ['schoolId', 'facultyId'], program: ['program', 'programPosition'], year: ['programPosition'], section: ['programPosition'],
};

const valueChanges = (before, after) => Object.keys(before)
  .filter((field) => before[field] !== after[field])
  .map((field) => ({ field, from: before[field], to: after[field] }));

// Details for a PROFILE_UPDATED event, or null when nothing changed. sentFields: the field names of the request.
function profileUpdate(before, user, sentFields) {
  const changes = valueChanges(before, trackedValues(user));
  const changed = new Set(changes.map((change) => change.field));
  const fields = sentFields.filter((field) => !STORED_IN[field] || STORED_IN[field].some((name) => changed.has(name)));
  if (!fields.length && !changes.length) return null;
  return { fields, ...(changes.length ? { changes } : {}) };
}

module.exports = { trackedValues, valueChanges, profileUpdate };
