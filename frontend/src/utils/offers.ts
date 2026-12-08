// Offering a different time (CCIS SYNC Doc 5, owner decisions Dec 8 2026). Wording shown on the request rows, the
// faculty answer bar and the details drawer. Pure: no React, no imports, so the tests can load it directly.
//  - F1 / F2: a start or length different from what the student asked for is never approved directly; the faculty
//    member offers it, and the request stays Pending until the student accepts or declines.
//  - Q2: the offer is open until 1 hour before the offered start (the server closes it then).
// Must match backend/utils/offers.js.

export interface Offer { time: string; duration?: number; expiresAt: string; offeredAt?: string }

export interface OfferFields {
  status: string;
  date: string;
  time: string;
  duration?: number;
  offer?: Offer | null;
  /** Set once an offer was accepted (or, on older records, when the professor approved another start). */
  requestedTime?: string;
  requestedDuration?: number;
  offerExpired?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "15:30" -> "3:30 PM" */
export const clock = (t?: string): string => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m || 0)} ${h >= 12 ? 'PM' : 'AM'}`;
};
/** 60 -> "1 hour", 30 -> "30 minutes", 90 -> "1 hr 30 min" (same words as the server's notices). */
export const lengthText = (minutes?: number): string => {
  const n = Number(minutes) || 60;
  if (n % 60 === 0) return `${n / 60} hour${n > 60 ? 's' : ''}`;
  return n > 60 ? `${Math.floor(n / 60)} hr ${n % 60} min` : `${n} minutes`;
};
/** The Manila clock time of a moment: an ISO string -> "14:30". */
const manilaHHMM = (iso: string): string => new Date(new Date(iso).getTime() + 8 * 3600 * 1000).toISOString().slice(11, 16);

const len = (m?: number) => Number(m) || 60;

/** A Pending request whose offered time still waits for the student's answer. */
export const isOfferOpen = (apt: OfferFields, nowMs: number = Date.now()): boolean =>
  apt.status === 'PENDING' && !!apt.offer?.time && new Date(apt.offer.expiresAt).getTime() > nowMs;

/** The start that matters now: the offered start while an offer waits, otherwise the request's own start. */
export const currentStart = (apt: OfferFields): string => (apt.status === 'PENDING' && apt.offer?.time ? apt.offer.time : apt.time);

/** "3:30 PM", or "3:30 PM, 30 minutes" when the offered length differs from the one asked for. */
export const offeredText = (apt: OfferFields): string => {
  if (!apt.offer) return '';
  const lengthDiffers = len(apt.offer.duration) !== len(apt.duration);
  return lengthDiffers ? `${clock(apt.offer.time)}, ${lengthText(apt.offer.duration)}` : clock(apt.offer.time);
};

/** The deadline to answer, "2:30 PM" (1 hour before the offered start). */
export const answerBy = (apt: OfferFields): string => (apt.offer ? clock(manilaHHMM(apt.offer.expiresAt)) : '');

/** The Status badge text: an open offer reads differently to the student and to the professor. */
export const offerBadge = (apt: OfferFields, role: string, nowMs: number = Date.now()): string => {
  if (!isOfferOpen(apt, nowMs)) return '';
  return role === 'STUDENT' ? 'New time offered' : "Waiting for the student's answer";
};

/** The line under the student's row: "New time offered: 3:30 PM. Please answer by 2:30 PM." */
export const studentOfferLine = (apt: OfferFields): string => `New time offered: ${offeredText(apt)}. Please answer by ${answerBy(apt)}.`;

/** The student's accept button: "Accept 3:30 PM". */
export const acceptLabel = (apt: OfferFields): string => `Accept ${apt.offer ? clock(apt.offer.time) : ''}`;

/** The faculty member's line while an offer waits: "Offered 3:30 PM (1 hour). Waiting for the student's answer until 2:30 PM." */
export const facultyWaitingLine = (apt: OfferFields): string =>
  apt.offer ? `Offered ${clock(apt.offer.time)} (${lengthText(apt.offer.duration)}). Waiting for the student's answer until ${answerBy(apt)}.` : '';

/** When the asked-for start is taken: "Student asked for 2:30 PM. That time is taken; the next free time is 3:30 PM." */
export const takenLine = (apt: OfferFields, windowStart?: string): string =>
  windowStart && windowStart !== apt.time
    ? `Student asked for ${clock(apt.time)}. That time is taken; the next free time is ${clock(windowStart)}.`
    : '';

/**
 * The faculty member's button: "Approve" only for exactly what the student asked for; otherwise an offer
 * ("Offer 3:30 PM", or "Offer 2:30 PM, 30 minutes" when the length differs).
 */
export const answerButton = (apt: OfferFields, start: string, length: number): { label: string; offer: boolean } => {
  const sameStart = start === apt.time;
  const sameLength = len(length) === len(apt.duration);
  if (sameStart && sameLength) return { label: 'Approve', offer: false };
  return { label: sameLength ? `Offer ${clock(start)}` : `Offer ${clock(start)}, ${lengthText(length)}`, offer: true };
};

/** For the drawer after an offer was accepted: "2:30 PM, 1 hour" (what the student first asked for). */
export const requestedText = (apt: OfferFields): string => {
  if (!apt.requestedTime) return '';
  return `${clock(apt.requestedTime)}, ${lengthText(apt.requestedDuration ?? apt.duration)}`;
};

/** True when the approved time or length differs from what the student first asked for. */
export const differsFromRequest = (apt: OfferFields): boolean =>
  !!apt.requestedTime && (apt.requestedTime !== apt.time || (apt.requestedDuration != null && len(apt.requestedDuration) !== len(apt.duration)));

/** How many requests wait for this student's answer (the My Requests badge). */
export const waitingForStudent = (rows: OfferFields[], nowMs: number = Date.now()): number => rows.filter(r => isOfferOpen(r, nowMs)).length;

/** How many requests wait for the professor's answer (the Requests badge): Pending without an open offer. */
export const waitingForFaculty = (rows: OfferFields[], nowMs: number = Date.now()): number =>
  rows.filter(r => r.status === 'PENDING' && !isOfferOpen(r, nowMs)).length;
