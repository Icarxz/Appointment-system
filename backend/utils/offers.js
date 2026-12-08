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
const declineReason = (apt) => `The student declined the offered time (${clock(apt.offer.time)}).`;
const expiredReason = (apt) => `The student did not answer the offered time (${clock(apt.offer.time)}) in time.`;

module.exports = {
  OFFER_ANSWER_HOURS, OFFER_STATUS, hasOffer, isOfferOpen, isOfferExpired, offerDeadline, currentStart,
  heldOffers, withHeldOffers, planOffer, needsOffer, offerNotice, acceptedNotice, declinedNotice, expiredNotices,
  declineReason, expiredReason,
};
