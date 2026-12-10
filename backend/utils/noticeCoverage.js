// Doc 5 F4 (owner decisions B, 2026-12-08, and Q1-Q3 A/B, 2026-12-10): before a meeting or leave goes up (Post a Notice,
// or Set Status "In a Meeting" / "On Leave"), the faculty member sees the consultation appointments it covers and chooses:
//   "Post and cancel these N" / "Set status and cancel these N": one reason; Approved -> CANCELLED BY FACULTY,
//       Pending -> REJECTED, each student told. Anything starting in less than 1 hour cannot be cancelled (bulkCancel rule):
//       it is kept and the student is told, as below.
//   "Back"
//   "Post anyway" / "Set status anyway": everything is kept and each student is told, for example
//       "Ana Cruz posted a leave for Dec 9. Your consultation appointment at 2:30 PM is still Approved; please check with
//        the faculty member."
// Pure: no database here. Times are Philippine time; an open offer counts at its offered time (PR 4a hold rule).
const { bulkCancelDecision } = require('./bulkCancel');
const { isOfferOpen } = require('./offers');

const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const startMs = (date, time) => new Date(`${date}T${time}:00+08:00`).getTime();
const manilaParts = (ms) => {
  const shifted = new Date(ms + 8 * 3600000); // Manila has no daylight saving
  return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) };
};

/** The STATUSES a notice or status checks: only these two close requests (BOOKING_BLOCKING). */
const COVERING_TYPES = ['IN_MEETING', 'ON_LEAVE'];

/** Where the appointment sits now: an open offer counts at the offered time and length. */
function slotOf(apt, nowMs) {
  const offered = isOfferOpen(apt, nowMs);
  const time = offered ? apt.offer.time : apt.time;
  const duration = Number(offered ? apt.offer.duration : apt.duration) || 60;
  const start = startMs(apt.date, time);
  return { time, duration, start, end: start + duration * 60000, offered };
}

/**
 * The Pending and Approved consultation appointments of this faculty member that the window covers and that have not
 * started yet, soonest first. Each one says whether it can be cancelled now and what it would become.
 *   window: { startAt, endAt } (Dates or ms), half-open: an appointment ending as the meeting starts is not covered.
 */
function coveredAppointments(apts, window, facultyId, nowMs = Date.now()) {
  const from = new Date(window.startAt).getTime();
  const to = new Date(window.endAt).getTime();
  return (apts || [])
    .filter(a => a && (a.status === 'PENDING' || a.status === 'APPROVED') && String(a.facultyId) === String(facultyId))
    .map(a => ({ apt: a, slot: slotOf(a, nowMs) }))
    .filter(({ slot }) => slot.start > nowMs && slot.start < to && slot.end > from)
    .sort((x, y) => x.slot.start - y.slot.start)
    .map(({ apt, slot }) => {
      const d = bulkCancelDecision({ role: 'FACULTY', userId: facultyId, apt: { ...apt, time: slot.time }, nowMs });
      return {
        _id: apt._id, studentName: apt.studentName || '', date: apt.date, time: slot.time, duration: slot.duration,
        status: apt.status, offered: slot.offered,
        canCancel: d.ok, newStatus: d.ok ? d.newStatus : null, cannotCancel: d.ok ? '' : d.reason,
      };
    });
}

/** The same list as ids, sorted, to check the faculty member answered the list that is true now. */
const idsOf = (list) => list.map(x => String(x._id)).sort();
const sameIds = (a, b) => {
  const x = [...(a || [])].map(String).sort();
  const y = [...(b || [])].map(String).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/**
 * How the notice or status reads inside a student's message, after the faculty member's name:
 *   leave:   "posted a leave for Dec 9" / "posted a leave for Dec 9 to Dec 11"
 *   meeting: "posted a meeting on Dec 9, 1:00 PM to 3:00 PM"
 *   status:  "is In a Meeting until 3:00 PM today" / "is On Leave for the rest of today"
 */
function whatText({ source, type, startAt, endAt }) {
  const start = manilaParts(new Date(startAt).getTime());
  const end = manilaParts(new Date(endAt).getTime());
  if (source === 'STATUS') {
    if (type === 'ON_LEAVE') return 'is On Leave for the rest of today';
    return `is In a Meeting until ${clock(end.time)} today`;
  }
  if (type === 'IN_MEETING') return `posted a meeting on ${day(start.date)}, ${clock(start.time)} to ${clock(end.time)}`;
  const lastDay = manilaParts(new Date(endAt).getTime() - 1).date; // a leave ends at midnight after its last day
  return lastDay === start.date ? `posted a leave for ${day(start.date)}` : `posted a leave for ${day(start.date)} to ${day(lastDay)}`;
}

/** The notice for a student whose consultation appointment or request is kept. */
function keptNotice({ facultyName, what, item }) {
  const who = facultyName || 'Your faculty member';
  const message = item.status === 'APPROVED'
    ? `${who} ${what}. Your consultation appointment at ${clock(item.time)} is still Approved; please check with the faculty member.`
    : `${who} ${what}. Your request for ${clock(item.time)} is still Pending. The faculty member may approve it, offer you another time or reject the request.`;
  return { title: item.status === 'APPROVED' ? 'Your consultation appointment is still Approved' : 'Your request is still Pending', message };
}

/** The notice for a student whose consultation appointment was cancelled or whose request was rejected. */
function cancelledNotice({ facultyName, item, reason }) {
  const who = facultyName || 'Your faculty member';
  const why = /[.!?]$/.test(String(reason).trim()) ? String(reason).trim() : `${String(reason).trim()}.`;
  if (item.newStatus === 'REJECTED') {
    return { title: 'Request rejected', message: `${who} rejected your request for ${day(item.date)} at ${clock(item.time)}. Reason: ${why}` };
  }
  return { title: 'Consultation appointment cancelled', message: `${who} cancelled your consultation appointment on ${day(item.date)} at ${clock(item.time)}. Reason: ${why}` };
}

/** The reason filled in for "… and cancel these N": the notice's own reason, or the status name. */
function defaultReason({ source, type, reason, reasonOther }) {
  if (source === 'NOTICE') return reason === 'Other' ? String(reasonOther || '').trim() || 'Other' : String(reason || '');
  return type === 'ON_LEAVE' ? 'On Leave' : 'In a Meeting';
}

module.exports = {
  COVERING_TYPES, coveredAppointments, idsOf, sameIds, whatText, keptNotice, cancelledNotice, defaultReason, slotOf,
};
