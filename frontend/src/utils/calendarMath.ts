export interface CalendarInterval {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export const CALENDAR_START_MINUTES = 7 * 60;
export const CALENDAR_END_MINUTES = 19 * 60;
export const CALENDAR_STEP_MINUTES = 30;
export const CALENDAR_SLOT_COUNT = (CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) / CALENDAR_STEP_MINUTES;

export function timeToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function calendarTimeAtSlot(slot: number): string | null {
  if (!Number.isInteger(slot) || slot < 0 || slot >= CALENDAR_SLOT_COUNT) return null;
  const minutes = CALENDAR_START_MINUTES + slot * CALENDAR_STEP_MINUTES;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function intervalsOverlap(a: CalendarInterval, b: CalendarInterval): boolean {
  const aStart = timeToMinutes(a.startTime);
  const aEnd = timeToMinutes(a.endTime);
  const bStart = timeToMinutes(b.startTime);
  const bEnd = timeToMinutes(b.endTime);
  return Number.isInteger(a.dayOfWeek) && a.dayOfWeek >= 0 && a.dayOfWeek <= 6
    && a.dayOfWeek === b.dayOfWeek
    && aStart !== null && aEnd !== null && bStart !== null && bEnd !== null
    && aEnd > aStart && bEnd > bStart
    && aStart < bEnd && bStart < aEnd;
}

export function findOverlappingIds<T extends CalendarInterval>(events: readonly T[]): string[] {
  const overlapping = new Set<string>();
  events.forEach((event, index) => {
    events.slice(index + 1).forEach(other => {
      if (intervalsOverlap(event, other)) {
        overlapping.add(event.id);
        overlapping.add(other.id);
      }
    });
  });
  return [...overlapping];
}

export function calendarEventPosition(
  startTime: string,
  endTime: string,
  slotHeight: number,
): { top: number; height: number } | null {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start === null || end === null || end <= start || !Number.isFinite(slotHeight) || slotHeight <= 0) return null;

  const visibleHeight = Math.max(14, slotHeight - 2);
  if (end <= CALENDAR_START_MINUTES) return { top: 0, height: visibleHeight };
  if (start >= CALENDAR_END_MINUTES) {
    return {
      top: ((CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) / CALENDAR_STEP_MINUTES - 1) * slotHeight,
      height: visibleHeight,
    };
  }

  const clippedStart = Math.max(start, CALENDAR_START_MINUTES);
  const clippedEnd = Math.min(end, CALENDAR_END_MINUTES);
  if (clippedEnd <= clippedStart) return null;

  return {
    top: ((clippedStart - CALENDAR_START_MINUTES) / CALENDAR_STEP_MINUTES) * slotHeight,
    height: Math.max(14, ((clippedEnd - clippedStart) / CALENDAR_STEP_MINUTES) * slotHeight - 2),
  };
}

// ---------- drag and resize (Stage C, step 1) ----------
// Pure helpers for moving and resizing an event on the grid. The server stays the final judge of every save.

export function minutesToTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Snap a minute value to the nearest step (30 minutes by default). */
export function snapToStep(minutes: number, step: number = CALENDAR_STEP_MINUTES): number {
  return Math.round(minutes / step) * step;
}

export interface CalendarPlacement {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

/**
 * Move an event by a number of minutes and days. The length never changes: an event dragged past the edge of the
 * grid stops at the edge (it is shifted back, not shortened). Returns null when the input is invalid, the day leaves
 * 0-6, or the event is longer than the grid.
 */
export function moveInterval(
  event: CalendarInterval,
  deltaMinutes: number,
  deltaDays = 0,
): CalendarPlacement | null {
  const start = timeToMinutes(event.startTime);
  const end = timeToMinutes(event.endTime);
  if (start === null || end === null || end <= start) return null;
  if (!Number.isFinite(deltaMinutes) || !Number.isInteger(deltaDays)) return null;
  const day = event.dayOfWeek + deltaDays;
  if (!Number.isInteger(event.dayOfWeek) || day < 0 || day > 6) return null;

  const length = end - start;
  if (length > CALENDAR_END_MINUTES - CALENDAR_START_MINUTES) return null;
  const newStart = Math.min(
    Math.max(snapToStep(start + deltaMinutes), CALENDAR_START_MINUTES),
    CALENDAR_END_MINUTES - length,
  );
  return { dayOfWeek: day, startTime: minutesToTime(newStart), endTime: minutesToTime(newStart + length) };
}

/**
 * Drag one edge of an event to a new minute value. The edge snaps to the grid and is kept inside 07:00-19:00; the
 * event always keeps at least one step (30 minutes). Returns null when the input is invalid.
 */
export function resizeInterval(
  event: CalendarInterval,
  edge: 'start' | 'end',
  edgeMinutes: number,
): CalendarPlacement | null {
  const start = timeToMinutes(event.startTime);
  const end = timeToMinutes(event.endTime);
  if (start === null || end === null || end <= start || !Number.isFinite(edgeMinutes)) return null;

  const snapped = snapToStep(edgeMinutes);
  const newStart = edge === 'start'
    ? Math.min(Math.max(snapped, CALENDAR_START_MINUTES), end - CALENDAR_STEP_MINUTES)
    : start;
  const newEnd = edge === 'end'
    ? Math.max(Math.min(snapped, CALENDAR_END_MINUTES), start + CALENDAR_STEP_MINUTES)
    : end;
  if (newEnd <= newStart) return null;
  return { dayOfWeek: event.dayOfWeek, startTime: minutesToTime(newStart), endTime: minutesToTime(newEnd) };
}

/** Ids of the other events that a proposed placement would overlap. The event's own id is ignored. */
export function findClashes<T extends CalendarInterval>(
  moved: CalendarInterval,
  others: readonly T[],
): string[] {
  return others.filter(other => other.id !== moved.id && intervalsOverlap(moved, other)).map(other => other.id);
}
