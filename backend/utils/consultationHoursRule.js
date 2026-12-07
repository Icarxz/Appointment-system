// How many official consultation minutes a person must set per week: exactly 4 hours (240 min), the university rule.
// The Dean is held to the same rule as full-time faculty (owner decision, Dec 6 2026, CCIS SYNC Doc 3 Q1; it replaces
// the earlier draft that let the Dean set 30 minutes to 4 hours).
const FACULTY_MINUTES = 240;

// Returns an error message, or null when the total is acceptable. The role stays in the signature for the callers;
// every role has the same rule now.
function hoursTotalError(_role, totalMinutes) {
  if (totalMinutes !== FACULTY_MINUTES) {
    return `Consultation hours must total exactly 4 hours per week. Currently: ${(totalMinutes / 60).toFixed(1)} hours.`;
  }
  return null;
}

module.exports = { FACULTY_MINUTES, hoursTotalError };
