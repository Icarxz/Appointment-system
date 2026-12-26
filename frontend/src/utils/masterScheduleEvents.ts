// CCIS Sync 16 (panelist request, owner Dec 27 2026): everything the Master Schedule weekly grid draws, built in one
// pure place so it can be tested without a browser. FacultyDashboard.tsx (faculty and the Dean's embedded page) only
// draws what this returns.
//
// What is drawn, per day column of the week shown:
//   - back layer, full width: classes, official consultation hours, added consultation hours (every week, or "This week
//     only" on their own date);
//   - top layer, inset so the back layer still shows: approved and completed consultations at their real length,
//     pending requests (drawn dashed), and personal notes. Top-layer blocks that overlap each other share the width
//     side by side (lanes), so none hides another; consultations sit above notes.
// Dates are the Manila calendar dates the server stores ("YYYY-MM-DD"): an appointment's date string is compared as
// text with the week's dates, never through new Date(), so the browser's own time zone cannot move it a day.

export type MasterKind = 'teaching' | 'consultation' | 'added' | 'appointment' | 'pending' | 'note';

export interface MasterEvent {
  id: string;
  kind: MasterKind;
  column: number;        // 0 = Monday ... 6 = Sunday (the grid's day columns)
  start: number;         // minutes after midnight
  end: number;
  title: string;         // class subject, student name, note text, ...
  section: string;
  room: string;          // a class's room, or a consultation's Purpose
  completed?: boolean;
  date?: string;         // a "This week only" added hour's date, or a note's date
  layer: 0 | 1;          // 0 = back (full width), 1 = top (inset, lanes)
  lane: number;          // 0-based lane in its overlap group (top layer only; 0 on the back layer)
  lanes: number;         // lanes in its overlap group (1 = full width)
}

interface Row { _id?: string; dayOfWeek: number; startTime: string; endTime: string }
interface ClassRow extends Row { subject?: string; room?: string }
interface AddedRow extends Row { repeat?: boolean; date?: string }
interface AppointmentRow { _id: string; date: string; time: string; duration?: number; status: string; studentName?: string; studentSection?: string; reason?: string }
interface NoteRow { _id: string; date: string; startTime: string; endTime: string; text: string }

export interface MasterInput {
  weekDates: string[];   // "YYYY-MM-DD" for Monday ... Sunday of the week shown
  classes?: ClassRow[];
  official?: Row[];
  added?: AddedRow[];
  appointments?: AppointmentRow[];
  notes?: NoteRow[];
}

const DAY_END = 24 * 60;
export const toMinutes = (t: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
// Stored days are 0 = Sunday ... 6 = Saturday; the grid's columns start on Monday.
export const columnOfStoredDay = (d: number): number => (Number(d) + 6) % 7;

// "Subject (Section)" as one string (older rows) splits into the two.
function splitSubject(subject = ''): { title: string; section: string } {
  const i = subject.indexOf('(');
  if (i < 0) return { title: subject, section: '' };
  return { title: subject.slice(0, i).trim(), section: subject.slice(i + 1).replace(')', '').trim() };
}

const SHOWN_STATUSES = new Set(['APPROVED', 'COMPLETED', 'PENDING']);
// A consultation's length: its stored duration in minutes (60 when missing or not a positive number).
export const durationOf = (apt: { duration?: number }): number => {
  const n = Number(apt.duration);
  return Number.isFinite(n) && n > 0 ? n : 60;
};

export function buildMasterEvents({ weekDates, classes = [], official = [], added = [], appointments = [], notes = [] }: MasterInput): MasterEvent[] {
  const out: MasterEvent[] = [];
  const columnOfDate = (date: string) => weekDates.indexOf(date);
  const push = (e: Omit<MasterEvent, 'lane' | 'lanes'>) => {
    if (!(e.column >= 0) || !Number.isFinite(e.start) || !Number.isFinite(e.end) || e.end <= e.start) return;
    out.push({ ...e, lane: 0, lanes: 1 });
  };

  for (const c of classes) {
    const { title, section } = splitSubject(c.subject);
    push({ id: String(c._id), kind: 'teaching', column: columnOfStoredDay(c.dayOfWeek), start: toMinutes(c.startTime), end: toMinutes(c.endTime), title, section, room: c.room || '', layer: 0 });
  }
  for (const h of official) {
    push({ id: String(h._id), kind: 'consultation', column: columnOfStoredDay(h.dayOfWeek), start: toMinutes(h.startTime), end: toMinutes(h.endTime), title: 'Consultation Hours', section: '', room: '', layer: 0 });
  }
  for (const h of added) {
    const once = h.repeat === false;
    // A "This week only" row is drawn on its own date, and only when that date is in the week shown.
    const column = once ? columnOfDate(String(h.date || '')) : columnOfStoredDay(h.dayOfWeek);
    push({ id: String(h._id), kind: 'added', column, start: toMinutes(h.startTime), end: toMinutes(h.endTime), title: 'Added Consultation Hours', section: '', room: '', ...(once ? { date: h.date } : {}), layer: 0 });
  }
  for (const a of appointments) {
    if (!SHOWN_STATUSES.has(a.status)) continue;
    const start = toMinutes(a.time);
    push({
      id: String(a._id), kind: a.status === 'PENDING' ? 'pending' : 'appointment', column: columnOfDate(a.date),
      start, end: Math.min(DAY_END, start + durationOf(a)), title: a.studentName || '', section: a.studentSection || '', room: a.reason || '',
      ...(a.status === 'COMPLETED' ? { completed: true } : {}), layer: 1,
    });
  }
  for (const n of notes) {
    push({ id: String(n._id), kind: 'note', column: columnOfDate(n.date), start: toMinutes(n.startTime), end: toMinutes(n.endTime), title: n.text, section: '', room: '', date: n.date, layer: 1 });
  }

  assignLanes(out);
  return out;
}

// Top-layer blocks of one day that overlap (directly or through a chain) form a group; each gets the first free lane,
// and every block of the group knows how many lanes the group needs. Consultations come before notes in a lane order,
// so at the same start a consultation takes the left lane.
const TOP_ORDER: Record<string, number> = { appointment: 0, pending: 1, note: 2 };
function assignLanes(events: MasterEvent[]): void {
  const byColumn = new Map<number, MasterEvent[]>();
  for (const e of events) if (e.layer === 1) byColumn.set(e.column, [...(byColumn.get(e.column) || []), e]);
  for (const list of byColumn.values()) {
    list.sort((a, b) => a.start - b.start || (TOP_ORDER[a.kind] - TOP_ORDER[b.kind]) || b.end - a.end);
    let group: MasterEvent[] = [];
    let laneEnds: number[] = [];
    let groupEnd = -1;
    const close = () => { for (const e of group) e.lanes = laneEnds.length; group = []; laneEnds = []; groupEnd = -1; };
    for (const e of list) {
      if (group.length && e.start >= groupEnd) close();
      let lane = laneEnds.findIndex(end => end <= e.start);
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(e.end); } else laneEnds[lane] = e.end;
      e.lane = lane;
      group.push(e);
      groupEnd = Math.max(groupEnd, e.end);
    }
    if (group.length) close();
  }
}

// The hours the grid shows: 7 AM to 8 PM as before, stretched to the whole hour around any block that starts earlier
// or ends later (a note at 6:30 AM, a consultation running past 8 PM).
export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 20;
export function gridHours(events: Pick<MasterEvent, 'start' | 'end'>[]): { startHour: number; endHour: number } {
  let startHour = DEFAULT_START_HOUR, endHour = DEFAULT_END_HOUR;
  for (const e of events) {
    startHour = Math.min(startHour, Math.floor(e.start / 60));
    endHour = Math.max(endHour, Math.ceil(e.end / 60));
  }
  return { startHour: Math.max(0, startHour), endHour: Math.min(24, endHour) };
}

// Where a block sits in the grid: pixels from the top and its height, for a grid starting at startHour with slotPx per
// 30 minutes. Short blocks keep a readable minimum height.
export function blockPosition(e: Pick<MasterEvent, 'start' | 'end'>, startHour: number, slotPx: number, minHeight = 28): { top: number; height: number } {
  const top = ((e.start - startHour * 60) / 30) * slotPx;
  const height = ((e.end - e.start) / 30) * slotPx - 2;
  return { top: Math.max(0, top), height: Math.max(minHeight, height) };
}

// "h:mm AM" for a minutes-after-midnight value (block hover text).
export function clockLabel(min: number): string {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
