// The overlap rule and entry check for schedule entries (CCIS SYNC Doc 1 section 7, Doc 3). Browser twin of
// backend/utils/scheduleRules.js: both run backend/utils/scheduleRules.fixtures.json in their tests, so the two cannot
// drift apart. Change the fixture first, then both copies. The server re-checks everything on save.
//
// Two entries CONFLICT only if: same day, times overlap (back-to-back is fine), and their sets meet
// (A with A, B with B, every week with anything; A and B never conflict). Every pair of entry types counts.
// Added hours (Doc 3): any day, Saturday and Sunday included; "Every week" (repeat true) or "This week only"
// (repeat false + date; the day comes from the date). Two one-time entries on different dates never conflict; a
// one-time entry is checked against weekly entries of its day in every set (the rule has no calendar).
// Set A / Set B off (Doc 3 Q6): the kept set applies every week, the other set is on standby (effectiveSet / inEffect).

import { CLASS_DAYS, CONSULTATION_DAYS } from './daySettings.ts';

export type EntryType = 'class' | 'consultation' | 'added';
export type WeekSet = 'ALL' | 'A' | 'B';
export const WEEK_SETS: readonly WeekSet[] = ['ALL', 'A', 'B'];

export interface RuleEntry {
  type?: EntryType;
  dayOfWeek: number | string;
  startTime: string;
  endTime: string;
  weekSet?: WeekSet | string;
  subject?: string;
  room?: string;
  repeat?: boolean;       // added hours only: false = "This week only"
  date?: string | null;   // added hours only: the date of a "This week only" entry (YYYY-MM-DD)
}

export interface SemesterMode { alternation: boolean; keepSet?: 'A' | 'B' | null }

export const STEP = 30;
export const FIRST_MINUTE = 7 * 60;
export const LAST_MINUTE = 19 * 60;
export const ADDED_FIRST_MINUTE = 450; // 7:30 AM: added hours keep the booking window they always had
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TYPE_LABEL: Record<EntryType, string> = { class: 'class', consultation: 'consultation hours', added: 'added consultation hours' };

export const minutes = (t: unknown): number =>
  (typeof t === 'string' && TIME_RE.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
const fmt12 = (t: string): string => {
  const m = minutes(t); const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
export const setOf = (e: { weekSet?: string } | null | undefined): WeekSet =>
  (e && (WEEK_SETS as readonly string[]).includes(e.weekSet || '') ? e.weekSet as WeekSet : 'ALL');

export const isDate = (d: unknown): d is string =>
  typeof d === 'string' && DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
export const dayOfDate = (d: string): number => new Date(`${d}T00:00:00Z`).getUTCDay();
/** "This week only" added hours: repeat false with a date. */
export const isOneTime = (e: Partial<RuleEntry> | null | undefined): boolean => Boolean(e) && e!.repeat === false && isDate(e!.date);
/** A one-time entry whose date is before `today` is over (it stays in the history only). */
export const isExpired = (e: Partial<RuleEntry>, today: string): boolean => isOneTime(e) && String(e.date) < today;

export function setsIntersect(a: WeekSet = 'ALL', b: WeekSet = 'ALL'): boolean {
  if (a === 'ALL' || b === 'ALL') return true;
  return a === b;
}

export function entriesConflict(x: RuleEntry | null | undefined, y: RuleEntry | null | undefined): boolean {
  if (!x || !y) return false;
  if (isOneTime(x) && isOneTime(y) && x.date !== y.date) return false;
  if (Number(x.dayOfWeek) !== Number(y.dayOfWeek)) return false;
  const xs = minutes(x.startTime), xe = minutes(x.endTime), ys = minutes(y.startTime), ye = minutes(y.endTime);
  if ([xs, xe, ys, ye].some(Number.isNaN) || xe <= xs || ye <= ys) return false;
  if (!(xs < ye && ys < xe)) return false;
  if (isOneTime(x) || isOneTime(y)) return true;
  return setsIntersect(setOf(x), setOf(y));
}

/**
 * The set an entry applies in for a semester: its own while Set A / Set B is on; with it off, 'ALL' for every-week
 * entries and the kept set, and null for the other set (on standby). Off with no kept set reads everything as every week.
 */
export function effectiveSet(entry: { weekSet?: string }, mode: SemesterMode): WeekSet | null {
  const s = setOf(entry);
  if (mode.alternation) return s;
  if (s === 'ALL' || !mode.keepSet || s === mode.keepSet) return 'ALL';
  return null;
}
/** The entries in effect, each with its effective weekSet; standby entries are left out. */
export function inEffect<T extends { weekSet?: string }>(entries: readonly T[], mode: SemesterMode): T[] {
  const out: T[] = [];
  for (const e of entries) {
    const set = effectiveSet(e, mode);
    if (set) out.push(set === setOf(e) ? e : { ...e, weekSet: set });
  }
  return out;
}

/** Every conflicting pair, by index (i < j). */
export function findConflicts(entries: readonly RuleEntry[]): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (entriesConflict(entries[i], entries[j])) pairs.push([i, j]);
    }
  }
  return pairs;
}

export function describe(e: RuleEntry): string {
  const what = e.type === 'class' ? (e.subject || 'a class') : (e.type ? TYPE_LABEL[e.type] : 'another entry');
  const set = setOf(e) === 'ALL' || isOneTime(e) ? '' : ` (Set ${setOf(e)})`;
  const when = isOneTime(e) ? `${DAY_NAMES[Number(e.dayOfWeek)] || ''} ${e.date} only` : DAY_NAMES[Number(e.dayOfWeek)] || '';
  return `${what}${set}, ${when} ${fmt12(e.startTime)} - ${fmt12(e.endTime)}`;
}

const parseDay = (raw: unknown): number => {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '') return Number(raw);
  return NaN;
};
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export type ShapeResult = { ok: true; value: RuleEntry & { dayOfWeek: number; weekSet: WeekSet } } | { ok: false; error: string };

/** Checks one entry on its own (grid, range, end after start, day for the type, required fields). */
export function validateEntryShape(type: EntryType, raw: Partial<RuleEntry> | null | undefined): ShapeResult {
  const dayOfWeek = parseDay(raw && raw.dayOfWeek);
  const startTime = raw && raw.startTime;
  const endTime = raw && raw.endTime;
  const rawSet = raw && raw.weekSet;
  const weekSet = (rawSet === undefined || rawSet === null || rawSet === '' ? 'ALL' : rawSet) as WeekSet;
  if (!(WEEK_SETS as readonly string[]).includes(weekSet)) return { ok: false, error: 'Choose Every week, Set A or Set B.' };
  const value: RuleEntry & { dayOfWeek: number; weekSet: WeekSet } = { dayOfWeek, startTime: String(startTime), endTime: String(endTime), weekSet };
  const isDay = (d: number) => Number.isInteger(d) && (CLASS_DAYS as readonly number[]).includes(d);
  if (type === 'class') {
    value.subject = text(raw && raw.subject, 100);
    value.room = text(raw && raw.room, 60);
    if (!value.subject) return { ok: false, error: 'Subject is required.' };
    if (!value.room) return { ok: false, error: 'Room is required.' };
    if (!isDay(dayOfWeek)) return { ok: false, error: 'Day must be Sunday to Saturday.' };
  } else if (type === 'added') {
    value.repeat = !(raw && (raw.repeat === false || (raw.repeat as unknown) === 'false'));
    value.date = null;
    if (!value.repeat) {
      if (!isDate(raw && raw.date)) return { ok: false, error: 'Choose the date for "This week only" hours.' };
      value.date = raw!.date as string;
      value.dayOfWeek = dayOfDate(value.date);
      value.weekSet = 'ALL';
    } else if (!isDay(dayOfWeek)) {
      return { ok: false, error: 'Day must be Sunday to Saturday.' };
    }
  } else if (!Number.isInteger(dayOfWeek) || !(CONSULTATION_DAYS as readonly number[]).includes(dayOfWeek)) {
    return { ok: false, error: 'Consultation hours are only available Monday to Friday.' };
  }
  const s = minutes(startTime), e = minutes(endTime);
  if (Number.isNaN(s) || Number.isNaN(e)) return { ok: false, error: 'Start and end must be times like 09:30.' };
  if (s % STEP || e % STEP) return { ok: false, error: 'Times must be on the hour or half hour.' };
  if (e <= s) return { ok: false, error: 'The end time must be after the start time.' };
  const first = type === 'added' ? ADDED_FIRST_MINUTE : FIRST_MINUTE;
  if (s < first || e > LAST_MINUTE) {
    return { ok: false, error: type === 'added' ? 'Added hours must fall between 7:30 AM and 7:00 PM.' : `${type === 'class' ? 'Classes' : 'Consultation hours'} must fall between 7:00 AM and 7:00 PM.` };
  }
  return { ok: true, value };
}

// Weekly official consultation total (mirrors backend utils/consultationHoursRule.js): exactly 240 minutes for
// everyone, the Dean included (Doc 3 Q1). With alternation, a Set A week (every-week + A) and a Set B week
// (every-week + B) must each pass. Pass the entries in effect (inEffect), so standby entries are not counted.
export const WEEKLY_MINUTES = 240;
export function hoursTotalError(_role: string, total: number): string | null {
  if (total !== WEEKLY_MINUTES) return `Consultation hours must total exactly 4 hours per week. Currently: ${(total / 60).toFixed(1)} hours.`;
  return null;
}
const length = (h: RuleEntry): number => Math.max(0, minutes(h.endTime) - minutes(h.startTime)) || 0;
export function weeklyTotalsError(role: string, hours: readonly RuleEntry[], alternation: boolean): string | null {
  const sum = (pred: (h: RuleEntry) => boolean) => hours.filter(pred).reduce((t, h) => t + length(h), 0);
  if (!alternation) return hoursTotalError(role, sum(() => true));
  for (const set of ['A', 'B'] as const) {
    const err = hoursTotalError(role, sum(h => setOf(h) === 'ALL' || setOf(h) === set));
    if (err) return `In Set ${set} weeks: ${err}`;
  }
  return null;
}

export function appliesInWeek(entry: { weekSet?: string; repeat?: boolean; date?: string | null }, weekSetOfDate: WeekSet | null): boolean {
  if (!weekSetOfDate || weekSetOfDate === 'ALL' || isOneTime(entry as Partial<RuleEntry>)) return true;
  return setOf(entry) === 'ALL' || setOf(entry) === weekSetOfDate;
}
