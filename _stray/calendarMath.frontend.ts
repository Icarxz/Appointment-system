// Pure calendar math for the interactive week calendar. No imports, no side effects, easy to unit test.
// Days use the JavaScript / database convention: Sunday = 0 ... Saturday = 6.
// Grid runs 07:00 to 19:00 in 30-minute steps. Manila time zone (+08:00) is assumed for all dates.

export interface CalendarEvent {
  id: string;
  dayOfWeek: number;
  startTime: string; // "HH:MM"
  endTime: string;   // "HH:MM"
}

export const CALENDAR_START_MINUTES = 7 * 60;   // 07:00
export const CALENDAR_END_MINUTES = 19 * 60;    // 19:00
export const CALENDAR_STEP_MINUTES = 30;
export const CALENDAR_SLOT_COUNT = (CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) / CALENDAR_STEP_MINUTES; // 24

// ---------- time helpers ----------

export function timeToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function calendarTimeAtSlot(slot: number): string | null {
  if (!Number.isInteger(slot) || slot < 0 || slot >= CALENDAR_SLOT_COUNT) return null;
  const minutes = CALENDAR_START_MINUTES + slot * CALENDAR_STEP_MINUTES;
  return minutesToTime(minutes);
}

// ---------- snap / clamp ----------

/** Snap a minute value to the nearest step (e.g. 30-minute grid). */
export function snapToStep(minutes: number, step: number = CALENDAR_STEP_MINUTES): number {
  return Math.round(minutes / step) * step;
}

/** Clamp a [start, end) minute range to the operating-hours grid. Returns null if nothing remains. */
export function clampToGrid(start: number, end: number): { start: number; end: number } | null {
  const s = Math.max(start, CALENDAR_START_MINUTES);
  const e = Math.min(end, CALENDAR_END_MINUTES);
  if (e <= s) return null;
  return { start: s, end: e };
}

/** Clamp and snap a proposed [start, end) range onto the 30-minute grid within operating hours. */
export function snapAndClamp(start: number, end: number): { start: number; end: number } | null {
  const s = snapToStep(start);
  const e = snapToStep(end);
  return clampToGrid(s, e);
}
