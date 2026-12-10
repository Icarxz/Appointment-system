// Doc 5 F3 (owner decision A, Dec 8 2026): when a request is approved, every other Pending request to the same
// faculty member that overlaps that time is told right away:
//   "Another student's request for 2:30 PM on Dec 9 was approved. Your request is still Pending.
//    The faculty member may offer you another time or reject the request."
// The request stays Pending, and the existing expiry at its own start time still applies.
//
// Who is NOT told:
//  - members of the same group consultation (they join that time; they are not losing it);
//  - the same student (the notice speaks of "another student");
//  - a request whose offered time still waits for the student (it already has another time);
//  - a request whose own start has already passed (the system closes it).
//
// Pure: no database access. Dates "YYYY-MM-DD" and times "HH:MM" are Manila time.
const { isOfferOpen } = require('./offers');
const { startMoment } = require('./appointmentTime');

const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const len = (m) => Number(m) || 60;
const id = (v) => (v == null ? '' : String(v));

/** Half-open overlap: back-to-back times do not overlap. */
const overlapsTime = (a, b) => toMin(a.time) < toMin(b.time) + len(b.duration) && toMin(b.time) < toMin(a.time) + len(a.duration);

/** The group a request belongs to: its groupId, or its own id when it started the group. */
const groupKey = (a) => id(a.groupId) || id(a._id);

/**
 * The other Pending requests to tell about this approval.
 *   approved: the appointment just approved { _id, facultyId, studentId, date, time, duration, groupId }
 *   others:   appointments of the same faculty member on that date (any status)
 */
function requestsToTell(approved, others, nowMs = Date.now()) {
  return others.filter(p =>
    p.status === 'PENDING' &&
    id(p._id) !== id(approved._id) &&
    p.date === approved.date &&
    id(p.facultyId) === id(approved.facultyId) &&
    !(p.groupId && groupKey(p) === groupKey(approved)) &&
    !(approved.groupId && id(p._id) === id(approved.groupId)) &&
    !(p.studentId && approved.studentId && id(p.studentId) === id(approved.studentId)) &&
    !isOfferOpen(p, nowMs) &&
    startMoment(p.date, p.time).getTime() > nowMs &&
    overlapsTime(p, approved));
}

/** The notice for one waiting request (the owner's wording; the time is the approved appointment's start). */
function sameTimeNotice(approved) {
  return {
    title: 'Requested time taken',
    message: `Another student's request for ${clock(approved.time)} on ${day(approved.date)} was approved. Your request is still Pending. The faculty member may offer you another time or reject the request.`,
  };
}

module.exports = { requestsToTell, sameTimeNotice, overlapsTime };
