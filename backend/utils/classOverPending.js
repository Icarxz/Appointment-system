// Doc 5 F6 (owner decision B, Dec 8 2026): a class may be added over a Pending request (single class edit, editor
// save, schedule import). The save goes through; the person saving sees the requests it covers:
//   "This class covers 1 Pending request. Offer another time or reject it."
// and each student is told:
//   "Your request for 2:30 PM on Dec 9 now falls in a class of X. The faculty member may offer you another time or
//    reject the request."
// The request stays Pending.
//
// Only requests that a save NEWLY covers are told (a request already inside a class before the save is not told again),
// so the check is: covered after the save minus covered before it.
// Not counted: a request whose start has passed, and a request whose offered time still waits for the student (it is
// answered at the offered time; a class over that time is caught when the student accepts).
//
// Pure: no database access. Dates "YYYY-MM-DD" and times "HH:MM" are Manila time.
const { isOfferOpen } = require('./offers');
const { startMoment } = require('./appointmentTime');

const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const dayOfWeek = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** A class { dayOfWeek, startTime, endTime } overlaps the request's time on its date (back-to-back does not). */
function classCovers(cls, apt) {
  if (Number(cls.dayOfWeek) !== dayOfWeek(apt.date)) return false;
  const start = toMin(apt.time), end = start + (Number(apt.duration) || 60);
  return toMin(cls.startTime) < end && start < toMin(cls.endTime);
}

/**
 * The Pending requests that a class covers.
 *   pending:      the faculty member's upcoming requests (any status; only PENDING ones count)
 *   classesOn:    date -> the classes in use on that date (schedule tab and week set already applied)
 */
function coveredRequests(pending, classesOn, nowMs = Date.now()) {
  return pending.filter(a =>
    a.status === 'PENDING' &&
    !isOfferOpen(a, nowMs) &&
    startMoment(a.date, a.time).getTime() > nowMs &&
    classesOn(a.date).some(c => classCovers(c, a)));
}

/** The requests in `after` that were not in `before` (both lists of appointments). */
function newlyCovered(before, after) {
  const was = new Set(before.map(a => String(a._id)));
  return after.filter(a => !was.has(String(a._id)));
}

/** The line shown to the person who saved. '' when nothing is covered. `many`: the save had several classes. */
function resultLine(count, many = false) {
  if (!count) return '';
  const what = many ? 'These classes cover' : 'This class covers';
  return `${what} ${count} Pending request${count === 1 ? '' : 's'}. Offer another time or reject ${count === 1 ? 'it' : 'them'}.`;
}

/** The notice each student gets (the owner's wording). */
function studentNotice({ facultyName, apt }) {
  return {
    title: 'Your requested time is now in a class',
    message: `Your request for ${clock(apt.time)} on ${day(apt.date)} now falls in a class of ${facultyName || 'the faculty member'}. The faculty member may offer you another time or reject the request.`,
  };
}

/** The notice the faculty member gets when someone else (Admin, Dean, the import job) saved the class. */
function facultyNotice(count, many = false) {
  return { title: 'A class covers Pending requests', message: `${resultLine(count, many)} Open Requests to answer ${count === 1 ? 'it' : 'them'}.` };
}

/** What the save's response lists: one line per request, for the person who saved. */
const listed = (apt) => ({ _id: apt._id, date: apt.date, time: apt.time, studentName: apt.studentName || '' });

module.exports = { classCovers, coveredRequests, newlyCovered, resultLine, studentNotice, facultyNotice, listed };
