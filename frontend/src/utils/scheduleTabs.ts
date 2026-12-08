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
