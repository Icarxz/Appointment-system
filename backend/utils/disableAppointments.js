// Doc 5 F7 (owner decisions A and A, 2026-12-08): before the Admin disables a student, faculty or Dean account that has
// upcoming Pending or Approved consultation appointments, the Admin sees them and chooses:
//   "Disable and cancel these N": one reason; each one becomes CANCELLED BY ADMIN (with the reason) and the other person
//                                 in each is told.
//   "Back".
// There is no "disable anyway". Pure: no database here. Times are Philippine time.
const { isOfferOpen } = require('./offers');

const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const startMs = (date, time) => new Date(`${date}T${time}:00+08:00`).getTime();

/** Is this the person's own appointment? Students on older records without studentId are matched by name. */
function involves(user, apt) {
  if (user.role === 'STUDENT') return apt.studentId ? String(apt.studentId) === String(user._id) : apt.studentName === user.name;
  return String(apt.facultyId) === String(user._id);
}

/**
 * The person's Pending and Approved consultation appointments that have not started yet, soonest first.
 * An open offer counts at its offered time. facultyName is filled in by the caller (it needs the database).
 */
function upcomingFor(user, apts, nowMs = Date.now()) {
  return (apts || [])
    .filter(a => a && (a.status === 'PENDING' || a.status === 'APPROVED') && involves(user, a))
    .map(a => {
      const offered = isOfferOpen(a, nowMs);
      const time = offered ? a.offer.time : a.time;
      return { apt: a, time, start: startMs(a.date, time), offered };
    })
    .filter(x => x.start > nowMs)
    .sort((x, y) => x.start - y.start)
    .map(({ apt, time, offered }) => ({
      _id: apt._id, date: apt.date, time, status: apt.status, offered,
      studentName: apt.studentName || '', facultyId: apt.facultyId, facultyName: '',
    }));
}

const sameIds = (a, b) => {
  const x = [...(a || [])].map(String).sort();
  const y = [...(b || [])].map(String).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

const withPeriod = (reason) => {
  const r = String(reason || '').trim();
  return /[.!?]$/.test(r) ? r : `${r}.`;
};

/**
 * The notice for the other person in a cancelled consultation appointment.
 *   disabledRole STUDENT: the faculty member is told; otherwise the student is told.
 */
function otherPersonNotice({ disabledRole, item, reason }) {
  const when = `${day(item.date)} at ${clock(item.time)}`;
  const why = `Reason: ${withPeriod(reason)}`;
  const title = item.status === 'APPROVED' ? 'Consultation appointment cancelled by the Admin' : 'Request cancelled by the Admin';
  if (disabledRole === 'STUDENT') {
    const student = item.studentName || 'a student';
    return {
      title,
      message: item.status === 'APPROVED'
        ? `The Admin cancelled your consultation appointment with ${student} on ${when}. ${why}`
        : `The Admin cancelled the request from ${student} for ${when}. ${why}`,
    };
  }
  const faculty = item.facultyName || 'the faculty member';
  return {
    title,
    message: item.status === 'APPROVED'
      ? `The Admin cancelled your consultation appointment with ${faculty} on ${when}. ${why} You can request another faculty member.`
      : `The Admin cancelled your request to ${faculty} for ${when}. ${why} You can request another faculty member.`,
  };
}

module.exports = { involves, upcomingFor, sameIds, otherPersonNotice };
