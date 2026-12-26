// CCIS Sync 17: what the details panel and the request list show about a new time offered for an approved consultation
// appointment. The server decides (backend/routes/reschedule.js); this only reads the appointment it sends.
import { TERMS } from './terms.ts';

export interface RescheduleOffer {
  state?: 'OPEN' | 'DECLINED';
  date?: string; time?: string; duration?: number; reason?: string; expiresAt?: string;
}
export interface RescheduleApt {
  _id: string; status: string; date: string; time: string; duration?: number;
  facultyId?: string | { _id?: string } | null; studentId?: string | { _id?: string } | null;
  reschedule?: RescheduleOffer | null;
  /** For the faculty member: an open offer on another student of the same group session (server, GET /appointment/:id). */
  groupOffer?: RescheduleOffer | null;
}

/** Same limits as the server: answer by 1 hour before the earlier start; the student needs 30 minutes to answer. */
export const OFFER_ANSWER_HOURS = 1;
export const MIN_ANSWER_MINUTES = 30;
const CHOOSE_CUTOFF_HOURS = 1; // choose and cancel close 1 hour before the start, like a normal cancel

export type RescheduleView =
  | { kind: 'none' }
  | { kind: 'canOffer'; declined: boolean }  // faculty member: "Reschedule"; declined: the student declined an earlier one
  | { kind: 'waiting'; offered: string; by: string } // faculty member: waiting for the student
  | { kind: 'answer'; offered: string; by: string; reason: string } // student: "Accept new time" / "Decline"
  | { kind: 'choose' };                      // student declined: "Choose another time" / "Cancel the consultation"

const idOf = (v: RescheduleApt['facultyId']) => (v && typeof v === 'object' ? String(v._id || '') : String(v || ''));
const startMs = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).getTime();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clock = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
/** "Dec 9, 3:30 PM" (the owner's wording, Q6). */
export const shortWhen = (date: string, time: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${clock(time)}`;
/** The answer deadline in Manila time: "1:30 PM", or "Dec 8, 1:30 PM" when it is not on `sameDate`. */
export function deadlineText(expiresAt: string, sameDate: string): string {
  const iso = new Date(new Date(expiresAt).getTime() + 8 * 36e5).toISOString(); // Manila is UTC+8 all year
  const date = iso.slice(0, 10); const time = iso.slice(11, 16);
  return date === sameDate ? clock(time) : shortWhen(date, time);
}

export function rescheduleView(apt: RescheduleApt, viewer: { id: string; role: string }, nowMs = Date.now()): RescheduleView {
  if (!apt || apt.status !== 'APPROVED') return { kind: 'none' };
  const untilStart = startMs(apt.date, apt.time) - nowMs;
  if (!(untilStart > 0)) return { kind: 'none' };
  const offer = apt.reschedule && apt.reschedule.state ? apt.reschedule : null;
  const open = !!offer && offer.state === 'OPEN' && !!offer.expiresAt && new Date(offer.expiresAt).getTime() > nowMs;
  const offered = offer && offer.date && offer.time ? shortWhen(offer.date, offer.time) : '';
  const by = open && offer?.expiresAt ? deadlineText(offer.expiresAt, apt.date) : '';

  const isOwner = (viewer.role === 'FACULTY' || viewer.role === 'DEAN') && idOf(apt.facultyId) === viewer.id;
  if (isOwner) {
    if (open) return { kind: 'waiting', offered, by };
    const group = apt.groupOffer;
    if (group && group.date && group.time && group.expiresAt && new Date(group.expiresAt).getTime() > nowMs) {
      return { kind: 'waiting', offered: shortWhen(group.date, group.time), by: deadlineText(group.expiresAt, apt.date) };
    }
    // The earliest answer deadline is 1 hour before the start: show the button only while 30 minutes are left before it.
    if (untilStart < (OFFER_ANSWER_HOURS * 60 + MIN_ANSWER_MINUTES) * 6e4) return { kind: 'none' };
    return { kind: 'canOffer', declined: offer?.state === 'DECLINED' };
  }
  const isStudent = viewer.role === 'STUDENT' && idOf(apt.studentId) === viewer.id;
  if (isStudent) {
    if (open) return { kind: 'answer', offered, by, reason: offer?.reason || '' };
    if (offer?.state === 'DECLINED' && untilStart >= CHOOSE_CUTOFF_HOURS * 36e5) return { kind: 'choose' };
  }
  return { kind: 'none' };
}

/** One line for the Status column of the request list ('' when there is nothing to say). */
export function rescheduleNote(view: RescheduleView): string {
  switch (view.kind) {
    case 'answer': return `${TERMS.newTimeOffered}: ${view.offered}. Open View Details to accept or decline by ${view.by}.`;
    case 'choose': return `You declined the new time offered. Open View Details to ${TERMS.chooseAnotherTime.toLowerCase()} or cancel.`;
    case 'waiting': return `${TERMS.newTimeOffered}: ${view.offered}. Waiting for the student to accept or decline by ${view.by}.`;
    case 'canOffer': return view.declined ? 'The student declined the new time offered.' : '';
    default: return '';
  }
}

/** A time the server lists for the move: { date, time, duration, kind }. Grouped by date for the picker. */
export interface MoveTime { date: string; time: string; duration: number; kind: string }
const KIND_WORDS: Record<string, string> = { OFFICIAL: TERMS.hours, ADDED: 'added hours', VACANT: 'vacant time' };
export const timeLabel = (t: MoveTime) => `${clock(t.time)} to ${clock(minutesToTime(timeMinutes(t.time) + t.duration))} (${KIND_WORDS[t.kind] || TERMS.hours})`;
const timeMinutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const minutesToTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export function byDate(times: MoveTime[]): { date: string; times: MoveTime[] }[] {
  const out: { date: string; times: MoveTime[] }[] = [];
  for (const t of times) {
    const last = out[out.length - 1];
    if (last && last.date === t.date) last.times.push(t); else out.push({ date: t.date, times: [t] });
  }
  return out;
}
export const timeKey = (t: { date: string; time: string }) => `${t.date} ${t.time}`;
