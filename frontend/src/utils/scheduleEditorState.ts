// Pending changes of the Edit Schedule screen (CCIS SYNC Doc 2). Pure: no React, no fetch.
// Nothing is sent while the faculty member edits. Each schedule tab (Doc 4) has its last SAVED copy and a WORKING copy;
// the difference becomes the operations of one batch save (POST /api/faculty/schedule-sets/:id/batch), all or nothing.
// (The semester / Set A / Set B fields are left from Doc 1-3: a tab is edited with alternation off and every entry 'ALL'.)

import { effectiveSet, findConflicts, setOf, weeklyTotalsError } from './scheduleRules.ts';
import type { EntryType, RuleEntry, SemesterMode, WeekSet } from './scheduleRules.ts';

export type KeepSet = 'A' | 'B' | null;

export interface EditorEntry {
  key: string;            // stable id on screen: the server id, or "new:<tempId>" for an unsaved entry
  id?: string;            // server id (absent for a new entry)
  tempId?: string;        // browser id of a new entry, mapped to a real id by the save
  type: EntryType;        // 'class' | 'consultation' (official, counts toward the weekly hours) | 'added' (extra hours)
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekSet: WeekSet;
  subject?: string;
  room?: string;
  repeat?: boolean;       // added hours: false = "This week only" (Doc 3 Q2)
  date?: string | null;   // added hours: the date of a "This week only" entry
}

export interface SemesterCopy {
  semesterKey: string;
  alternation: boolean;
  keepSet: KeepSet;       // Set A / Set B off: the set kept active; the other is on standby (Doc 3 Q6)
  version: number;
  entries: EditorEntry[];
}

export interface Working { alternation: boolean; keepSet: KeepSet; entries: EditorEntry[] }

export interface SemesterEdit {
  saved: SemesterCopy;
  working: Working;
}

export type BatchOp =
  | { op: 'create'; type: EntryType; tempId: string; data: Record<string, unknown> }
  | { op: 'update'; type: EntryType; id: string; data: Record<string, unknown> }
  | { op: 'delete'; type: EntryType; id: string };

interface ServerRow { _id: string; dayOfWeek: number; startTime: string; endTime: string; weekSet?: string; subject?: string; room?: string; repeat?: boolean; date?: string | null }

/** Turns the schedule rows of a server response (GET /schedule-sets/:id/entries) into editor entries. */
export function fromServer(rows: { classes?: ServerRow[]; official?: ServerRow[]; added?: ServerRow[] }): EditorEntry[] {
  const map = (type: EntryType) => (r: ServerRow): EditorEntry => ({
    key: String(r._id), id: String(r._id), type, dayOfWeek: Number(r.dayOfWeek), startTime: r.startTime, endTime: r.endTime,
    weekSet: setOf(r), ...(type === 'class' ? { subject: r.subject || '', room: r.room || '' } : {}),
    ...(type === 'added' ? { repeat: r.repeat !== false, date: r.repeat === false ? r.date || null : null } : {}),
  });
  return [...(rows.classes || []).map(map('class')), ...(rows.official || []).map(map('consultation')), ...(rows.added || []).map(map('added'))];
}

const FIELDS: Record<EntryType, (keyof EditorEntry)[]> = {
  class: ['dayOfWeek', 'startTime', 'endTime', 'weekSet', 'subject', 'room'],
  consultation: ['dayOfWeek', 'startTime', 'endTime', 'weekSet'],
  added: ['dayOfWeek', 'startTime', 'endTime', 'weekSet', 'repeat', 'date'],
};
const valueOf = (e: EditorEntry, f: keyof EditorEntry): unknown => (f === 'repeat' ? e.repeat !== false : f === 'date' ? (e.repeat === false ? e.date || null : null) : e[f]);
const dataOf = (e: EditorEntry): Record<string, unknown> => Object.fromEntries(FIELDS[e.type].map(f => [f, valueOf(e, f)]));
const sameEntry = (a: EditorEntry, b: EditorEntry): boolean => a.type === b.type && FIELDS[a.type].every(f => String(valueOf(a, f) ?? '') === String(valueOf(b, f) ?? ''));

/** The batch operations that turn the saved copy into the working copy. */
export function diffToOps(edit: SemesterEdit): BatchOp[] {
  const ops: BatchOp[] = [];
  const workingById = new Map(edit.working.entries.filter(e => e.id).map(e => [e.id as string, e]));
  for (const s of edit.saved.entries) {
    const w = s.id ? workingById.get(s.id) : undefined;
    if (!w) ops.push({ op: 'delete', type: s.type, id: s.id as string });
    else if (!sameEntry(s, w)) ops.push({ op: 'update', type: s.type, id: s.id as string, data: dataOf(w) });
  }
  for (const w of edit.working.entries) {
    if (!w.id && w.tempId) ops.push({ op: 'create', type: w.type, tempId: w.tempId, data: dataOf(w) });
  }
  return ops;
}

/** Did the Set A / Set B switch (or the kept set) change? */
export const modeChanged = (edit: SemesterEdit): boolean =>
  edit.working.alternation !== edit.saved.alternation || (edit.working.keepSet || null) !== (edit.saved.keepSet || null);

/** Number of pending changes (entries added, changed or removed, plus a changed Set A / Set B switch). */
export function changeCount(edit: SemesterEdit): number {
  return diffToOps(edit).length + (modeChanged(edit) ? 1 : 0);
}

const NO_MODE: SemesterMode = { alternation: true }; // every entry as tagged
/** The entry as it applies (its effective set), or null while on standby (Set A / Set B off, the set not kept). */
const asRule = (e: EditorEntry, mode: SemesterMode = NO_MODE): RuleEntry | null => {
  const set = effectiveSet(e, mode);
  return set === null ? null : { type: e.type, dayOfWeek: e.dayOfWeek, startTime: e.startTime, endTime: e.endTime, weekSet: set, subject: e.subject, repeat: e.repeat, date: e.date };
};
/** Is this entry on standby in the working copy (Doc 3 Q6)? */
export const isStandbyEntry = (e: EditorEntry, mode: SemesterMode): boolean => effectiveSet(e, mode) === null;

/** Overlapping pairs among the entries in effect (the shared rule), as entry keys. Standby entries take no part. */
export function conflictPairs(entries: readonly EditorEntry[], mode: SemesterMode = NO_MODE): [string, string][] {
  const live = entries.map(e => ({ e, r: asRule(e, mode) })).filter((x): x is { e: EditorEntry; r: RuleEntry } => x.r !== null);
  return findConflicts(live.map(x => x.r)).map(([i, j]) => [live[i].e.key, live[j].e.key]);
}

/** The entries of `entries` in effect that the candidate would overlap (the candidate's own key is skipped). */
export function overlapsWith(candidate: EditorEntry, entries: readonly EditorEntry[], mode: SemesterMode = NO_MODE): EditorEntry[] {
  const c = asRule(candidate, mode) || asRule(candidate);
  return entries.filter(e => {
    if (e.key === candidate.key) return false;
    const r = asRule(e, mode);
    return Boolean(c && r && findConflicts([c, r]).length > 0);
  });
}

/**
 * The weekly consultation-hours problem the server would refuse, or null. Like the server, it only applies when the
 * official hours changed, or when Set A / Set B changed in a semester that already has hours.
 */
export function totalsProblem(edit: SemesterEdit, role: string): string | null {
  const ops = diffToOps(edit);
  const official = edit.working.entries.filter(e => e.type === 'consultation');
  const touched = ops.some(o => o.type === 'consultation') || (modeChanged(edit) && official.length > 0);
  return touched ? weeklyHoursProblem(edit.working, role) : null;
}

/** The weekly total of the working copy's official hours as they apply, whether or not they changed (null when fine). */
export function weeklyHoursProblem(working: Working, role: string): string | null {
  const live = working.entries.filter(e => e.type === 'consultation').map(e => asRule(e, working)).filter((r): r is RuleEntry => r !== null);
  return weeklyTotalsError(role, live, working.alternation);
}

/** Counts of Set A and Set B entries (turning Set A / Set B off is blocked while both have entries). */
export function setCounts(entries: readonly EditorEntry[]): { A: number; B: number } {
  return { A: entries.filter(e => e.weekSet === 'A').length, B: entries.filter(e => e.weekSet === 'B').length };
}

export type AlternationResult =
  | { ok: true; working: Working }
  | { ok: false; needsChoice: true; counts: { A: number; B: number } }
  | { ok: false; needsChoice?: false; error: string };

/**
 * Turns Set A / Set B on or off in the working copy (Doc 3 Q6). Turning it off keeps one set active: `keepSet`, or the
 * only set that has entries. With both sets in use and no choice yet, it asks (needsChoice). Nothing is deleted: the
 * other set's saved entries stay on standby. Unsaved entries of the kept set become every week; unsaved entries of
 * the other set must be removed first (the server would refuse them).
 */
export function setAlternation(working: Working, on: boolean, keepSet?: 'A' | 'B'): AlternationResult {
  if (on) return { ok: true, working: { ...working, alternation: true, keepSet: null } };
  const c = setCounts(working.entries);
  if (!c.A && !c.B) return { ok: true, working: { ...working, alternation: false, keepSet: null } };
  const keep = keepSet || (c.A && !c.B ? 'A' : !c.A && c.B ? 'B' : null);
  if (!keep) return { ok: false, needsChoice: true, counts: c };
  const other = keep === 'A' ? 'B' : 'A';
  const unsavedOther = working.entries.filter(e => !e.id && e.weekSet === other).length;
  if (unsavedOther) return { ok: false, error: `Remove the ${unsavedOther} unsaved Set ${other} ${unsavedOther === 1 ? 'entry' : 'entries'} first, or save them before turning Set A / Set B off.` };
  return {
    ok: true,
    working: { alternation: false, keepSet: keep, entries: working.entries.map(e => (!e.id && e.weekSet === keep ? { ...e, weekSet: 'ALL' as WeekSet } : e)) },
  };
}

export interface ServerError { semesterKey?: string; opIndex?: number | null; id?: string; tempId?: string; field?: string; message: string }

/** Matches the server's 422 errors to entry keys (by id / tempId, or the operation index). General ones have no key. */
export function errorsByKey(errors: readonly ServerError[], semesterKey: string, ops: readonly BatchOp[]): { byKey: Map<string, string>; general: string[] } {
  const byKey = new Map<string, string>();
  const general: string[] = [];
  for (const e of errors) {
    if (e.semesterKey && e.semesterKey !== semesterKey) continue;
    const op = typeof e.opIndex === 'number' ? ops[e.opIndex] : undefined;
    const key = e.id || (e.tempId ? `new:${e.tempId}` : undefined)
      || (op ? (op.op === 'create' ? `new:${op.tempId}` : op.id) : undefined);
    if (key) byKey.set(key, e.message); else general.push(e.message);
  }
  return { byKey, general };
}

let tempCounter = 0;
/** A browser id for a new entry. */
export function newTempId(): string {
  tempCounter += 1;
  return `t${Date.now().toString(36)}${tempCounter}`;
}

/** "2026-2027-S1" -> "1st Semester 2026-2027". */
export function semesterLabel(key: string | null | undefined): string {
  const m = /^(\d{4}-\d{4})-S([12])$/.exec(String(key || ''));
  return m ? `${m[2] === '1' ? '1st' : '2nd'} Semester ${m[1]}` : 'Schedule';
}
