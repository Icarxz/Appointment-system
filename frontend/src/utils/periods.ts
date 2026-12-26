// The History period control: turn "a week / month / year / semester / academic year / custom range" into
// { from, to } dates ('YYYY-MM-DD', Manila calendar days) plus a label for the screen.
// The server already filters by from/to, so this is all the period control needs.
import { addDaysIso, manilaToday, mondayOf, weekLabel } from './weekUtils.ts';

export type PeriodKind = 'all' | 'week' | 'month' | 'year' | 'semester' | 'academicYear' | 'custom';

export interface Period {
  kind: PeriodKind;
  anchor: string; // a day inside the period
  customFrom: string;
  customTo: string;
}

// One row of GET /api/terms/calendar
export interface CalendarTerm {
  academicYear: string;
  name: string;
  startDate: string;
  endDate: string;
  source: 'default' | 'admin';
  overridden: boolean; // a default semester an Admin term overlaps
}

export interface PeriodRange {
  from: string;
  to: string;
  label: string;
}

// A period of this kind around today (Manila).
export const newPeriod = (kind: PeriodKind = 'all'): Period => ({ kind, anchor: manilaToday(), customFrom: '', customTo: '' });

// The Consultation Log and History start on the current month, and Refresh goes back to it (CCIS Sync 13 follow-up).
export const thisMonth = (): Period => newPeriod('month');
// Still the month of today: nothing for Refresh to undo.
export const isThisMonth = (p: Period): boolean => p.kind === 'month' && p.anchor.slice(0, 7) === manilaToday().slice(0, 7);

export const PERIOD_KINDS:{ kind: PeriodKind; label: string }[] = [
  { kind: 'all', label: 'All dates' },
  { kind: 'week', label: 'Week' },
  { kind: 'month', label: 'Month' },
  { kind: 'year', label: 'Year' },
  { kind: 'semester', label: 'Semester' },
  { kind: 'academicYear', label: 'Academic year' },
  { kind: 'custom', label: 'Custom' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n: number) => String(n).padStart(2, '0');
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate(); // month is 1-12

// The semesters the control steps through: every term except defaults an Admin term replaced.
export function semesterList(calendar: CalendarTerm[]): CalendarTerm[] {
  return calendar.filter((t) => !t.overridden).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

// The term of one day: an Admin term first, then the default semester (overridden or not), else none.
// Same rule as the server's termForDate.
export function termOn(day: string, calendar: CalendarTerm[]): CalendarTerm | null {
  const covers = (t: CalendarTerm) => t.startDate <= day && day <= t.endDate;
  return calendar.find((t) => t.source === 'admin' && covers(t)) || calendar.find((t) => t.source === 'default' && covers(t)) || null;
}

// Index in semesterList of the semester shown for this day: the one covering it, or the
// last one that started before it (a day between terms), or the first one.
function semesterIndex(day: string, list: CalendarTerm[]): number {
  const covering = list.findIndex((t) => t.startDate <= day && day <= t.endDate);
  if (covering >= 0) return covering;
  let before = -1;
  list.forEach((t, i) => { if (t.startDate <= day) before = i; });
  return before >= 0 ? before : 0;
}

const academicYearName = (startYear: number) => `${startYear}-${startYear + 1}`;

// The first day of the academic year that starts in this calendar year: August 1, or earlier when one
// of its Admin terms starts earlier, or later when an Admin term of the year before still runs on that day.
function academicYearStart(startYear: number, calendar: CalendarTerm[]): string {
  const adminTerms = calendar.filter((t) => t.source === 'admin');
  const own = adminTerms.filter((t) => t.academicYear === academicYearName(startYear)).map((t) => t.startDate);
  const start = [`${startYear}-08-01`, ...own].sort()[0];
  const running = adminTerms.find((t) => t.academicYear === academicYearName(startYear - 1) && t.startDate <= start && start <= t.endDate);
  return running ? addDaysIso(running.endDate, 1) : start;
}

// The calendar year in which the academic year of this day started.
function academicStartYear(day: string, calendar: CalendarTerm[]): number {
  const year = Number(day.slice(0, 4));
  return academicYearStart(year, calendar) <= day ? year : year - 1;
}

export function periodRange(period: Period, calendar: CalendarTerm[]): PeriodRange {
  const { kind, anchor } = period;
  if (kind === 'all') return { from: '', to: '', label: 'All dates' };
  if (kind === 'custom') {
    let [from, to] = [period.customFrom || '', period.customTo || ''];
    if (from && to && from > to) [from, to] = [to, from];
    const label = from && to ? `${longDate(from)} – ${longDate(to)}`
      : from ? `From ${longDate(from)}`
        : to ? `Until ${longDate(to)}` : 'All dates';
    return { from, to, label };
  }
  if (kind === 'week') {
    const from = mondayOf(anchor);
    return { from, to: addDaysIso(from, 6), label: weekLabel(from) };
  }
  const year = Number(anchor.slice(0, 4));
  if (kind === 'month') {
    const month = Number(anchor.slice(5, 7));
    return {
      from: `${year}-${pad(month)}-01`,
      to: `${year}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`,
      label: `${MONTHS[month - 1]} ${year}`,
    };
  }
  if (kind === 'year') return { from: `${year}-01-01`, to: `${year}-12-31`, label: String(year) };
  if (kind === 'academicYear') {
    // Up to the day before the next one starts, so the May to July break is in the year that is ending.
    const start = academicStartYear(anchor, calendar);
    return {
      from: academicYearStart(start, calendar),
      to: addDaysIso(academicYearStart(start + 1, calendar), -1),
      label: `Academic year ${academicYearName(start)}`,
    };
  }
  const list = semesterList(calendar);
  if (!list.length) return { from: '', to: '', label: 'Loading semesters…' };
  const term = list[semesterIndex(anchor, list)];
  return { from: term.startDate, to: term.endDate, label: `${term.name} ${term.academicYear}` };
}

// Whether this is the period "now" (the one the This week / This semester link goes to). On a day between
// two semesters that is the last semester, although today is not in it.
export function isCurrentPeriod(period: Period, calendar: CalendarTerm[], today: string): boolean {
  const shown = periodRange(period, calendar);
  const current = periodRange({ ...period, anchor: today }, calendar);
  return shown.from === current.from && shown.to === current.to;
}

export function canShift(period: Period, delta: number, calendar: CalendarTerm[]): boolean {
  if (period.kind === 'all' || period.kind === 'custom') return false;
  if (period.kind !== 'semester') return true;
  const list = semesterList(calendar);
  const next = semesterIndex(period.anchor, list) + delta;
  return list.length > 0 && next >= 0 && next < list.length;
}

// The same kind of period, delta steps earlier (negative) or later (positive).
export function shiftPeriod(period: Period, delta: number, calendar: CalendarTerm[]): Period {
  if (!canShift(period, delta, calendar)) return period;
  const { kind, anchor } = period;
  if (kind === 'week') return { ...period, anchor: addDaysIso(anchor, 7 * delta) };
  const year = Number(anchor.slice(0, 4));
  if (kind === 'year') return { ...period, anchor: `${year + delta}-01-01` };
  if (kind === 'academicYear') return { ...period, anchor: academicYearStart(academicStartYear(anchor, calendar) + delta, calendar) };
  if (kind === 'month') {
    const index = year * 12 + Number(anchor.slice(5, 7)) - 1 + delta;
    return { ...period, anchor: `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01` };
  }
  const list = semesterList(calendar);
  return { ...period, anchor: list[semesterIndex(anchor, list) + delta].startDate };
}
