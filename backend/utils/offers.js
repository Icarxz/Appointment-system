// Offering a different time (CCIS SYNC Doc 5, owner decisions Dec 8 2026):
//  - Q1 B / F1 / F2: a start or length different from the student's request is never approved directly. The faculty
//    member offers it; the request stays PENDING until the student accepts or declines.
//  - F1 hold A: while an offer waits, the offered time is held: it counts as taken for new requests, other approvals
//    and other offers. It opens again when the student declines or the offer expires.
//  - Q2 A: the offer is open until 1 hour before the offered start (the same 1-hour rule as booking and cancelling).
//  - F1 decline B / expiry A: a declined or expired offer closes the request as OFFER DECLINED (counted against neither
//    side); an expired one is marked offerExpired and recorded as done by the system.
//
// Pure: no database access. Dates "YYYY-MM-DD" and times "HH:MM" are Manila time.
const { planApproval } = require('./approvalTime');
const { startMoment } = require('./appointmentTime');
const { availableWindow, dayOfWeekOf } = require('./slots');
const { BOOKING_BLOCKING } = require('./facultyStatus');

const OFFER_ANSWER_HOURS = 1;
const OFFER_STATUS = 'OFFER DECLINED';

const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const lengthText = (m) => {
  const n = Number(m) || 60;
  if (n % 60 === 0) return `${n / 60} hour${n > 60 ? 's' : ''}`;
  return n > 60 ? `${Math.floor(n / 60)} hr ${n % 60} min` : `${n} minutes`;
};
// The Manila clock time of a moment, "HH:MM".
const manilaHHMM = (date) => new Date(new Date(date).getTime() + 8 * 3600 * 1000).toISOString().slice(11, 16);

const hasOffer = (apt) => Boolean(apt && apt.offer && apt.offer.time);
const expiresMs = (apt) => new Date(apt.offer.expiresAt).getTime();
/** A PENDING request whose offer still waits for the student's answer. */
const isOfferOpen = (apt, nowMs = Date.now()) => Boolean(apt) && apt.status === 'PENDING' && hasOffer(apt) && expiresMs(apt) > nowMs;
/** A PENDING request whose offer ran out unanswered (the expiry job closes it). */
const isOfferExpired = (apt, nowMs = Date.now()) => Boolean(apt) && apt.status === 'PENDING' && hasOffer(apt) && expiresMs(apt) <= nowMs;
/** When an offer for this start closes: 1 hour before it. */
const offerDeadline = (date, time) => new Date(startMoment(date, time).getTime() - OFFER_ANSWER_HOURS * 3600 * 1000);
/** The start that matters right now: the offered start while an offer waits, else the requested start. */
const currentStart = (apt) => (apt && apt.status === 'PENDING' && hasOffer(apt) ? apt.offer.time : apt.time);

/**
 * The times held by open offers, as stand-in APPROVED blocks, so every free-time check (slots, the busy view, the
 * approval window) treats them as taken. They carry no name and no purpose, so nobody can see or join them.
 */
function heldOffers(appointments, nowMs = Date.now()) {
  return appointments.filter(a => isOfferOpen(a, nowMs)).map(a => ({
    _id: `offer:${a._id}`, heldFor: String(a._id), facultyId: a.facultyId, date: a.date,
    time: a.offer.time, duration: Number(a.offer.duration) || 60, status: 'APPROVED', reason: '',
  }));
}
const withHeldOffers = (appointments, nowMs = Date.now()) => [...appointments, ...heldOffers(appointments, nowMs)];

/**
 * Plans an offer for a pending request.
 *   window: openWindow() for the request (held offers included as taken)   apt: { date, time, duration }
 *   body:   { time?, duration? } chosen by the faculty member
 * Returns { ok, time, duration, expiresAt } or { ok: false, status, error }.
 */
function planOffer({ window, apt, body = {}, nowMs = Date.now() }) {
  const plan = planApproval({ window, apt, body });
  if (!plan.ok) return plan;
  if (!plan.moved && !plan.lengthChanged) return { ok: false, status: 400, error: 'This is the time the student asked for. Approve it instead.' };
  const expiresAt = offerDeadline(apt.date, plan.time);
  if (expiresAt.getTime() <= nowMs) {
    return { ok: false, status: 400, error: 'This time starts in less than 1 hour, so the student could not answer in time. Choose a later start.' };
  }
  return { ok: true, time: plan.time, duration: plan.duration, expiresAt };
}

/** The approval differs from what the student asked for, so it must be offered instead. */
const needsOffer = (plan) => Boolean(plan && (plan.moved || plan.lengthChanged));

// "3:30 PM" or, when the lengths differ, "3:30 PM for 30 minutes".
const describe = (time, duration, showLength) => (showLength ? `${clock(time)} for ${lengthText(duration)}` : clock(time));

/** The notice the student gets when a time is offered (owner's wording, Doc 5 Q4). */
function offerNotice({ facultyName, apt, offer }) {
  const lengths = (Number(offer.duration) || 60) !== (Number(apt.duration) || 60);
  return {
    title: 'New time offered',
    message: `${facultyName || 'Your instructor'} offered ${describe(offer.time, offer.duration, lengths)} instead of ${describe(apt.time, apt.duration, lengths)} on ${day(apt.date)}. Please accept or decline by ${clock(manilaHHMM(offer.expiresAt))}.`,
  };
}

const offeredText = (apt) => `${clock(apt.offer.time)} on ${day(apt.date)}`;

function acceptedNotice(apt) {
  return { title: 'Offered time accepted', message: `${apt.studentName} accepted the time you offered: ${offeredText(apt)} (${lengthText(apt.offer.duration)}).` };
}
function declinedNotice(apt) {
  return { title: 'Offered time declined', message: `${apt.studentName} declined the time you offered (${offeredText(apt)}). The request is closed.` };
}
/** Both notices when an offer runs out unanswered: [toStudent, toFaculty]. */
function expiredNotices(apt) {
  return [
    { title: 'Offer expired', message: `You did not answer the new time offered (${offeredText(apt)}), so the request was closed. Please choose another slot.` },
    { title: 'Offer expired', message: `${apt.studentName} did not answer the time you offered (${offeredText(apt)}), so the request was closed.` },
  ];
}
// ---- An offer that is no longer free (owner decision Dec 10 2026) ------------------------------------------------
// Any change can make an offered time stop being free: a class saved over it, consultation hours changed or removed,
// a posted meeting or leave, another schedule set active, Alternate weekly turned on or off, an import. The offer is
// then withdrawn at once and both people are told; the request stays Pending.
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * Why an open offer's time is no longer free, or null while it still is.
 *   ctx.official / ctx.added / ctx.classes: the rows in use on the request's date (schedule tab and week already applied)
 *   ctx.taken:   approved appointments plus times held by other open offers (withHeldOffers), any date
 *   ctx.notices: posted meetings and leave { type, startAt, endAt } (only IN_MEETING / ON_LEAVE count)
 * Returns 'CLASS' | 'NOTICE' | 'TAKEN' | 'HOURS' | null.
 */
function offerProblem(apt, { official = [], added = [], classes = [], taken = [], notices = [] } = {}) {
  const date = apt.date, time = apt.offer.time, minutes = Number(apt.offer.duration) || 60;
  const s = toMin(time), e = s + minutes, dow = dayOfWeekOf(date);
  if (classes.some(c => Number(c.dayOfWeek) === dow && toMin(c.startTime) < e && s < toMin(c.endTime))) return 'CLASS';
  const from = startMoment(date, time).getTime(), to = from + minutes * 60000;
  if (notices.some(n => BOOKING_BLOCKING.includes(n.type) && new Date(n.startAt).getTime() < to && from < new Date(n.endAt).getTime())) return 'NOTICE';
  const mine = (a) => String(a._id) === String(apt._id) || String(a.heldFor || '') === String(apt._id);
  if (taken.some(a => a.date === date && a.status === 'APPROVED' && !mine(a) && toMin(a.time) < e && s < toMin(a.time) + (Number(a.duration) || 60))) return 'TAKEN';
  // Bookable time: the consultation hours (official + added) joined with the weekday vacant window.
  if (availableWindow({ date, time, official, added, classes: [], appointments: [] }).minutes < minutes) return 'HOURS';
  return null;
}

const WHY = {
  CLASS: 'now falls in a class',
  NOTICE: 'now falls in a posted meeting or leave',
  HOURS: 'is no longer in the consultation hours',
  TAKEN: 'is no longer free',
};
/** Both notices when an offer is withdrawn: [toStudent, toFaculty] (owner's wording, Dec 10 2026; "faculty member"). */
function withdrawnNotices(apt, facultyName, problem) {
  const when = `${clock(apt.offer.time)} on ${shortDay(apt.date)}`;
  const why = WHY[problem] || WHY.TAKEN;
  return [
    { title: 'Offered time withdrawn', message: `The time ${facultyName || 'the faculty member'} offered (${when}) ${why}, so the offer was withdrawn. The faculty member may offer you another time or reject the request.` },
    { title: 'Offered time withdrawn', message: `The time you offered ${apt.studentName || 'the student'} (${when}) ${why}, so the offer was withdrawn. You may offer another time or reject the request.` },
  ];
}
/** The History reason for a withdrawn offer. */
const withdrawnReason = (problem) => `The offered time ${WHY[problem] || WHY.TAKEN}.`;

const declineReason = (apt) => `The student declined the offered time (${clock(apt.offer.time)}).`;
const expiredReason = (apt) => `The student did not answer the offered time (${clock(apt.offer.time)}) in time.`;

module.exports = {
  OFFER_ANSWER_HOURS, OFFER_STATUS, hasOffer, isOfferOpen, isOfferExpired, offerDeadline, currentStart,
  heldOffers, withHeldOffers, planOffer, needsOffer, offerNotice, acceptedNotice, declinedNotice, expiredNotices,
  declineReason, expiredReason, offerProblem, withdrawnNotices, withdrawnReason,
};
