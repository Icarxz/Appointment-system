// CCIS Sync 18: the two dates of a request, written the same way on every screen, so they are never confused.
// - Consultation date: the day (and time) the consultation takes place. Shown in bold.
// - Requested on: when the student sent the request. Shown plain, smaller, with the time.
// All in Manila time. Pure functions, no imports but the glossary.
import { TERMS } from './terms.ts';

export const CONSULTATION_DATE = TERMS.consultationDate;
export const REQUESTED_ON = TERMS.requestedOn;

const isDay = (s?: string | null): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** "2027-01-12" -> "Tue, Jan 12, 2027". The day is read as written (no time zone shift). '' when there is no day. */
export const consultationDay = (date?: string | null): string => {
  const day = isDay(date) ? date : (date || '').slice(0, 10);
  if (!isDay(day)) return '';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

/** "13:20" -> "1:20 PM". */
export const clockTime = (time?: string | null): string => {
  const [h, m] = String(time || '').split(':').map(Number);
  if (!time || Number.isNaN(h)) return '';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

/** "2027-01-12", "09:00" -> "Tue, Jan 12, 2027, 9:00 AM" (the time is left out when there is none). */
export const consultationWhen = (date?: string | null, time?: string | null): string =>
  [consultationDay(date), clockTime(time)].filter(Boolean).join(', ');

/** A timestamp -> "Jan 8, 2027, 2:15 PM" in Manila time. '' for old records without one. */
export const requestedOnText = (createdAt?: string | Date | null): string => {
  if (!createdAt) return '';
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila' });
};

/** A day ("YYYY-MM-DD", already in Manila time) as a list heading: "Requested on Jan 8, 2027". */
export const requestedOnHeading = (day?: string | null): string =>
  isDay(day) ? `${REQUESTED_ON} ${new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}` : '';

// The "Consultation date: Tue, Jan 12, 2027, 9:00 AM" part of a notice (written by consultationDateLine in
// backend/utils/notify.js; the email uses the same pattern in backend/utils/mailer.js).
const CONSULTATION_DATE_PATTERN = /Consultation date: [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M/;

/** Splits a notice around its consultation date so the bell can show that part in bold. null when there is none. */
export const splitConsultationDate = (message?: string | null): { before: string; date: string; after: string } | null => {
  const text = String(message || '');
  const m = CONSULTATION_DATE_PATTERN.exec(text);
  if (!m) return null;
  return { before: text.slice(0, m.index), date: m[0], after: text.slice(m.index + m[0].length) };
};
