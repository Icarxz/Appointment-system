// CCIS Sync 17 (panelist request, owner decisions Dec 27 2026): a faculty member or Dean may offer a new time for a
// consultation appointment that is already approved, for example in an emergency. Nothing moves silently:
//  - The student is told and answers: "Accept new time" moves it; "Decline" keeps the old time and asks the student to
//    choose another time (moved at once, still approved) or to cancel (status OFFER DECLINED, counted against neither side).
//  - The offer is open until 1 hour before the EARLIER of the old and the new start. Unanswered, it lapses: the
//    consultation keeps its old time and both people are told.
//  - While the offer is open, the new time is held: nobody else can be given it.
//  - A group: every student gets the offer and answers for themselves. Those who accept form one group at the new time.
// Pure rules only (no database), so they can be tested alone. The routes are in routes/reschedule.js.
const { manilaDate } = require('./manilaTime');
const { fmtDate, fmtTime } = require('./notify');
const { availableWindow, insideConsultHours, dayOfWeekOf } = require('./slots');
const { timeToMinutes } = require('./timeMath');

const OFFER_ANSWER_HOURS = 1;
// The least time the student must have to answer, or the offer is refused (owner, Dec 27: 1 hour).
const MIN_ANSWER_MINUTES = 60;
const OPEN = 'OPEN';         // offered, waiting for the student
const DECLINED = 'DECLINED'; // the student declined: the old time stays until they choose another time or cancel
const OFFER_DECLINED = 'OFFER DECLINED';
const REASON_MAX = 300;
const DEFAULT_CANCEL_REASON = 'The student declined the offered time and cancelled.';

const startMs = (date, time) => manilaDate(date, time).getTime();

// The last moment the student can answer: 1 hour before the earlier of the old and the new start.
function offerDeadline(original, offered) {
  return new Date(Math.min(startMs(original.date, original.time), startMs(offered.date, offered.time)) - OFFER_ANSWER_HOURS * 36e5);
}
// Would the student still have MIN_ANSWER_MINUTES to answer this offer?
const leavesTimeToAnswer = (original, offered, nowMs = Date.now()) => offerDeadline(original, offered).getTime() - nowMs >= MIN_ANSWER_MINUTES * 6e4;

const offerOf = (apt) => (apt && apt.reschedule && apt.reschedule.state ? apt.reschedule : null);

// Is this appointment's offer still waiting for the student's answer?
function isOfferOpen(apt, nowMs = Date.now()) {
  const offer = offerOf(apt);
  return Boolean(apt && apt.status === 'APPROVED' && offer && offer.state === OPEN && new Date(offer.expiresAt).getTime() > nowMs);
}

// Has the student declined and still to choose another time or cancel?
const awaitsChoice = (apt) => Boolean(apt && apt.status === 'APPROVED' && offerOf(apt) && offerOf(apt).state === DECLINED);

// Has this open offer run out without an answer?
function hasLapsed(apt, nowMs = Date.now()) {
  const offer = offerOf(apt);
  return Boolean(apt && apt.status === 'APPROVED' && offer && offer.state === OPEN && new Date(offer.expiresAt).getTime() <= nowMs);
}

// The times held by open offers, as approved rows, so every free-time check treats them as taken. The students of one
// group share one offer (same key): it is held once. `exceptKey`: leave out this offer (the one being answered).
function heldTimes(appointments, { nowMs = Date.now(), exceptKey = null } = {}) {
  const seen = new Set();
  const held = [];
  for (const a of appointments || []) {
    if (!isOfferOpen(a, nowMs)) continue;
    const { key, date, time, duration } = a.reschedule;
    const k = String(key || a._id);
    if (exceptKey && k === String(exceptKey)) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    held.push({ _id: `held-${k}`, facultyId: a.facultyId, date, time, duration: Number(duration) || 60, status: 'APPROVED', held: true });
  }
  return held;
}

// appointments plus the times their open offers hold.
const withHeld = (appointments, options) => [...(appointments || []), ...heldTimes(appointments, options)];

// Is [time, time + duration) free on this date? Free: inside the bookable time (the consultation hours, and for the
// faculty member also the vacant hours, Monday to Friday 8 AM to 5 PM), not in a class, not in another approved
// appointment or held time. consultOnly: the student's own choice may use only the consultation hours (CCIS Sync 15).
//   day: { official, added, classes } of the schedule tab in use on that date.
function fitsAt({ date, time, duration, day, appointments, consultOnly = false }) {
  const { official = [], added = [], classes = [] } = day || {};
  const dow = dayOfWeekOf(date);
  const dayClasses = classes.filter(c => Number(c.dayOfWeek) === dow).map(c => ({ ...c, dayOfWeek: dow }));
  const window = availableWindow({ date, time, official, added, classes: dayClasses, appointments });
  if (window.minutes < duration) return false;
  if (consultOnly && !insideConsultHours({ date, time, duration, official, added })) return false;
  return true;
}

// The start times that can be offered (or chosen) for this consultation: the open slots that fit its whole length.
//   slots: loadSlots() output (already without the past, the 1-hour lead time, classes, approved times, held times,
//   meetings and leave at the slot itself). forDate(date) -> { official, added, classes }. appointments: the faculty
//   member's approved rows plus held times. blocked(date, time, duration): a meeting or leave inside the whole length.
function choicesFor({ apt, slots, forDate, appointments, consultOnly = false, blocked = () => false }) {
  const duration = Number(apt.duration) || 60;
  // The session being moved (this student, and a group's others at the same time) does not block its own new time.
  const others = (appointments || []).filter(a => a.held || !(a.date === apt.date && a.time === apt.time));
  return slots
    .filter(s => !(s.date === apt.date && s.start === apt.time))
    .filter(s => fitsAt({ date: s.date, time: s.start, duration, day: forDate(s.date), appointments: others, consultOnly }))
    .filter(s => !blocked(s.date, s.start, duration))
    .map(s => ({ date: s.date, time: s.start, duration, kind: s.kind }));
}

// Another consultation appointment or request of this student that the new time would overlap (or null).
function studentClash(mine, apt, target) {
  const s = timeToMinutes(target.time);
  const e = s + (Number(target.duration) || 60);
  return (mine || []).find(m => String(m._id) !== String(apt._id) && m.date === target.date
    && ['PENDING', 'APPROVED'].includes(m.status)
    && timeToMinutes(m.time) < e && s < timeToMinutes(m.time) + (Number(m.duration) || 60)) || null;
}

const cleanReason = (value) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, REASON_MAX);
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
// "Dec 9, 2026 at 3:30 PM", or just "3:30 PM" when it is on `sameDate`.
const when = ({ date, time }, sameDate = null) => (date === sameDate ? fmtTime(time) : `${fmtDate(date)} at ${fmtTime(time)}`);
const deadlineText = (deadline) => {
  const iso = new Date(new Date(deadline).getTime() + 8 * 36e5).toISOString(); // Manila is UTC+8 all year
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};

// The words people see (approved by the owner, Q6). original/offered: { date, time }.
const messages = {
  offered: ({ facultyName, original, offered, reason, deadline }) => {
    const by = deadlineText(deadline);
    return `${facultyName} asked to move your consultation appointment on ${fmtDate(original.date)} from ${fmtTime(original.time)} to ${when(offered, original.date)}. `
      + `Reason: ${sentence(reason)} Please accept or decline by ${when(by, original.date)}.`;
  },
  accepted: ({ studentName, original, offered }) =>
    `${studentName} accepted the new time. The consultation appointment moved from ${when(original)} to ${when(offered)}.`,
  declined: ({ studentName, original, offered }) =>
    `${studentName} declined the new time you offered (${when(offered)}). The consultation appointment stays on ${when(original)} until the student chooses another time or cancels.`,
  chosen: ({ studentName, original, chosen }) =>
    `${studentName} chose another time. The consultation appointment moved from ${when(original)} to ${when(chosen)}.`,
  cancelled: ({ studentName, original }) =>
    `${studentName} declined the offered time and cancelled the consultation appointment on ${when(original)}.`,
  lapsedStudent: ({ facultyName, original, offered }) =>
    `The new time ${facultyName} offered (${when(offered)}) was not answered in time. Your consultation appointment stays on ${when(original)}.`,
  // To a student whose request to join the group session is still waiting (owner, Dec 27: tell them, option b).
  pendingJoiner: ({ facultyName, original, offered }) =>
    `${facultyName} offered the students of the group session on ${when(original)} a new time (${when(offered)}). Your request to join is still for ${when(original)}.`,
  lapsedFaculty: ({ studentName, original, offered }) =>
    `${studentName} did not answer the new time you offered (${when(offered)}) in time. The consultation appointment stays on ${when(original)}.`,
};

module.exports = {
  OFFER_ANSWER_HOURS, MIN_ANSWER_MINUTES, OPEN, DECLINED, OFFER_DECLINED, REASON_MAX, DEFAULT_CANCEL_REASON,
  offerDeadline, leavesTimeToAnswer, isOfferOpen, awaitsChoice, hasLapsed, heldTimes, withHeld, fitsAt, choicesFor, studentClash,
  cleanReason, messages,
};
