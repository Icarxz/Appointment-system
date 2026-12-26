// CCIS Sync 13: what "Print / Save as PDF" makes for the period chosen on the page.
// Week = the official Students' Consultation Form (VAA-FM-035), one sheet per week (consultationForms.ts).
// Every other period (All dates, Month, Year, Semester, Academic year, Custom) = ONE continuous Students' Consultation Log:
// the form's header and columns, one numbered table in date order, the column header on every page, and the count per month.
import { rangeLabel } from './consultationForms.ts';
import type { FormEntry } from './consultationForms.ts';
import { termOn } from './periods.ts';
import type { CalendarTerm, PeriodKind } from './periods.ts';

export type PrintKind = 'forms' | 'log';
export const printKindOf = (kind: PeriodKind): PrintKind => (kind === 'week' ? 'forms' : 'log');

export const MAX_LOG_ROWS = 2000; // about 70 printed pages; more would make the print window very slow

export interface ConsultationLog<T extends FormEntry = FormEntry> {
  entries: T[]; // every consultation in the range, oldest first
  scheduleLabel: string; // after "Consultation Schedule:"
  terms: { name: string; academicYear: string }[]; // every school term the consultations fall in, in order
  overCap: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildConsultationLog<T extends FormEntry>(
  entries: T[],
  range: { from: string; to: string },
  calendar: CalendarTerm[],
): ConsultationLog<T> {
  const inRange = (day: string) => (!range.from || day >= range.from) && (!range.to || day <= range.to);
  const dated = entries
    .filter((e) => typeof e.date === 'string' && DATE_RE.test(e.date) && inRange(e.date))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')));
  const first = range.from || (dated[0]?.date as string | undefined) || '';
  const last = range.to || (dated[dated.length - 1]?.date as string | undefined) || '';
  const terms: { name: string; academicYear: string }[] = [];
  const days = dated.length ? dated.map((e) => String(e.date)) : [first, last].filter(Boolean);
  for (const day of days) {
    const term = termOn(day, calendar);
    if (term && !terms.some((t) => t.name === term.name && t.academicYear === term.academicYear)) terms.push({ name: term.name, academicYear: term.academicYear });
  }
  return {
    entries: dated.length > MAX_LOG_ROWS ? [] : dated,
    scheduleLabel: first && last ? rangeLabel(first, last) : '',
    terms,
    overCap: dated.length > MAX_LOG_ROWS,
  };
}

// The footer text is drawn by the browser in the page margin (CSS @page margin boxes), so it is written into a CSS string.
export const cssString = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
