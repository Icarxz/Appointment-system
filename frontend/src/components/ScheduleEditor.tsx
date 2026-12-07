import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  Badge, Box, Button, ButtonGroup, Flex, FormControl, FormHelperText, FormLabel, HStack, Input, Modal, ModalBody,
  ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Select, Switch, Text, useColorModeValue, useToast,
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { visibleDays, DAY_SHORT, DAY_LONG, CONSULTATION_DAYS } from '../utils/daySettings';
import { friendlyError, responseError } from '../utils/friendlyError';
import { moveInterval, resizeInterval } from '../utils/calendarMath';
import { ADDED_FIRST_MINUTE, validateEntryShape, describe as describeEntry, inEffect } from '../utils/scheduleRules';
import type { EntryType, WeekSet } from '../utils/scheduleRules';
import {
  changeCount, conflictPairs, diffToOps, errorsByKey, fromServer, isStandbyEntry, modeChanged, newTempId, overlapsWith,
  semesterLabel, setAlternation, setCounts, totalsProblem, weeklyHoursProblem,
} from '../utils/scheduleEditorState';
import type { BatchOp, EditorEntry, KeepSet, SemesterEdit, ServerError, Working } from '../utils/scheduleEditorState';

// Master Schedule > Edit Schedule (CCIS SYNC Doc 2). One weekly grid for classes AND consultation hours.
// Every change (add, edit, delete, drag, resize, Set A / Set B switch) stays PENDING until "Save Changes", which sends
// all pending changes of every semester in one request (POST /api/faculty/schedule/batch, all or nothing).
//   - The modal BLOCKS an overlap (inline error, it stays open). The calendar ALLOWS one while dragging: the blocks turn
//     red and Save is disabled until it is fixed. This difference is on purpose (rearranging needs a temporary overlap).
//   - A drag or resize that would be invalid (outside 7:00 AM - 7:00 PM, a consultation on a weekend, ...) snaps back.
//   - Overlap rule: utils/scheduleRules.ts (the same cases as the server). The server checks everything again on save.
// Touch screens: tap a block to edit it in the modal (dragging is mouse / pen only, so scrolling keeps working).
// Keyboard: every block is a button; Enter opens the modal, where day and times can be changed.
// Doc 3: added hours can be "Every week" or "This week only" (a date this week, current semester only) and may be on
// Saturday or Sunday. Turning Set A / Set B off asks which set to keep active; the other set's entries stay on standby
// (shown greyed on request, not editable, removable) until Set A / Set B is turned on again.

const FIRST = 7 * 60;
const LAST = 19 * 60;
const STEP = 30;
const ROW_PX = 24;
const ROWS = (LAST - FIRST) / STEP;
const DRAG_PX = 4;
const API = import.meta.env.VITE_API_URL;

const toMin = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const toHHMM = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const clock = (min: number): string => `${((Math.floor(min / 60) + 11) % 12) + 1}:${String(min % 60).padStart(2, '0')} ${Math.floor(min / 60) >= 12 ? 'PM' : 'AM'}`;
const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, Math.floor((to - from) / STEP) + 1) }, (_, i) => from + i * STEP);
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 0];
const SET_LABEL: Record<WeekSet, string> = { ALL: 'Every week', A: 'Set A', B: 'Set B' };
const shortDate = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const dayOfIso = (d: string): number => new Date(`${d}T00:00:00Z`).getUTCDay();
const TYPE_LABEL: Record<EntryType, string> = { class: 'Class', consultation: 'Consultation hours', added: 'Added consultation hours' };

type View = 'A' | 'B' | 'BOTH';
type DragMode = 'move' | 'start' | 'end';
interface DragState { key: string; mode: DragMode; x: number; y: number; colWidth: number; colIndex: number; moved: boolean; preview: { dayOfWeek: number; startTime: string; endTime: string } | null }
interface Draft {
  key: string | null; group: 'class' | 'consultation'; consultKind: 'consultation' | 'added';
  dayOfWeek: number; start: number; end: number; subject: string; room: string; weekSet: WeekSet; error: string;
  repeat: boolean; date: string; standby: boolean;   // added hours: Every week / This week only (+ date); a standby entry is read-only
}
interface Window { from: string; to: string }
interface Meta { carriedFrom: string | null; needsReview: boolean; oneTimeWindow: Window | null }
interface SaveProblem { general: string[]; byKey: Map<string, string>; stale: boolean }
interface SemesterResponse {
  semesterKey: string | null; currentKey: string; nextKey: string; alternation: boolean; keepSet?: KeepSet; version: number;
  carriedFrom: string | null; needsReview: boolean; oneTimeWindow?: Window | null;
  classes: Parameters<typeof fromServer>[0]['classes']; official: Parameters<typeof fromServer>[0]['official']; added: Parameters<typeof fromServer>[0]['added'];
  error?: string;
}

interface Props {
  facultyId: string;
  facultyName: string;
  role: 'FACULTY' | 'DEAN';
  onDirtyChange?: (dirty: boolean) => void;
}

export default function ScheduleEditor({ facultyId, facultyName, role, onDirtyChange }: Props) {
  const toast = useToast();
  const border = useColorModeValue('#dde3ec', '#1e3048');
  const muted = useColorModeValue('#6b7fa0', '#7a93b0');
  const text = useColorModeValue('#0f2240', '#e8f0fe');
  const barBg = useColorModeValue('white', '#0f1b2d');
  const reviewBg = useColorModeValue('orange.50', 'rgba(251,146,60,0.12)');
  const colors = {
    class: { bg: useColorModeValue('#cbd5e1', '#334155'), fg: useColorModeValue('#0f2240', '#ffffff') },
    consultation: { bg: useColorModeValue('#bbf7d0', '#14532d'), fg: useColorModeValue('#14532d', '#dcfce7') },
    added: { bg: useColorModeValue('#ccfbf1', '#134e4a'), fg: useColorModeValue('#134e4a', '#ccfbf1') },
    conflict: { bg: useColorModeValue('#fecaca', '#7f1d1d'), fg: useColorModeValue('#7f1d1d', '#fee2e2') },
  };

  const [keys, setKeys] = useState<{ currentKey: string; nextKey: string } | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [edits, setEdits] = useState<Record<string, SemesterEdit>>({});
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<View>('A');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [note, setNote] = useState('');
  const [showWeekend, setShowWeekend] = useState(false);
  const [keepChoice, setKeepChoice] = useState<{ A: number; B: number } | null>(null); // "Which schedule to keep active?"

  // ---- loading ------------------------------------------------------------------------------------------------
  const fetchSemester = useCallback(async (semesterKey?: string): Promise<SemesterResponse> => {
    const q = semesterKey ? `?semesterKey=${encodeURIComponent(semesterKey)}` : '';
    const res = await authFetch(`${API}/api/faculty/semester-schedule/${facultyId}${q}`);
    const data = await res.json() as SemesterResponse;
    if (!res.ok) throw responseError(res, data.error || 'Could not load the schedule. Please try again.');
    return data;
  }, [facultyId]);

  const store = (key: string, data: SemesterResponse) => {
    const entries = fromServer(data);
    const alt = Boolean(data.alternation);
    const keepSet: KeepSet = !alt && (data.keepSet === 'A' || data.keepSet === 'B') ? data.keepSet : null;
    setEdits(prev => ({ ...prev, [key]: { saved: { semesterKey: key, alternation: alt, keepSet, version: data.version || 0, entries }, working: { alternation: alt, keepSet, entries } } }));
    setMeta(prev => ({ ...prev, [key]: { carriedFrom: data.carriedFrom, needsReview: Boolean(data.needsReview), oneTimeWindow: data.oneTimeWindow || null } }));
  };

  // Loads the current semester (and learns which one is next). Also used by "Try again" and after a stale save.
  const loadAll = useCallback((isCancelled: () => boolean = () => false) => fetchSemester()
    .then(first => {
      if (isCancelled()) return;
      setKeys({ currentKey: first.currentKey, nextKey: first.nextKey });
      setEdits({});
      store(first.currentKey, first);
      setSelectedKey(k => (k && (k === first.currentKey || k === first.nextKey) ? k : first.currentKey));
      setProblem(null);
    })
    .catch(e => { if (!isCancelled()) setLoadError(friendlyError(e, 'Could not load the schedule. Please try again.')); })
    .finally(() => { if (!isCancelled()) setLoading(false); }), [fetchSemester]);

  useEffect(() => {
    let cancelled = false;
    void loadAll(() => cancelled);
    return () => { cancelled = true; };
  }, [loadAll]);
  const reload = () => { setLoading(true); setLoadError(''); void loadAll(); };

  // The next semester is loaded the first time it is opened.
  useEffect(() => {
    if (!selectedKey || edits[selectedKey] || loading) return;
    let cancelled = false;
    fetchSemester(selectedKey).then(d => { if (!cancelled) store(selectedKey, d); })
      .catch(e => { if (!cancelled) setLoadError(friendlyError(e, 'Could not load that semester. Please try again.')); });
    return () => { cancelled = true; };
  }, [selectedKey, edits, loading, fetchSemester]);

  // ---- derived ------------------------------------------------------------------------------------------------
  const edit = edits[selectedKey];
  const working: Working = edit ? edit.working : { alternation: false, keepSet: null, entries: [] as EditorEntry[] };
  const alternation = working.alternation;
  const keepSet = working.keepSet;
  const standbySet: 'A' | 'B' | null = !alternation && keepSet ? (keepSet === 'A' ? 'B' : 'A') : null;
  const standbyCount = standbySet ? working.entries.filter(e => isStandbyEntry(e, working)).length : 0;
  const pendingBySemester = useMemo(() => Object.fromEntries(Object.entries(edits).map(([k, e]) => [k, changeCount(e)])), [edits]);
  const pendingTotal = Object.values(pendingBySemester).reduce((a, b) => a + b, 0);
  const dirty = pendingTotal > 0;
  const conflictsBySemester = useMemo(() => Object.fromEntries(Object.entries(edits).map(([k, e]) => [k, conflictPairs(e.working.entries, e.working)])), [edits]);
  const conflictTotal = Object.values(conflictsBySemester).reduce((a, p) => a + p.length, 0);
  const redKeys = useMemo(() => new Set((conflictsBySemester[selectedKey] || []).flat()), [conflictsBySemester, selectedKey]);
  const totals = useMemo(() => Object.entries(edits).map(([k, e]) => [k, totalsProblem(e, role)] as const).filter(([, p]) => p), [edits, role]);
  const canSave = dirty && !saving && conflictTotal === 0 && totals.length === 0;

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Set A / Set B on: the chosen view. Off: the entries in effect, plus the standby set (greyed) when asked for.
  const visible = working.entries.filter(e => (alternation
    ? view === 'BOTH' || e.weekSet === 'ALL' || e.weekSet === view
    : !isStandbyEntry(e, working) || view === standbySet)); // off: the standby set's tab also shows its entries, greyed
  // A weekend column with any entry (a class, or added hours on Saturday / Sunday) is always shown.
  const DAY_VALUES = visibleDays({ classDays: working.entries.map(e => e.dayOfWeek), showWeekend });
  const weekendHasClass = working.entries.some(e => e.dayOfWeek === 0 || e.dayOfWeek === 6);

  const updateWorking = (fn: (w: SemesterEdit['working']) => SemesterEdit['working']) => {
    setEdits(prev => (prev[selectedKey] ? { ...prev, [selectedKey]: { ...prev[selectedKey], working: fn(prev[selectedKey].working) } } : prev));
    setProblem(p => (p && p.stale ? p : null)); // a new edit clears the old save errors (they may no longer apply)
  };

  // ---- drag and resize (pending only) -------------------------------------------------------------------------
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);

  const startDrag = (e: ReactPointerEvent<HTMLElement>, entry: EditorEntry, mode: DragMode, colIndex: number) => {
    if (e.pointerType === 'touch' || e.button !== 0 || saving || isStandbyEntry(entry, working)) return; // standby: read-only
    e.preventDefault();      // no text selection or native drag, which used to cancel the gesture (upward drags)
    e.stopPropagation();
    const column = e.currentTarget.closest('[data-grid-column]') as HTMLElement | null;
    const colWidth = column ? column.getBoundingClientRect().width : 92;
    setNote('');
    setDrag({ key: entry.key, mode, x: e.clientX, y: e.clientY, colWidth, colIndex, moved: false, preview: null });
  };

  const previewFor = useCallback((d: DragState, clientX: number, clientY: number) => {
    const entry = working.entries.find(x => x.key === d.key);
    if (!entry) return null;
    const deltaMinutes = Math.round((clientY - d.y) / ROW_PX) * STEP; // negative when dragging up
    const iv = { id: entry.key, dayOfWeek: entry.dayOfWeek, startTime: entry.startTime, endTime: entry.endTime };
    if (d.mode === 'start') return resizeInterval(iv, 'start', toMin(entry.startTime) + deltaMinutes);
    if (d.mode === 'end') return resizeInterval(iv, 'end', toMin(entry.endTime) + deltaMinutes);
    // "This week only" hours stay on their date: they move up and down only (change the date in the entry instead).
    const deltaCols = entry.repeat === false ? 0 : Math.round((clientX - d.x) / d.colWidth);
    const target = Math.min(DAY_VALUES.length - 1, Math.max(0, d.colIndex + deltaCols));
    const moved = moveInterval(iv, deltaMinutes, 0);
    return moved ? { ...moved, dayOfWeek: DAY_VALUES[target] } : null;
  }, [working.entries, DAY_VALUES]);

  useEffect(() => {
    dragRef.current = drag; // the window listeners below read the latest drag through this
    if (!drag) return;
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.abs(ev.clientX - d.x) > DRAG_PX || Math.abs(ev.clientY - d.y) > DRAG_PX;
      if (!moved) return;
      ev.preventDefault();
      setDrag({ ...d, moved: true, preview: previewFor(d, ev.clientX, ev.clientY) });
    };
    const finish = (ev: PointerEvent, cancelled: boolean) => {
      const d = dragRef.current;
      setDrag(null);
      if (!d || !d.moved) return;
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      if (cancelled) return;
      const entry = working.entries.find(x => x.key === d.key);
      const p = previewFor(d, ev.clientX, ev.clientY);
      if (!entry) return;
      if (!p) { setNote('That move is not possible, so the block went back.'); return; }
      if (p.dayOfWeek === entry.dayOfWeek && p.startTime === entry.startTime && p.endTime === entry.endTime) return;
      const check = validateEntryShape(entry.type, { ...entry, ...p });
      if (!check.ok) { setNote(`${check.error} The block went back.`); return; }        // hard-invalid: snap back
      updateWorking(w => ({ ...w, entries: w.entries.map(x => (x.key === d.key ? { ...x, ...p } : x)) })); // set and semester never change
    };
    const onUp = (ev: PointerEvent) => finish(ev, false);
    const onCancel = (ev: PointerEvent) => finish(ev, true);
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setDrag(null); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel); window.removeEventListener('keydown', onKey);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, working.entries, previewFor]);

  // ---- modal ---------------------------------------------------------------------------------------------------
  const defaultSet: WeekSet = alternation && view !== 'BOTH' ? view : 'ALL';
  const openNew = (day: number, start: number) => {
    setConfirmDelete(false);
    setDraft({ key: null, group: 'class', consultKind: 'consultation', dayOfWeek: day, start, end: Math.min(start + 60, LAST), subject: '', room: '', weekSet: defaultSet, error: '', repeat: true, date: '', standby: false });
  };
  const openEdit = (e: EditorEntry) => {
    setConfirmDelete(false);
    setDraft({
      key: e.key, group: e.type === 'class' ? 'class' : 'consultation', consultKind: e.type === 'added' ? 'added' : 'consultation',
      dayOfWeek: e.dayOfWeek, start: toMin(e.startTime), end: toMin(e.endTime), subject: e.subject || '', room: e.room || '', weekSet: e.weekSet, error: '',
      repeat: e.repeat !== false, date: e.date || '', standby: isStandbyEntry(e, working),
    });
  };
  const onColumnClick = (day: number, e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClick.current || !edit) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const row = Math.min(ROWS - 1, Math.max(0, Math.floor((e.clientY - rect.top) / ROW_PX)));
    openNew(day, FIRST + row * STEP);
  };
  const setD = (patch: Partial<Draft>) => setDraft(d => (d ? { ...d, ...patch, error: '' } : d));
  const draftType: EntryType | null = draft ? (draft.group === 'class' ? 'class' : draft.consultKind) : null;

  const applyDraft = () => {
    if (!draft || !draftType) return;
    const existing = draft.key ? working.entries.find(x => x.key === draft.key) : undefined;
    if (draft.standby) return;
    const oneTime = draftType === 'added' && !draft.repeat;
    // With Set A / Set B off, an entry of the kept set keeps its tag (it applies every week while it is off).
    const weekSet: WeekSet = alternation ? draft.weekSet : (existing && existing.weekSet === keepSet ? existing.weekSet : 'ALL');
    const raw = {
      dayOfWeek: draft.dayOfWeek, startTime: toHHMM(draft.start), endTime: toHHMM(draft.end), weekSet, subject: draft.subject, room: draft.room,
      ...(draftType === 'added' ? { repeat: draft.repeat, date: oneTime ? draft.date : null } : {}),
    };
    const check = validateEntryShape(draftType, raw);
    if (!check.ok) { setDraft({ ...draft, error: check.error }); return; }
    const win = m?.oneTimeWindow;
    if (oneTime && (!win || draft.date < win.from || draft.date > win.to)) {
      setDraft({ ...draft, error: win ? `Choose a date from ${longDate(win.from)} to ${longDate(win.to)}.` : '"This week only" hours can only be added to the current semester.' });
      return;
    }
    const tempId = existing?.tempId || (existing ? undefined : newTempId());
    const candidate: EditorEntry = {
      key: existing ? existing.key : `new:${tempId}`, ...(existing?.id ? { id: existing.id } : {}), ...(tempId ? { tempId } : {}),
      type: draftType, dayOfWeek: check.value.dayOfWeek, startTime: check.value.startTime, endTime: check.value.endTime, weekSet: check.value.weekSet,
      ...(draftType === 'class' ? { subject: check.value.subject, room: check.value.room } : {}),
      ...(draftType === 'added' ? { repeat: check.value.repeat !== false, date: check.value.repeat === false ? check.value.date || null : null } : {}),
    };
    const clash = overlapsWith(candidate, working.entries, working)[0];
    if (clash) { setDraft({ ...draft, error: `This overlaps ${describeEntry(clash)}. Change the day or time.` }); return; } // blocked in the modal
    updateWorking(w => ({ ...w, entries: existing ? w.entries.map(x => (x.key === existing.key ? candidate : x)) : [...w.entries, candidate] }));
    setDraft(null);
  };
  const removeDraft = () => {
    if (!draft || !draft.key) return;
    const key = draft.key;
    updateWorking(w => ({ ...w, entries: w.entries.filter(x => x.key !== key) }));
    setDraft(null);
  };

  // ---- alternation, discard, save ------------------------------------------------------------------------------
  // Doc 3 Q6: turning it off keeps one set active (asked when both sets have entries); the other goes on standby.
  const toggleAlternation = (on: boolean, keep?: 'A' | 'B') => {
    const r = setAlternation(working, on, keep);
    if (!r.ok) {
      if (r.needsChoice) { setKeepChoice(r.counts); return; }
      setNote(`Set A / Set B cannot be turned off yet. ${r.error}`);
      return;
    }
    setKeepChoice(null);
    setNote('');
    updateWorking(() => r.working);
    setView(on ? 'A' : r.working.keepSet || 'A');
  };

  const discard = () => {
    setEdits(prev => Object.fromEntries(Object.entries(prev).map(([k, e]) => [k, { ...e, working: { alternation: e.saved.alternation, keepSet: e.saved.keepSet, entries: e.saved.entries } }])));
    setProblem(null);
    setNote('');
  };

  const save = async () => {
    if (!canSave) return;
    const parts = Object.entries(edits).filter(([k]) => pendingBySemester[k] > 0);
    const opsByKey: Record<string, BatchOp[]> = Object.fromEntries(parts.map(([k, e]) => [k, diffToOps(e)]));
    setSaving(true);
    setProblem(null);
    try {
      const res = await authFetch(`${API}/api/faculty/schedule/batch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          facultyId,
          semesters: parts.map(([k, e]) => ({
            semesterKey: k, baseVersion: e.saved.version, ops: opsByKey[k],
            ...(modeChanged(e) ? { alternation: e.working.alternation, keepSet: e.working.alternation ? null : e.working.keepSet } : {}),
          })),
        }),
      });
      const data = await res.json() as { error?: string; code?: string; errors?: ServerError[] };
      if (res.status === 422 && Array.isArray(data.errors)) {
        const byKey = new Map<string, string>();
        const general: string[] = [];
        for (const [k] of parts) {
          const r = errorsByKey(data.errors, k, opsByKey[k]);
          r.byKey.forEach((v, key) => byKey.set(key, v));
          general.push(...r.general.map(m => (parts.length > 1 ? `${semesterLabel(k)}: ${m}` : m)));
        }
        setProblem({ general, byKey, stale: false });
      } else if (res.status === 409 && data.code === 'STALE') {
        setProblem({ general: [data.error || 'This schedule was changed somewhere else.'], byKey: new Map(), stale: true });
      } else if (!res.ok) {
        throw responseError(res, data.error || 'Could not save the schedule. Please try again.');
      } else {
        // Saved: show what the server now has (new entries get their real ids from it).
        const fresh = await Promise.all(Object.keys(edits).map(async k => [k, await fetchSemester(k)] as const));
        fresh.forEach(([k, d]) => store(k, d));
        toast({ title: 'Schedule saved', description: 'Your weekly view now shows these changes.', status: 'success', duration: 3000 });
      }
    } catch (e) {
      setProblem({ general: [friendlyError(e, 'Could not save the schedule. Your changes are still here; try again.')], byKey: new Map(), stale: false });
    }
    setSaving(false);
  };

  // ---- render --------------------------------------------------------------------------------------------------
  const rowLabels = Array.from({ length: ROWS }, (_, i) => FIRST + i * STEP);
  const officialMinutes = (set: 'A' | 'B' | null) => inEffect(working.entries, working)   // standby hours do not count
    .filter(e => e.type === 'consultation' && (!set || e.weekSet === 'ALL' || e.weekSet === set))
    .reduce((t, e) => t + toMin(e.endTime) - toMin(e.startTime), 0);
  const hoursText = (min: number) => `${(min / 60).toFixed(1)} / 4.0 hours`;
  const counts = setCounts(working.entries);
  // Doc 3 Q1: everyone, the Dean included, needs exactly 4 hours. Saved hours that do not add up are flagged here; the
  // next change to the consultation hours must fix them (other changes still save).
  const savedHoursProblem = edit && working.entries.some(e => e.type === 'consultation') && !totalsProblem(edit, role) ? weeklyHoursProblem(working, role) : null;

  const m = meta[selectedKey];
  const win = m?.oneTimeWindow || null;

  if (loadError && !edit) {
    return (
      <Box>
        <Text color="red.500" mb={2} role="alert">{loadError}</Text>
        <Button size="sm" onClick={reload}>Try again</Button>
      </Box>
    );
  }

  return (
    <Box position="relative">
      <Flex justify="space-between" align="flex-start" mb={3} gap={3} wrap="wrap">
        <Box maxW="640px">
          <Text fontWeight="700" color={text}>{facultyName}</Text>
          <Text fontSize="xs" color={muted}>
            Add, edit, or remove class schedules and consultation hours. Your weekly view updates after you save.
            Drag a block to move it, or drag its top or bottom edge to change the time.
          </Text>
          {note && <Text fontSize="xs" color="red.500" role="alert" mt={1}>{note}</Text>}
        </Box>
        <HStack spacing={2} wrap="wrap">
          <Button size="sm" variant={showWeekend ? 'solid' : 'outline'} colorScheme="blue" aria-pressed={showWeekend}
            title={weekendHasClass ? 'A weekend column that has entries is always shown' : 'Show empty Saturday and Sunday columns, to add a weekend class'}
            onClick={() => setShowWeekend(v => !v)}>Show weekend</Button>
          <Button size="sm" colorScheme="blue" onClick={() => openNew(1, 8 * 60)} isDisabled={!edit}>Add Schedule Entry</Button>
        </HStack>
      </Flex>

      {/* Semester, Set A / Set B switch and set view */}
      {keys && (
        <Flex gap={3} mb={3} wrap="wrap" align="center">
          {/* Four tabs: each semester's Set A and Set B. "Both sets" (alternation on) highlights both tabs of the semester. */}
          <ButtonGroup size="sm" isAttached variant="outline" role="tablist" aria-label="Semester and week set">
            {[keys.currentKey, keys.nextKey].flatMap((k, i) => (['A', 'B'] as const).map(s => {
              const active = selectedKey === k && (view === s || (view === 'BOTH' && edits[k]?.working.alternation));
              return (
                <Button key={`${k}-${s}`} role="tab" aria-selected={!!active} variant={active ? 'solid' : 'outline'} colorScheme="blue"
                  title={`${semesterLabel(k)} ${i === 0 ? '(current)' : '(next)'}, Set ${s} weeks`}
                  onClick={() => { setSelectedKey(k); setView(s); }}>
                  {semesterLabel(k).replace(' Semester', ' Sem')} · Set {s}{pendingBySemester[k] ? ' •' : ''}
                </Button>
              );
            }))}
          </ButtonGroup>
          <FormControl display="flex" alignItems="center" w="auto">
            <Switch id="alternation" isChecked={alternation} isDisabled={!edit || saving} onChange={e => toggleAlternation(e.target.checked)} mr={2} />
            <FormLabel htmlFor="alternation" mb={0} fontSize="sm" color={text}>Alternate weekly (Set A / Set B)</FormLabel>
          </FormControl>
          {alternation && (
            <Button size="sm" variant={view === 'BOTH' ? 'solid' : 'outline'} colorScheme="purple" aria-pressed={view === 'BOTH'}
              onClick={() => setView(v => (v === 'BOTH' ? 'A' : 'BOTH'))}>Both sets</Button>
          )}
        </Flex>
      )}

      {edit && !alternation && (
        <Text fontSize="xs" color={muted} mb={2}>
          {standbySet
            ? `Set A / Set B is off. Set ${keepSet} is your active schedule every week${standbyCount ? `; the Set ${standbySet} tab also shows its ${standbyCount} ${standbyCount === 1 ? 'entry' : 'entries'} on standby (greyed: kept, not used)` : ''}.`
            : 'Set A / Set B is off for this semester, so both tabs show the same every-week schedule. Turn on Alternate weekly to plan Set A and Set B weeks separately.'}
        </Text>
      )}
      {savedHoursProblem && (
        <Box borderWidth="1px" borderColor="orange.300" bg={reviewBg} borderRadius="md" p={3} mb={3} role="status">
          <Text fontSize="sm" color={text}>
            {savedHoursProblem} Consultation hours must total exactly 4 hours a week. Other changes still save; your next change to the consultation hours must bring them to 4 hours.
          </Text>
        </Box>
      )}

      {m && m.needsReview && (
        <Box borderWidth="1px" borderColor="orange.300" bg={reviewBg} borderRadius="md" p={3} mb={3} role="status">
          <Text fontSize="sm" color={text}>
            This schedule was carried over from {semesterLabel(m.carriedFrom)} because nothing was prepared for {semesterLabel(selectedKey)}.
            Please review it; saving any change marks it as reviewed.
          </Text>
        </Box>
      )}

      <Flex gap={4} mb={2} wrap="wrap" fontSize="xs" color={muted} align="center">
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.class.bg} /><Text>Class</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.consultation.bg} /><Text>Consultation hours</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.added.bg} borderWidth="1px" borderStyle="dashed" borderColor={colors.added.fg} /><Text>Added hours</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.conflict.bg} /><Text>Overlap</Text></HStack>
        <Text>
          Consultation hours: {alternation ? `Set A weeks ${hoursText(officialMinutes('A'))} · Set B weeks ${hoursText(officialMinutes('B'))}` : hoursText(officialMinutes(null))}
        </Text>
      </Flex>

      <Box overflowX="auto" opacity={loading || !edit ? 0.6 : 1}>
        <Flex minW={`${58 + DAY_VALUES.length * 92}px`} borderWidth="1px" borderColor={border} borderRadius="md" overflow="hidden">
          <Box w="58px" flexShrink={0} borderRightWidth="1px" borderColor={border}>
            <Box h="28px" />
            {rowLabels.map(min => (
              <Text key={min} h={`${ROW_PX}px`} fontSize="10px" color={muted} textAlign="right" pr={1} lineHeight={`${ROW_PX}px`}>{clock(min)}</Text>
            ))}
          </Box>
          {DAY_VALUES.map((day, i) => (
            <Box key={day} flex="1" minW="0" borderRightWidth={i < DAY_VALUES.length - 1 ? '1px' : 0} borderColor={border}>
              <Text h="28px" lineHeight="28px" textAlign="center" fontSize="xs" fontWeight="700" color={text} borderBottomWidth="1px" borderColor={border}>{DAY_SHORT[day]}</Text>
              <Box data-grid-column position="relative" h={`${ROWS * ROW_PX}px`} cursor="cell" onClick={(e) => onColumnClick(day, e)} aria-label={`${DAY_LONG[day]} column`}>
                {rowLabels.map((min, r) => (
                  <Box key={min} position="absolute" left={0} right={0} top={`${r * ROW_PX}px`} borderTopWidth={r ? '1px' : 0}
                    borderTopStyle={min % 60 === 0 ? 'solid' : 'dashed'} borderColor={border} opacity={min % 60 === 0 ? 0.9 : 0.5} pointerEvents="none" />
                ))}
                {visible.map(e => (drag && drag.moved && drag.preview && drag.key === e.key ? { ...e, ...drag.preview } : e)).filter(e => e.dayOfWeek === day).map(e => {
                  const top = ((toMin(e.startTime) - FIRST) / STEP) * ROW_PX;
                  const height = Math.max(ROW_PX - 2, ((toMin(e.endTime) - toMin(e.startTime)) / STEP) * ROW_PX - 2);
                  const dragging = !!drag && drag.moved && drag.key === e.key;
                  const red = redKeys.has(e.key);
                  const serverError = problem?.byKey.get(e.key);
                  const standby = isStandbyEntry(e, working);
                  const palette = red ? colors.conflict : colors[e.type];
                  // "Both sets" view: Set A on the left half, Set B on the right half, every-week entries full width.
                  // Standby entries (when shown) take the right half, greyed.
                  const half = (alternation && view === 'BOTH' && e.weekSet !== 'ALL') || standby;
                  const left = half && (standby || e.weekSet === 'B') ? '50%' : '2px';
                  const right = half && !standby && e.weekSet === 'A' ? '50%' : '2px';
                  const once = e.repeat === false && e.date ? ` · ${shortDate(e.date)} only` : '';
                  const label = (e.type === 'class' ? (e.subject || 'Class') : TYPE_LABEL[e.type]) + (standby ? ' (standby)' : '');
                  return (
                    <Box
                      as="button" key={e.key} position="absolute" left={left} right={right} top={`${top + 1}px`} h={`${height}px`}
                      bg={palette.bg} color={palette.fg} borderRadius="sm" px={1} py="1px" overflow="hidden" textAlign="left"
                      borderWidth={red || serverError ? '2px' : e.type === 'added' ? '1px' : 0}
                      borderStyle={e.type === 'added' && !red && !serverError ? 'dashed' : 'solid'}
                      borderColor={red ? 'red.500' : serverError ? 'orange.400' : colors.added.fg}
                      cursor={standby ? 'pointer' : dragging ? 'grabbing' : 'grab'} opacity={standby ? 0.45 : dragging ? 0.85 : 1} zIndex={dragging ? 3 : red ? 2 : 1}
                      style={{ userSelect: 'none', touchAction: 'manipulation' }}
                      _hover={{ boxShadow: '0 0 0 2px #2563eb' }}
                      onPointerDown={(ev: ReactPointerEvent<HTMLElement>) => startDrag(ev, e, 'move', i)}
                      onClick={(ev: ReactMouseEvent) => { ev.stopPropagation(); if (suppressClick.current) return; openEdit(e); }}
                      title={`${label}${e.type === 'class' && e.room ? ` · ${e.room}` : ''} · ${clock(toMin(e.startTime))} to ${clock(toMin(e.endTime))}${once}${alternation || standby ? ` · ${SET_LABEL[e.weekSet]}` : ''}${red ? ' · overlaps another entry' : ''}${serverError ? ` · ${serverError}` : ''}`}
                      aria-label={`${label}, ${DAY_LONG[day]} ${clock(toMin(e.startTime))} to ${clock(toMin(e.endTime))}${once}${alternation || standby ? `, ${SET_LABEL[e.weekSet]}` : ''}${red ? ', overlaps another entry' : ''}. ${standby ? 'View' : 'Edit'}`}
                    >
                      {!standby && <Box position="absolute" left={0} right={0} top={0} h="6px" cursor="ns-resize" bg="blackAlpha.200" _hover={{ bg: 'blackAlpha.400' }}
                        title="Drag to change the start time" aria-hidden="true"
                        onPointerDown={(ev: ReactPointerEvent<HTMLElement>) => startDrag(ev, e, 'start', i)} />}
                      <Flex justify="space-between" gap={1} mt="4px">
                        <Text fontSize="10px" fontWeight="700" lineHeight="1.2" noOfLines={2}>{label}</Text>
                        {(alternation || standby) && e.weekSet !== 'ALL' && <Badge fontSize="8px" colorScheme="purple" flexShrink={0}>{e.weekSet}</Badge>}
                        {e.repeat === false && e.date && <Badge fontSize="8px" colorScheme="teal" flexShrink={0}>{shortDate(e.date)}</Badge>}
                      </Flex>
                      {height > 40 && e.type === 'class' && <Text fontSize="9px" lineHeight="1.1">{e.room}</Text>}
                      {!standby && <Box position="absolute" left={0} right={0} bottom={0} h="6px" cursor="ns-resize" bg="blackAlpha.200" _hover={{ bg: 'blackAlpha.400' }}
                        title="Drag to change the end time" aria-hidden="true"
                        onPointerDown={(ev: ReactPointerEvent<HTMLElement>) => startDrag(ev, e, 'end', i)} />}
                    </Box>
                  );
                })}
              </Box>
            </Box>
          ))}
        </Flex>
      </Box>
      {!loading && edit && working.entries.length === 0 && (
        <Text fontSize="xs" color={muted} mt={2}>Nothing in {semesterLabel(selectedKey)} yet. Select Add Schedule Entry, or click an empty spot.</Text>
      )}

      {/* Sticky save bar: visible while there are pending changes or a save problem */}
      {(dirty || problem) && (
        <Box position="sticky" bottom={0} mt={3} zIndex={5} bg={barBg} borderWidth="1px" borderColor={problem ? 'red.300' : border} borderRadius="md" p={3} shadow="md" role="region" aria-label="Unsaved changes">
          <Flex justify="space-between" align="center" gap={3} wrap="wrap">
            <Box fontSize="sm" color={text}>
              <Text fontWeight="600">{dirty ? `${pendingTotal} unsaved change${pendingTotal === 1 ? '' : 's'}` : 'Not saved'}</Text>
              {conflictTotal > 0 && <Text color="red.500">Resolve {conflictTotal} conflict{conflictTotal === 1 ? '' : 's'} to save.</Text>}
              {totals.map(([k, p]) => <Text key={k} color="red.500">{Object.keys(edits).length > 1 ? `${semesterLabel(k)}: ` : ''}{p}</Text>)}
              {problem && problem.general.map((g, i) => <Text key={i} color="red.500" role="alert">{g}</Text>)}
              {problem && problem.byKey.size > 0 && <Text color="red.500" role="alert">{problem.byKey.size} entr{problem.byKey.size === 1 ? 'y has' : 'ies have'} a problem (outlined in orange; hover for details). Nothing was saved.</Text>}
            </Box>
            <HStack>
              {problem?.stale && <Button size="sm" variant="outline" onClick={reload}>Reload schedule (drops your changes)</Button>}
              <Button size="sm" variant="ghost" onClick={discard} isDisabled={saving || !dirty}>Discard Changes</Button>
              <Button size="sm" colorScheme="blue" onClick={() => void save()} isLoading={saving} loadingText="Saving" isDisabled={!canSave}>Save Changes</Button>
            </HStack>
          </Flex>
        </Box>
      )}

      {/* Doc 3 Q6: turning Set A / Set B off with entries in both sets */}
      <Modal isOpen={!!keepChoice} onClose={() => setKeepChoice(null)} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Which schedule do you want to keep active?</ModalHeader>
          <ModalCloseButton />
          <ModalBody>
            <Text fontSize="sm" color={text}>
              The set you keep applies every week. The other set stays on standby: it is kept, not deleted, and comes back when you turn Set A / Set B on again.
            </Text>
          </ModalBody>
          <ModalFooter gap={2}>
            <Button variant="ghost" mr="auto" onClick={() => setKeepChoice(null)}>Cancel</Button>
            <Button colorScheme="purple" variant="outline" onClick={() => toggleAlternation(false, 'A')}>Keep Set A ({keepChoice?.A ?? 0})</Button>
            <Button colorScheme="purple" onClick={() => toggleAlternation(false, 'B')}>Keep Set B ({keepChoice?.B ?? 0})</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <Modal isOpen={!!draft} onClose={() => setDraft(null)} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>{draft?.key ? 'Edit Schedule Entry' : 'Add Schedule Entry'}</ModalHeader>
          <ModalCloseButton />
          {draft && draftType && (
            <>
              <ModalBody>
                <ButtonGroup size="sm" isAttached variant="outline" mb={4} role="group" aria-label="Entry type">
                  {(['class', 'consultation'] as const).map(g => (
                    <Button key={g} variant={draft.group === g ? 'solid' : 'outline'} colorScheme="blue" aria-pressed={draft.group === g}
                      isDisabled={!!draft.key && draft.group !== g}
                      title={draft.key && draft.group !== g ? 'To change the type, remove this entry and add a new one.' : undefined}
                      onClick={() => setD({ group: g, ...(g === 'consultation' && draft.consultKind === 'consultation' && !(CONSULTATION_DAYS as readonly number[]).includes(draft.dayOfWeek) ? { dayOfWeek: 1 } : {}) })}>
                      {g === 'class' ? 'Class Schedule' : 'Consultation Hours'}
                    </Button>
                  ))}
                </ButtonGroup>

                {draft.standby && (
                  <Text mb={3} fontSize="sm" color="orange.500" role="status">
                    This entry is on standby (Set {draft.weekSet}): it is kept but not used while Set A / Set B is off. Turn Set A / Set B on to change it, or remove it.
                  </Text>
                )}
                {draft.group === 'class' ? (
                  <>
                    <FormControl isRequired mb={3}>
                      <FormLabel>Subject</FormLabel>
                      <Input value={draft.subject} maxLength={100} onChange={e => setD({ subject: e.target.value })} placeholder="e.g. LIS 6 (BLIS 2-A)" />
                    </FormControl>
                    <FormControl isRequired mb={3}>
                      <FormLabel>Room</FormLabel>
                      <Input value={draft.room} maxLength={60} onChange={e => setD({ room: e.target.value })} placeholder="e.g. ICT 309" />
                    </FormControl>
                  </>
                ) : (
                  <FormControl mb={3}>
                    <FormLabel>Kind of hours</FormLabel>
                    <Select value={draft.consultKind} isDisabled={!!draft.key} onChange={e => {
                      const kind = e.target.value as Draft['consultKind'];
                      setD({ consultKind: kind, ...(kind === 'consultation' && !(CONSULTATION_DAYS as readonly number[]).includes(draft.dayOfWeek) ? { dayOfWeek: 1 } : {}) });
                    }}>
                      <option value="consultation">Fixed weekly hours (count toward your 4 hours)</option>
                      <option value="added">Added hours (extra, in your vacant time)</option>
                    </Select>
                    <FormHelperText>Students can book both kinds. Fixed hours are Monday to Friday; added hours can be on any day, Saturday and Sunday included.</FormHelperText>
                  </FormControl>
                )}

                {draftType === 'added' && (
                  <FormControl mb={3}>
                    <FormLabel>Repeats</FormLabel>
                    <ButtonGroup size="sm" isAttached variant="outline" role="group" aria-label="Repeats">
                      <Button variant={draft.repeat ? 'solid' : 'outline'} colorScheme="teal" aria-pressed={draft.repeat} onClick={() => setD({ repeat: true })}>Every week</Button>
                      <Button variant={!draft.repeat ? 'solid' : 'outline'} colorScheme="teal" aria-pressed={!draft.repeat} isDisabled={!win && draft.repeat}
                        onClick={() => setD({ repeat: false, date: draft.date || (win ? win.from : '') })}>This week only</Button>
                    </ButtonGroup>
                    <FormHelperText>
                      {draft.repeat ? 'These hours repeat every week.' : 'These hours are for one date only. They end after that day, and you get a notification.'}
                      {!win ? ' "This week only" hours can only be added to the current semester.' : ''}
                    </FormHelperText>
                  </FormControl>
                )}
                {draftType === 'added' && !draft.repeat && (
                  <FormControl mb={3} isRequired>
                    <FormLabel>Date</FormLabel>
                    <Input type="date" value={draft.date} min={win?.from} max={win?.to}
                      onChange={e => setD({ date: e.target.value, ...(e.target.value ? { dayOfWeek: dayOfIso(e.target.value) } : {}) })} />
                    {win && <FormHelperText>From today to {longDate(win.to)}.</FormHelperText>}
                  </FormControl>
                )}

                {alternation && !(draftType === 'added' && !draft.repeat) && (
                  <FormControl mb={3}>
                    <FormLabel>Applies to</FormLabel>
                    <Select value={draft.weekSet} onChange={e => setD({ weekSet: e.target.value as WeekSet })}>
                      <option value="ALL">Every week</option>
                      <option value="A">Set A weeks</option>
                      <option value="B">Set B weeks</option>
                    </Select>
                  </FormControl>
                )}

                {!(draftType === 'added' && !draft.repeat) && (
                  <FormControl mb={3}>
                    <FormLabel>Day</FormLabel>
                    <Select value={draft.dayOfWeek} onChange={e => setD({ dayOfWeek: Number(e.target.value) })}>
                      {(draftType === 'consultation' ? [...CONSULTATION_DAYS] : ALL_DAYS).map(d => <option key={d} value={d}>{DAY_LONG[d]}</option>)}
                    </Select>
                  </FormControl>
                )}
                <HStack align="flex-start">
                  <FormControl>
                    <FormLabel>Start</FormLabel>
                    <Select value={draft.start} onChange={e => { const s = Number(e.target.value); setD({ start: s, end: draft.end <= s ? Math.min(s + 60, LAST) : draft.end }); }}>
                      {range(draftType === 'added' ? ADDED_FIRST_MINUTE : FIRST, LAST - STEP).map(v => <option key={v} value={v}>{clock(v)}</option>)}
                    </Select>
                  </FormControl>
                  <FormControl>
                    <FormLabel>End</FormLabel>
                    <Select value={draft.end} onChange={e => setD({ end: Number(e.target.value) })}>
                      {range(draft.start + STEP, LAST).map(v => <option key={v} value={v}>{clock(v)}</option>)}
                    </Select>
                  </FormControl>
                </HStack>
                {draft.error && <Text mt={3} fontSize="sm" color="red.500" role="alert">{draft.error}</Text>}
                {draft.key && problem?.byKey.get(draft.key) && <Text mt={2} fontSize="sm" color="orange.500">Last save: {problem.byKey.get(draft.key)}</Text>}
                <Text mt={3} fontSize="xs" color={muted}>The change stays pending until you select Save Changes.{alternation ? ` Set A: ${counts.A}, Set B: ${counts.B}.` : ''}</Text>
              </ModalBody>
              <ModalFooter>
                {draft.key && (
                  <Button mr="auto" variant="outline" colorScheme="red" onClick={() => (confirmDelete ? removeDraft() : setConfirmDelete(true))}>
                    {confirmDelete ? 'Click again to remove' : 'Remove entry'}
                  </Button>
                )}
                <Button variant="ghost" mr={3} onClick={() => setDraft(null)}>Cancel</Button>
                <Button colorScheme="blue" onClick={applyDraft} isDisabled={draft.standby || (draft.group === 'class' && (!draft.subject.trim() || !draft.room.trim()))}>
                  {draft.key ? 'Apply' : 'Add'}
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </Box>
  );
}
