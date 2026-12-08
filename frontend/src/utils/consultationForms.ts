// The official Students' Consultation Form (VAA-FM-035) is one week of one faculty in one term.
// A longer range is a stack of weekly forms, never one long table:
//   - weeks run Monday to Sunday, by the consultation's scheduled date (the Date column)
//   - a week that crosses a term boundary (e.g. Dec 28 - Jan 3) is split into one form per term
//   - more than 15 consultations in a week continue on another sheet of 15 rows
//   - weeks without consultations are skipped unless includeEmpty is on
import { addDaysIso, mondayOf } from './weekUtils.ts';
import { termOn } from './periods.ts';
import type { CalendarTerm } from './periods.ts';

export const ROWS_PER_SHEET = 15;
export const MAX_FORMS = 160; // about three years of weekly forms; more would freeze the browser

export interface FormEntry {
  _id?: string;
  date?: string;
  time?: string;
  [key: string]: unknown;
}

export interface WeeklyForm<T extends FormEntry = FormEntry> {
  key: string;
  from: string; // first day this form covers (Monday, or the first day of a term inside the week)
  to: string;
  scheduleLabel: string; // "Nov 2 – Nov 8, 2026", printed after "Consultation Schedule:"
  term: { name: string; academicYear: string } | null;
  entries: T[]; // at most ROWS_PER_SHEET
  sheet: number; // 1-based, within this week and term
  sheetCount: number;
  firstRow: number; // row number of the first entry (16 on sheet 2)
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const shortDate = (iso: string, withYear: boolean) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });

export function rangeLabel(from: string, to: string): string {
  const crossesYear = from.slice(0, 4) !== to.slice(0, 4);
  return `${shortDate(from, crossesYear)} – ${shortDate(to, true)}`;
}

// The text after "School Term:" ("First Sem, AY 2026-2027"); empty when no term applies.
export function termLine(term: { name: string; academicYear: string } | null): string {
  if (!term) return '';
  const name = term.name === 'First Semester' ? 'First Sem' : term.name === 'Second Semester' ? 'Second Sem' : term.name;
  return `${name}, AY ${term.academicYear}`;
}

interface Segment { from: string; to: string; term: CalendarTerm | null }

// The days of one week grouped by their term (each term is a date interval, so each group is a run of days).
function weekSegments(monday: string, calendar: CalendarTerm[]): Segment[] {
  const segments: (Segment & { termKey: string })[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = addDaysIso(monday, i);
    const term = termOn(day, calendar);
    const termKey = term ? `${term.academicYear}|${term.name}|${term.startDate}` : 'none';
    const last = segments[segments.length - 1];
    if (last && last.termKey === termKey) last.to = day;
    else segments.push({ from: day, to: day, term, termKey });
  }
  return segments;
}

export function buildWeeklyForms<T extends FormEntry>(
  entries: T[],
  range: { from: string; to: string },
  calendar: CalendarTerm[],
  { includeEmpty }: { includeEmpty: boolean },
): { forms: WeeklyForm<T>[]; total: number; overCap: boolean } {
  const inRange = (day: string) => (!range.from || day >= range.from) && (!range.to || day <= range.to);
  const dated = entries
    .filter((e) => typeof e.date === 'string' && DATE_RE.test(e.date) && inRange(e.date))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')));
  if (!dated.length && (!includeEmpty || !range.from || !range.to)) return { forms: [], total: 0, overCap: false };

  const first = range.from || String(dated[0].date);
  const last = range.to || String(dated[dated.length - 1].date);
  const mondays: string[] = [];
  if (includeEmpty) {
    for (let monday = mondayOf(first); monday <= last; monday = addDaysIso(monday, 7)) mondays.push(monday);
  } else {
    dated.forEach((e) => { const m = mondayOf(String(e.date)); if (mondays[mondays.length - 1] !== m) mondays.push(m); });
  }

  const forms: WeeklyForm<T>[] = [];
  for (const monday of mondays) {
    for (const segment of weekSegments(monday, calendar)) {
      const rows = dated.filter((e) => String(e.date) >= segment.from && String(e.date) <= segment.to);
      if (!rows.length && !includeEmpty) continue;
      const sheetCount = Math.max(1, Math.ceil(rows.length / ROWS_PER_SHEET));
      for (let sheet = 1; sheet <= sheetCount; sheet += 1) {
        forms.push({
          key: `${segment.from}-${sheet}`,
          from: segment.from,
          to: segment.to,
          scheduleLabel: rangeLabel(segment.from, segment.to),
          term: segment.term ? { name: segment.term.name, academicYear: segment.term.academicYear } : null,
          entries: rows.slice((sheet - 1) * ROWS_PER_SHEET, sheet * ROWS_PER_SHEET),
          sheet,
          sheetCount,
          firstRow: (sheet - 1) * ROWS_PER_SHEET + 1,
        });
      }
    }
  }
  if (forms.length > MAX_FORMS) return { forms: [], total: forms.length, overCap: true };
  return { forms, total: forms.length, overCap: false };
}
