// Pure time rules for appointments (date "YYYY-MM-DD" and time "HH:MM" are Manila time, UTC+8).

const BOOKING_LEAD_HOURS = 1;  // students may request up to 1 hour before the start
const CANCEL_CUTOFF_HOURS = 1; // students and faculty may cancel up to 1 hour before the start
const REMINDER_MINUTES = 30;   // upcoming-consultation reminder
const MISS_GRACE_MINUTES = 30; // nobody can mark a consultation as missed until this long after its start
const OUTCOME_PROMPT_HOURS = 1; // "Did this take place?" goes to both people this long after the slot ends, if nobody has recorded an outcome
const CORRECTION_HOURS = 24;   // after a miss is marked, the faculty member may still correct it (sign it off as completed) for this long

const startMoment = (date, time) => new Date(`${date}T${time}:00+08:00`);
const minutesUntil = (date, time, nowMs = Date.now()) => (startMoment(date, time).getTime() - nowMs) / 60000;
// A time can still be requested, or a group session still joined (owner decision, Dec 12, 2026).
const requestsOpen = (date, time, nowMs = Date.now()) => minutesUntil(date, time, nowMs) >= BOOKING_LEAD_HOURS * 60;

// A request nobody answered by its start time: the system rejects it.
const isPendingExpired = (apt, nowMs = Date.now()) => apt.status === 'PENDING' && minutesUntil(apt.date, apt.time, nowMs) <= 0;

// True when the start is still ahead but at most `minutes` away (reminder window).
const inReminderWindow = (apt, nowMs = Date.now(), minutes = REMINDER_MINUTES) => {
  const m = minutesUntil(apt.date, apt.time, nowMs);
  return m > 0 && m <= minutes;
};

// A consultation can be signed off (completed) only once its start time has arrived.
const hasStarted = (apt, nowMs = Date.now()) => minutesUntil(apt.date, apt.time, nowMs) <= 0;

// A miss (Missed by Student or Missed by Faculty) may be marked once the grace period after the start has passed.
const canMarkMissed = (apt, nowMs = Date.now()) => minutesUntil(apt.date, apt.time, nowMs) <= -MISS_GRACE_MINUTES;
// A marked miss (MISSED (STUDENT) or MISSED (FACULTY)) can be corrected by signing off the consultation, for 24 hours after it
// was marked. Older records without missedAt fall back to the last update time. A miss the STUDENT reported is never corrected
// this way: the faculty member could otherwise erase a report about themselves.
const isMissed = (apt) => apt.status === 'MISSED (STUDENT)' || apt.status === 'MISSED (FACULTY)';
const canCorrectMiss = (apt, nowMs = Date.now()) => {
  if (!isMissed(apt) || apt.missedBy === 'STUDENT') return false;
  const since = apt.missedAt || apt.updatedAt;
  if (!since) return false;
  return nowMs - new Date(since).getTime() <= CORRECTION_HOURS * 3600000;
};

// When the booked slot ends (a Date), and whether the "Did this take place?" reminder is due: an APPROVED consultation, not yet
// reminded, whose end plus OUTCOME_PROMPT_HOURS has passed.
const endMoment = (apt) => new Date(startMoment(apt.date, apt.time).getTime() + (Number(apt.duration) || 60) * 60000);
const isOutcomePromptDue = (apt, nowMs = Date.now()) =>
  apt.status === 'APPROVED' && !apt.outcomePromptSent && nowMs >= endMoment(apt).getTime() + OUTCOME_PROMPT_HOURS * 3600000;

// The moment a miss can first be marked (a Date), for the message "you can mark it from 9:30 AM".
const missOpensAt = (apt) => new Date(startMoment(apt.date, apt.time).getTime() + MISS_GRACE_MINUTES * 60000);

// Cancelling (student or faculty) is allowed until CANCEL_CUTOFF_HOURS before the start.
const canCancel = (apt, nowMs = Date.now()) => minutesUntil(apt.date, apt.time, nowMs) >= CANCEL_CUTOFF_HOURS * 60;

// Why an unanswered request is rejected when its start time arrives. If another student's APPROVED consultation covers
// any part of the requested time, say so; otherwise it simply was not answered. (The text is shown to the student in
// View Details; frontend/src/components/appointmentStatus.ts keeps a copy of the first one.)
const EXPIRY_REASON_TAKEN = 'Another student\'s request for this time was accepted.';
const EXPIRY_REASON_NO_RESPONSE = 'No response from the faculty member before the requested time.';
// approvedSameDay: the faculty member's APPROVED appointments on the request's date [{ time, duration }].
function expiryReason(apt, approvedSameDay = []) {
  const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  const s = toMin(apt.time), e = s + (Number(apt.duration) || 60);
  const taken = approvedSameDay.some(a => { const as = toMin(a.time); return s < as + (Number(a.duration) || 60) && as < e; });
  return taken ? EXPIRY_REASON_TAKEN : EXPIRY_REASON_NO_RESPONSE;
}

module.exports = { requestsOpen, EXPIRY_REASON_TAKEN, EXPIRY_REASON_NO_RESPONSE, expiryReason, BOOKING_LEAD_HOURS, CANCEL_CUTOFF_HOURS, REMINDER_MINUTES, MISS_GRACE_MINUTES, CORRECTION_HOURS, OUTCOME_PROMPT_HOURS, endMoment, isOutcomePromptDue, isMissed, canCorrectMiss, canMarkMissed, missOpensAt, startMoment, minutesUntil, isPendingExpired, inReminderWindow, canCancel, hasStarted };
