// The period of an Analytics report: what to ask the server for, and the words on the screen, the printout and the charts.
import { periodRange } from './periods.ts';
import type { CalendarTerm, Period } from './periods.ts';

export interface ReportPeriod {
  period: Period;    // the period in use (All dates when the semesters could not be loaded)
  waiting: boolean;  // the semester dates are still loading: ask for nothing yet
  query: string;     // "?from=…&to=…", or '' for all dates
  heading: string;   // "First Semester 2026-2027 (Aug 1, 2026 – Dec 31, 2026)"
  note: string;      // shown under the period buttons when something went wrong
}

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function reportPeriod(chosen: Period, calendar: CalendarTerm[], calendarFailed: boolean): ReportPeriod {
  const noSemesters = chosen.kind === 'semester' && !calendar.length;
  const fallback = noSemesters && calendarFailed;
  const period: Period = fallback ? { ...chosen, kind: 'all' } : chosen;
  const { from, to, label } = periodRange(period, calendar);
  const params = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  // "All dates", a week and custom dates already say their dates.
  const named = ['month', 'year', 'semester', 'academicYear'].includes(period.kind) && from && to;
  return {
    period,
    waiting: noSemesters && !calendarFailed,
    query: params ? `?${params}` : '',
    heading: named ? `${label} (${shortDate(from)} – ${shortDate(to)})` : label,
    note: fallback ? ' The semester list could not be loaded, so this shows all dates. Pick Custom to set the dates yourself.' : '',
  };
}

export type ChartUnit = 'day' | 'week' | 'month' | 'year';

// "Requests submitted per week", and the rest of the line under the title.
export function seriesWords(unit: ChartUnit, allDates: boolean) {
  return { per: `per ${unit}`, note: allDates ? ' Last 8 weeks, weeks start on Monday.' : unit === 'week' ? ' Weeks start on Monday.' : '' };
}

// last4 and prev4 are null inside a chosen period: the last 4 weeks are counted from today, not from the period.
export interface CountWindow { total: number; last4: number | null; prev4: number | null }
export const trendText = (w: CountWindow) => (w.last4 === null ? 'in this period' : `${w.last4} in last 4 wks · ${w.prev4} before`);
