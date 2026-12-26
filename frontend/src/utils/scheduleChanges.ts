// "What changed" in a schedule, and from when (comment 4). Pure: no React, no fetch.
// The editor compares the unsaved changes here; an import is compared by the server (report.changes), which also keeps
// the list in History (details.scheduleChanges). The words are the same as backend/utils/scheduleChanges.js: both run
// scheduleChanges.fixtures.json.

import { diffToOps } from './scheduleEditorState.ts';
import type { EditorEntry, SemesterEdit } from './scheduleEditorState.ts';
import type { EntryType } from './scheduleRules.ts';
import type { TabsInfo } from './scheduleTabs.ts';
import { TERMS } from './terms.ts';

export type ChangeKind = 'added' | 'removed' | 'changed';
export interface ChangedEntry {
  dayOfWeek: number; startTime: string; endTime: string; weekSet?: string; subject?: string; room?: string; repeat?: boolean; date?: string | null;
}
export interface ScheduleChange { kind: ChangeKind; type: EntryType; before?: ChangedEntry; after?: ChangedEntry }

export const KINDS: readonly ChangeKind[] = ['added', 'removed', 'changed'];
export const KIND_NAMES: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' };
const TYPES: readonly EntryType[] = ['class', 'consultation', 'added'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TYPE_NAMES: Record<EntryType, string> = { class: 'Class', consultation: 'Consultation hours', added: 'Added consultation hours' };
const tidy = (value: unknown): string => String(value || '').replace(/\s+/g, ' ').trim();

// ---- words ---------------------------------------------------------------------------------------------------------
const clock = (time: string): string => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '?';
};
const dateText = (day: string, month: 'short' | 'long', weekday?: 'long'): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday, month, day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const longDate = (day: string): string => dateText(day, 'long', 'long');

type TypedEntry = ChangedEntry & { type: EntryType };
const nameText = (e: TypedEntry): string => (e.type === 'class' ? tidy(e.subject) || 'Class' : TYPE_NAMES[e.type] || 'Entry');
function whenText(e: TypedEntry): string {
  const parts = [`${DAY_NAMES[Number(e.dayOfWeek)] || ''} ${clock(e.startTime)} - ${clock(e.endTime)}`.trim()];
  if (e.type === 'class' && tidy(e.room)) parts.push(tidy(e.room));
  if (e.type === 'added') parts.push(e.repeat === false && e.date ? `${dateText(e.date, 'short')} only` : 'every week');
  if (e.weekSet === 'A' || e.weekSet === 'B') parts.push(`Set ${e.weekSet}`);
  return parts.join(', ');
}
export const entryText = (e: TypedEntry): string => `${nameText(e)}, ${whenText(e)}`;

/** The change without its "Added" / "Removed" / "Changed" label: one line, or where it was and where it is now. */
export function changeParts(change: ScheduleChange): { name: string; was: string; now: string } | { text: string } {
  const before = change.before && { type: change.type, ...change.before };
  const after = change.after && { type: change.type, ...change.after };
  if (!before || !after) return { text: entryText((after || before) as TypedEntry) };
  return nameText(before) === nameText(after)
    ? { name: nameText(after), was: whenText(before), now: whenText(after) }
    : { name: '', was: entryText(before), now: entryText(after) };
}
export function changeText(change: ScheduleChange): string {
  const p = changeParts(change);
  // "Old" / "New", as the change list on screen labels the two sides (owner, Dec 27 2026).
  return `${KIND_NAMES[change.kind]}: ${'text' in p ? p.text : `${p.name ? `${p.name}. ` : ''}${TERMS.scheduleOld}: ${p.was}. ${TERMS.scheduleNew}: ${p.now}`}`;
}

/** The two sides of a change (panelist request 4): "Old (until Jan 12, 2027)" and "New (from Jan 12, 2027)".
 *  from: the first day of the new schedule; without one (on standby, or not known yet) just "Old" and "New". */
export function sideLabels(from?: string | null): { old: string; new: string } {
  if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return { old: TERMS.scheduleOld, new: TERMS.scheduleNew };
  const day = dateText(from, 'short');
  return { old: `${TERMS.scheduleOld} (until ${day})`, new: `${TERMS.scheduleNew} (from ${day})` };
}

/** "2 added, 1 changed" */
export function changeSummary(changes: readonly ScheduleChange[]): string {
  return KINDS.map(kind => [changes.filter(c => c.kind === kind).length, kind] as const)
    .filter(([n]) => n > 0).map(([n, kind]) => `${n} ${kind}`).join(', ') || 'Nothing changed';
}

// ---- the editor's unsaved changes ------------------------------------------------------------------------------------
const dataOf = (e: EditorEntry): ChangedEntry => ({
  dayOfWeek: e.dayOfWeek, startTime: e.startTime, endTime: e.endTime,
  ...(e.weekSet === 'ALL' ? {} : { weekSet: e.weekSet }),
  ...(e.type === 'class' ? { subject: e.subject, room: e.room } : {}),
  ...(e.type === 'added' ? { repeat: e.repeat !== false, date: e.repeat === false ? e.date || null : null } : {}),
});
const weekOrder = (c: ScheduleChange): string => {
  const e = (c.before || c.after) as ChangedEntry;
  return `${(e.dayOfWeek + 6) % 7} ${e.startTime} ${e.subject || ''}`;
};

export function changesFromEdit(edit: SemesterEdit): ScheduleChange[] {
  const find = (list: readonly EditorEntry[], match: (e: EditorEntry) => boolean) => dataOf(list.find(match) as EditorEntry);
  return diffToOps(edit).map((op): ScheduleChange => {
    if (op.op === 'create') return { kind: 'added', type: op.type, after: find(edit.working.entries, e => e.tempId === op.tempId) };
    const before = find(edit.saved.entries, e => e.id === op.id);
    return op.op === 'delete' ? { kind: 'removed', type: op.type, before }
      : { kind: 'changed', type: op.type, before, after: find(edit.working.entries, e => e.id === op.id) };
  }).sort((a, b) => (KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)) || (TYPES.indexOf(a.type) - TYPES.indexOf(b.type)) || weekOrder(a).localeCompare(weekOrder(b)));
}

// ---- from when -------------------------------------------------------------------------------------------------------
const DAY_MS = 86400000;
const ms = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const mondayMs = (day: string): number => ms(day) - ((new Date(ms(day)).getUTCDay() + 6) % 7) * DAY_MS;

/** The first day, from a date on, that uses this schedule; null while it is on standby. */
export function effectiveDate(tabs: Pick<TabsInfo, 'alternate' | 'inUse'> | null, setId: string, from: string): string | null {
  if (!tabs) return from;
  if (!tabs.inUse.includes(setId)) return null;
  const { enabled, setAId, anchorWeekStart } = tabs.alternate;
  if (!enabled || !anchorWeekStart) return from;
  const weeks = Math.round((mondayMs(from) - mondayMs(anchorWeekStart)) / (7 * DAY_MS));
  const usedThatWeek = (weeks % 2 === 0) === (setId === setAId);
  return usedThatWeek ? from : new Date(mondayMs(from) + 7 * DAY_MS).toISOString().slice(0, 10);
}

/** What follows "Effective from". date: effectiveDate(); from: the day the change is saved or the import goes in. */
export function effectiveText({ date, today, name, from }: { date: string | null; today: string; name: string; from?: string }): string {
  if (!date) return `when ${name} is set active${from && from > today ? ` (the import goes into it on ${longDate(from)})` : ''}`;
  if (date === today) return `today, ${longDate(date)}`;
  return `${longDate(date)}${from && date > from ? `, the next week that uses ${name}` : ''}`;
}

// ---- History ---------------------------------------------------------------------------------------------------------
const STARTS = ['SCHEDULE_TAB_ACTIVATED', 'SCHEDULE_ALTERNATE_ON', 'SCHEDULE_ALTERNATE_CHANGED', 'SCHEDULE_ALTERNATE_OFF'];
export interface EventChanges { changes: ScheduleChange[] | null; effective: string; scheduleName: string; hoursChanged: boolean; fromDay?: string }

/** The list and date kept with a History entry; null for an entry without them (made before they were kept). */
export function eventChanges(event: { eventType: string; details?: Record<string, unknown> }): EventChanges | null {
  const d = event.details || {};
  const scheduleName = typeof d.scheduleName === 'string' ? d.scheduleName : '';
  if (STARTS.includes(event.eventType)) return typeof d.from === 'string' ? { changes: null, effective: longDate(d.from), scheduleName, hoursChanged: false } : null;
  if (!Array.isArray(d.scheduleChanges)) return null;
  const effective = typeof d.effectiveFrom === 'string' ? longDate(d.effectiveFrom) : `when ${scheduleName || 'this schedule'} is set active`;
  return { changes: d.scheduleChanges as ScheduleChange[], effective, scheduleName, hoursChanged: d.hoursChanged === true,
    ...(typeof d.effectiveFrom === 'string' ? { fromDay: d.effectiveFrom } : {}) };
}
