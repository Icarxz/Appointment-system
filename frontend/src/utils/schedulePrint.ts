// The printable weekly schedule (panelist request 3, CCIS Sync 14). Pure: no React, no fetch.
// It is built from the schedule rows already on the page (the saved rows, or the New rows in the import review);
// the scanned PDF is never stored or re-created (it carries signatures).

export type PrintEntryType = 'class' | 'consultation' | 'added';
export interface PrintEntry {
  type: PrintEntryType;
  dayOfWeek: number; // 0 = Sunday ... 6 = Saturday
  startTime: string; // 'HH:MM'
  endTime: string;
  subject?: string; // a class: the subject, with its section as the import writes it
  room?: string;
  repeat?: boolean; // added hours: false = one date only
  date?: string | null;
  weekSet?: string; // 'A' / 'B' in an alternating schedule
}
// top and height in % of the day; lane of lanes: entries that overlap in time (Set A and Set B at the same hour) sit side by side.
export interface PrintBlock { entry: PrintEntry; lines: string[]; top: number; height: number; lane: number; lanes: number }

const WEEKDAYS = [1, 2, 3, 4, 5];
export const PRINT_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const toMin = (t: string): number => { const [h, m] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const clockText = (t: string): string => {
  const [h, m] = String(t || '').split(':').map(Number);
  return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '?';
};
const shortDate = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Monday to Friday, plus Saturday and Sunday only when something is on them (Saturday first, Sunday last). */
export function printDays(entries: readonly PrintEntry[]): number[] {
  const used = new Set(entries.map(e => e.dayOfWeek));
  return [...WEEKDAYS, ...(used.has(6) ? [6] : []), ...(used.has(0) ? [0] : [])];
}

/** The hours on the sheet: 7:00 AM to 7:00 PM, wider (to the whole hour) when an entry starts earlier or ends later. */
export function printHours(entries: readonly PrintEntry[]): { first: number; last: number } {
  const starts = entries.map(e => toMin(e.startTime));
  const ends = entries.map(e => toMin(e.endTime));
  const first = Math.min(7 * 60, ...starts.map(m => Math.floor(m / 60) * 60));
  const last = Math.max(19 * 60, ...ends.map(m => Math.ceil(m / 60) * 60));
  return { first, last };
}

/** The words in one block, in print order. Every kind is named in words, so the sheet reads in black and white. */
export function blockLines(e: PrintEntry): string[] {
  const time = `${clockText(e.startTime)} - ${clockText(e.endTime)}`;
  const set = e.weekSet === 'A' || e.weekSet === 'B' ? [`Set ${e.weekSet}`] : [];
  if (e.type === 'class') return [String(e.subject || '').trim() || 'Class', time, ...(String(e.room || '').trim() ? [String(e.room).trim()] : []), ...set];
  if (e.type === 'added') return ['Added consultation hours', time, e.repeat === false && e.date ? `${shortDate(e.date)} only` : 'Every week', ...set];
  return ['Consultation hours', time, ...set];
}

/** The blocks of one day, in time order, placed on the sheet's hours; overlapping entries share the width, so none is hidden. */
export function dayBlocks(entries: readonly PrintEntry[], day: number, hours: { first: number; last: number }): PrintBlock[] {
  const span = hours.last - hours.first;
  const sorted = entries.filter(e => e.dayOfWeek === day)
    .sort((a, b) => toMin(a.startTime) - toMin(b.startTime) || toMin(a.endTime) - toMin(b.endTime));
  const blocks: PrintBlock[] = [];
  let group: PrintBlock[] = []; // entries that overlap, directly or through each other
  let laneEnds: number[] = [];
  let groupEnd = -1;
  const closeGroup = () => { group.forEach(b => { b.lanes = laneEnds.length; }); group = []; laneEnds = []; };
  for (const entry of sorted) {
    const start = toMin(entry.startTime); const end = toMin(entry.endTime);
    if (start >= groupEnd) closeGroup();
    let lane = laneEnds.findIndex(e => e <= start);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(end); } else laneEnds[lane] = end;
    groupEnd = Math.max(start >= groupEnd ? end : groupEnd, end);
    const block: PrintBlock = { entry, lines: blockLines(entry), top: ((start - hours.first) / span) * 100, height: ((end - start) / span) * 100, lane, lanes: 1 };
    group.push(block); blocks.push(block);
  }
  closeGroup();
  return blocks;
}

/** The class as the save stores it: "LIS 6 (BLIS 2-A)" (same rule as backend/utils/scheduleDraft.js subjectWithSection). */
export function subjectWithSection(subject?: string, section?: string): string {
  const s = String(subject || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const sec = String(section || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return sec && !s.toLowerCase().includes(sec.toLowerCase()) ? `${s} (${sec})`.slice(0, 100) : s;
}

/** The New schedule in the import review, as it will be saved: classes and the official consultation hours. */
export function draftPrintEntries(
  classes: readonly { dayOfWeek: number; startTime: string; endTime: string; subject?: string; section?: string; room?: string }[],
  hours: readonly { dayOfWeek: number; startTime: string; endTime: string }[],
): PrintEntry[] {
  return [
    ...classes.map(c => ({ type: 'class' as const, dayOfWeek: c.dayOfWeek, startTime: c.startTime, endTime: c.endTime, subject: subjectWithSection(c.subject, c.section), room: c.room || '' })),
    ...hours.map(h => ({ type: 'consultation' as const, dayOfWeek: h.dayOfWeek, startTime: h.startTime, endTime: h.endTime })),
  ];
}

/** "Printed Dec 26, 2026" (Manila day). */
export function printedOn(now: Date = new Date()): string {
  return `Printed ${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' })}`;
}
