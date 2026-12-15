// Schedule tabs of the Edit Schedule screen (CCIS SYNC Doc 4). Pure: no React, no fetch.
// The server decides which tab is in use (GET /api/faculty/schedule-sets); these helpers only turn that into words.

import { fromServer } from './scheduleEditorState.ts';
import type { EditorEntry } from './scheduleEditorState.ts';

export interface TabInfo { _id: string; name: string; slot: number; version: number }
export interface TabsInfo {
  sets: TabInfo[];
  activeSetId: string;
  alternate: { enabled: boolean; setAId: string; setBId: string; anchorWeekStart: string | null };
  inUse: string[];
  today: { date: string; setId: string; mode: 'SINGLE' | 'ALTERNATE'; weekSet: 'A' | 'B' | null };
  maxSets: number;
}
export interface AffectedAppointment { _id: string; date: string; time: string; duration: number; status: string; studentName?: string }

/** The rows of one tab as editor entries. A tab has no Set A / Set B inside it, so every entry is "Every week". */
export function tabEntries(rows: Parameters<typeof fromServer>[0]): EditorEntry[] {
  return fromServer(rows).map(e => ({ ...e, weekSet: 'ALL' as const }));
}

/** The badge on a tab: "Active", "Set A" / "Set B" while Alternate weekly is on, or null for a tab on standby. */
export function tabBadge(info: TabsInfo, id: string): 'Active' | 'Set A' | 'Set B' | null {
  if (info.alternate.enabled) return id === info.alternate.setAId ? 'Set A' : id === info.alternate.setBId ? 'Set B' : null;
  return id === info.activeSetId ? 'Active' : null;
}

const nameOf = (info: TabsInfo, id: string): string => info.sets.find(s => s._id === id)?.name || 'a deleted schedule';

/** The line under the tabs that says which schedule students see. */
export function scheduleLegend(info: TabsInfo, selectedId: string): string {
  const standby = !info.inUse.includes(selectedId)
    ? ` ${nameOf(info, selectedId)} is on standby: it is kept, and students do not see it until you set it active.`
    : '';
  if (!info.alternate.enabled) return `Alternate weekly is off. Only the active schedule is used.${standby}`;
  const week = info.today.weekSet ? ` This week is a Set ${info.today.weekSet} week.` : '';
  return `Alternate weekly is on: ${nameOf(info, info.alternate.setAId)} in Set A weeks, ${nameOf(info, info.alternate.setBId)} in Set B weeks.${week}${standby}`;
}

const clock12 = (t: string): string => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const dateLabel = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One line of the "affected appointments" list, e.g. "Mon, Dec 14 · 9:00 AM · Approved · Juan Dela Cruz". */
export function affectedLine(a: AffectedAppointment): string {
  const status = a.status === 'APPROVED' ? 'Approved' : a.status === 'PENDING' ? 'Pending' : a.status;
  return [dateLabel(a.date), clock12(a.time), status, a.studentName].filter(Boolean).join(' · ');
}

// --- Drafts (Doc 4 step 4) ---------------------------------------------------------------------------------------------
// Unsaved changes in a schedule that is NOT in use (on standby) are kept as a draft in this browser, so they are still
// there the next time the editor opens. Changes in the schedule in use (the active one, or either alternating one) are
// never drafted: students see that schedule, so it is saved or discarded before leaving.

export interface TabDraft { version: number; entries: EditorEntry[]; savedAt: string }
interface DraftStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

export const draftKey = (facultyId: string, setId: string): string => `scheduleDraft:${facultyId}:${setId}`;

/** The stored draft, or null when there is none or it cannot be read. */
export function readDraft(storage: DraftStorage, key: string): TabDraft | null {
  try {
    const d = JSON.parse(storage.getItem(key) || 'null') as TabDraft | null;
    return d && Number.isInteger(d.version) && Array.isArray(d.entries) ? d : null;
  } catch {
    return null;
  }
}

/**
 * What to do with a stored draft when its schedule is loaded:
 *   restore      the schedule is on standby and unchanged since the draft was made
 *   stale        the schedule was saved somewhere else since then (the draft would overwrite those changes)
 *   inUse        the schedule is in use now (drafts are only for schedules on standby)
 */
export function draftDecision(draft: TabDraft | null, tab: { version: number; inUse: boolean }): 'restore' | 'stale' | 'inUse' | 'none' {
  if (!draft) return 'none';
  if (tab.inUse) return 'inUse';
  return draft.version === tab.version ? 'restore' : 'stale';
}

/** Which week is Set A in the Alternate weekly dialog: the current choice when it is on, else this week. */
export function firstWeekOf(info: TabsInfo): 'this' | 'next' {
  return info.alternate.enabled && info.today.weekSet === 'B' ? 'next' : 'this';
}

// --- Import from PDF (Doc 8) --------------------------------------------------------------------------------------------
// A PDF can become a new schedule (Add schedule > Import from PDF) or replace what is in one (Import PDF into this schedule).
// The same name rules as the server: backend/utils/scheduleSets.js.

export const MAX_TAB_NAME = 30;
const nameKey = (name: string): string => name.replace(/\s+/g, ' ').trim().toLowerCase();
/** "Name", or "Name (2)", "Name (3)", ... when it is taken. */
const untaken = (name: string, taken: string[]): string => {
  const keys = new Set(taken.map(nameKey));
  let result = name;
  for (let n = 2; keys.has(nameKey(result)); n++) result = `${name} (${n})`;
  return result;
};

/** The name of the lowest free place ("Schedule 2"), or '' when every place is used. */
export function freeSlotName(sets: Pick<TabInfo, 'slot' | 'name'>[], max: number): string {
  for (let slot = 1; slot <= max; slot++) {
    if (!sets.some(s => s.slot === slot)) return untaken(`Schedule ${slot}`, sets.map(s => s.name));
  }
  return '';
}

/** The name a new schedule gets from its PDF, e.g. "Second Semester 2025-2026"; without a term on the form, the free place. */
export function suggestedName(form: { term: string; academicYear: string }, taken: string[], freeName: string): string {
  const term = (form.term || '').replace(/\s+/g, ' ').trim();
  if (!term) return freeName;
  const fits = (name: string) => name.length <= MAX_TAB_NAME;
  return [`${term} ${(form.academicYear || '').trim()}`.trim(), term].filter(fits).map(name => untaken(name, taken)).find(fits) || freeName;
}

/** Where an import goes, as the server reads it. A new schedule has only a name here: the server creates it when the import
 *  is applied, so a discarded import leaves nothing behind. newScheduleName null: the import fills an existing schedule. */
export function importTargetBody(target: { kind: 'single' | 'bulk'; newScheduleName: string | null; scheduleSetId: string }): { newSchedule?: { name: string }; scheduleSetId?: string } {
  if (target.kind !== 'single') return {};
  if (target.newScheduleName !== null) return { newSchedule: { name: target.newScheduleName.trim() } };
  return target.scheduleSetId ? { scheduleSetId: target.scheduleSetId } : {};
}

// Doc 8 Part C (owner, Dec 15, 2026: option 1): the day a schedule starts is set at "Set active" (today: it takes effect right away),
// so an import from Edit Schedule sends no date and is applied when it is confirmed. Several PDFs at once keep each form's date.
export function importDateBody(draft: { kind: 'single' | 'bulk'; effDate: string }): { effectivityDate?: string } {
  return draft.kind === 'bulk' ? { effectivityDate: draft.effDate } : {};
}

/** The line in the Set active window. */
export function startsText(today: string): string {
  const day = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `Effective from: today, ${day}`;
}
