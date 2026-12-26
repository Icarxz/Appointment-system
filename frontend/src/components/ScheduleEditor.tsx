import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  Badge, Box, Button, ButtonGroup, Flex, FormControl, FormErrorMessage, FormHelperText, FormLabel, HStack, Input, List, ListItem,
  Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Select, Switch, Text, useColorModeValue, useToast,
} from '@chakra-ui/react';
import { EditIcon } from '@chakra-ui/icons';
import { authFetch } from './authFetch';
import { visibleDays, DAY_SHORT, DAY_LONG, CONSULTATION_DAYS } from '../utils/daySettings';
import { friendlyError, responseError } from '../utils/friendlyError';
import { moveInterval, resizeInterval } from '../utils/calendarMath';
import { ADDED_FIRST_MINUTE, validateEntryShape, describe as describeEntry } from '../utils/scheduleRules';
import type { EntryType } from '../utils/scheduleRules';
import {
  changeCount, conflictPairs, diffToOps, errorsByKey, fromServer, newTempId, overlapsWith, totalsProblem, weeklyHoursProblem,
} from '../utils/scheduleEditorState';
import type { EditorEntry, SemesterEdit, ServerError, Working } from '../utils/scheduleEditorState';
import { affectedLine, draftDecision, draftKey, firstWeekOf, freeSlotName, readDraft, startsText, scheduleLegend, tabBadge, tabEntries } from '../utils/scheduleTabs';
import type { AffectedAppointment, TabInfo, TabsInfo } from '../utils/scheduleTabs';
import { canChange, editorIntro, lockedHoursText } from '../utils/scheduleAdmin';
import { changesFromEdit, effectiveDate, effectiveText } from '../utils/scheduleChanges';
import ConfirmAction from './ConfirmAction';
import type { ConfirmConfig } from './ConfirmAction';
import ScheduleChangeList from './ScheduleChangeList';
import { useImportSession } from '../context/ImportSessionContextCore';
import { fileNameQuestion } from '../utils/facultyMatch';
import { pdfFileProblem } from '../utils/scheduleImportMessages';
import SchedulePrintSheet from './SchedulePrintSheet';
import { printSchedule } from '../utils/printSchedule';

// Master Schedule > Edit Schedule (CCIS SYNC Doc 2, schedule tabs from Doc 4).
// Up to 4 schedule tabs ("Schedule 1" ... by default, renameable). One tab is active (students see it), or two
// alternate weekly (Set A / Set B, Doc 4 step 4); the others are on standby. Each tab is one weekly grid for classes
// AND consultation hours, with no Set A / Set B inside it.
// Every change (add, edit, delete, drag, resize) stays PENDING until "Save Changes", which first lists what changed and from
// when it takes effect (comment 4), then saves each changed tab in one request (POST /api/faculty/schedule-sets/:id/batch, all or nothing per tab).
//   - The modal BLOCKS an overlap (inline error, it stays open). The calendar ALLOWS one while dragging: the blocks turn
//     red and Save is disabled until it is fixed. This difference is on purpose (rearranging needs a temporary overlap).
//   - A drag or resize that would be invalid (outside 7:00 AM - 7:00 PM, a consultation on a weekend, ...) snaps back.
//   - Overlap rule: utils/scheduleRules.ts (the same cases as the server). The server checks everything again on save.
//   - Set active, Delete and Alternate weekly wait until every pending change is saved or discarded; Add schedule and
//     rename wait for pending changes in the schedule in use. Set active, Delete and Alternate weekly are refused with a
//     list when upcoming Pending / Approved appointments would be affected (decision 9).
//   - Drafts: unsaved changes in a schedule on standby are kept in this browser (localStorage) and come back the next
//     time the editor opens; leaving does not ask about them. Changes in the schedule in use are never drafted: leaving
//     asks first, as before.
// Touch screens: tap a block to edit it in the modal (dragging is mouse / pen only, so scrolling keeps working).
// Keyboard: every block is a button; Enter opens the modal, where day and times can be changed.
// Doc 3: added hours can be "Every week" or "This week only" (a date this week, in the schedule in use this week) and
// may be on Saturday or Sunday.
// Import from PDF (Doc 8, the only two ways in): Add schedule > Import from PDF makes a new schedule, created only when the
// import is applied; "Import PDF into this schedule" replaces what is in the open one. The PDF is read in the background
// (context/ImportSessionContext.tsx), and the editor loads the result when there is nothing unsaved in it.
// Admin (asAdmin): the same editor for any faculty member or Dean. The Admin manages the tabs and changes classes;
// consultation hours and added hours are shown but locked (only their owner changes them; the server refuses too).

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
const shortDate = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const dayOfIso = (d: string): number => new Date(`${d}T00:00:00Z`).getUTCDay();
const TYPE_LABEL: Record<EntryType, string> = { class: 'Class', consultation: 'Consultation hours', added: 'Added consultation hours' };
const NO_SETS: Working = { alternation: false, keepSet: null, entries: [] };

type DragMode = 'move' | 'start' | 'end';
interface DragState { key: string; mode: DragMode; x: number; y: number; colWidth: number; colIndex: number; moved: boolean; preview: { dayOfWeek: number; startTime: string; endTime: string } | null }
interface Draft {
  key: string | null; group: 'class' | 'consultation'; consultKind: 'consultation' | 'added';
  dayOfWeek: number; start: number; end: number; subject: string; room: string; error: string;
  repeat: boolean; date: string;   // added hours: Every week / This week only (+ date)
}
interface DateWindow { from: string; to: string }
interface TabMeta { oneTimeWindow: DateWindow | null; inUse: boolean }
interface SaveProblem { general: string[]; byKey: Map<string, string>; stale: boolean }
type Rows = Parameters<typeof fromServer>[0];
interface TabResponse extends Rows { setId: string; name: string; version: number; inUse: boolean; oneTimeWindow?: DateWindow | null; error?: string }
type TabsResponse = TabsInfo & { error?: string; message?: string; setId?: string; code?: string; appointments?: AffectedAppointment[] };
type Dialog =
  | { kind: 'add'; name: string; from: string; file: File | null; error: string }   // from: '' blank, 'pdf', or the id of the schedule to copy
  | { kind: 'rename'; id: string; name: string; error: string }
  | { kind: 'delete'; id: string; error: string }
  | { kind: 'activate'; id: string; error: string }
  | { kind: 'alternate'; setAId: string; setBId: string; firstWeek: 'this' | 'next'; error: string }
  | { kind: 'alternateOff'; keepSetId: string; error: string }
  | { kind: 'affected'; message: string; appointments: AffectedAppointment[] };

interface Props {
  facultyId: string;
  facultyName: string;
  role: 'FACULTY' | 'DEAN';   // the schedule owner's role (for the 4-hour rule)
  onDirtyChange?: (dirty: boolean) => void;
  /** The Admin edits someone else's schedule: tabs and classes; consultation hours are read only. */
  asAdmin?: boolean;
  /** A PDF import was applied to one of these schedules. */
  onImported?: () => void;
}

export default function ScheduleEditor({ facultyId, facultyName, role, onDirtyChange, asAdmin = false, onImported }: Props) {
  const toast = useToast();
  const { state: { applied }, actions: importActions } = useImportSession();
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

  const [tabs, setTabs] = useState<TabsInfo | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [edits, setEdits] = useState<Record<string, SemesterEdit>>({});
  const [meta, setMeta] = useState<Record<string, TabMeta>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [note, setNote] = useState('');
  const [showWeekend, setShowWeekend] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false); // a tab action (add, rename, Set active, delete, Alternate weekly) is running
  const [draftNote, setDraftNote] = useState('');
  const [confirmCfg, setConfirmCfg] = useState<ConfirmConfig | null>(null); // "Save these changes?" with what changed

  const q = `facultyId=${encodeURIComponent(facultyId)}`;
  const ownerName = facultyName || 'the faculty member';
  const isLocked = (e: { type: EntryType }) => !canChange(e.type, asAdmin);
  const lockedText = lockedHoursText(facultyName);
  const nameOf = (id: string): string => tabs?.sets.find(s => s._id === id)?.name || 'Schedule';

  // ---- loading ------------------------------------------------------------------------------------------------
  const fetchTabs = useCallback(async (): Promise<TabsResponse> => {
    const res = await authFetch(`${API}/api/faculty/schedule-sets?${q}`);
    const data = await res.json() as TabsResponse;
    if (!res.ok) throw responseError(res, data.error || 'Could not load your schedules. Please try again.');
    return data;
  }, [q]);

  const fetchTab = useCallback(async (id: string): Promise<TabResponse> => {
    const res = await authFetch(`${API}/api/faculty/schedule-sets/${id}/entries?${q}`);
    const data = await res.json() as TabResponse;
    if (!res.ok) throw responseError(res, data.error || 'Could not load the schedule. Please try again.');
    return data;
  }, [q]);

  // restore: the first load of a tab, which brings back its draft (a schedule on standby only).
  const store = useCallback((id: string, data: TabResponse, restore = false) => {
    const entries = tabEntries(data);
    let working = entries;
    if (restore) {
      const key = draftKey(facultyId, id);
      const draft = readDraft(localStorage, key);
      const decision = draftDecision(draft, { version: data.version || 0, inUse: Boolean(data.inUse) });
      if (decision === 'restore' && draft) {
        working = draft.entries.map(e => ({ ...e, weekSet: 'ALL' as const }));
        setDraftNote(`Your unsaved changes to ${data.name} were kept as a draft. Save or discard them below.`);
      } else if (decision !== 'none') {
        localStorage.removeItem(key);
        setDraftNote(decision === 'stale'
          ? `Your draft of ${data.name} was dropped because the schedule was saved somewhere else since.`
          : `Your draft of ${data.name} was dropped because that schedule is now in use. Drafts are kept only for schedules on standby.`);
      }
    }
    setEdits(prev => ({ ...prev, [id]: { saved: { semesterKey: id, alternation: false, keepSet: null, version: data.version || 0, entries }, working: { ...NO_SETS, entries: working } } }));
    setMeta(prev => ({ ...prev, [id]: { oneTimeWindow: data.oneTimeWindow || null, inUse: Boolean(data.inUse) } }));
  }, [facultyId]);

  // New tab list from the server (load, or after add / rename / Set active / delete). Nothing is pending then, so the
  // tabs are read again as they are opened. prefer: the tab to open (else the one open, else the one in use today).
  const showTabs = useCallback((info: TabsInfo, prefer?: string) => {
    setTabs(info);
    setEdits({});
    setMeta({});
    setProblem(null);
    setSelectedId(cur => {
      const has = (id?: string) => Boolean(id) && info.sets.some(s => s._id === id);
      return (has(prefer) && prefer) || (has(cur) && cur) || (has(info.today.setId) && info.today.setId) || info.sets[0]?._id || '';
    });
  }, []);

  const loadAll = useCallback((isCancelled: () => boolean = () => false) => fetchTabs()
    .then(info => { if (!isCancelled()) showTabs(info); })
    .catch(e => { if (!isCancelled()) setLoadError(friendlyError(e, 'Could not load your schedules. Please try again.')); })
    .finally(() => { if (!isCancelled()) setLoading(false); }), [fetchTabs, showTabs]);

  useEffect(() => {
    let cancelled = false;
    void loadAll(() => cancelled);
    return () => { cancelled = true; };
  }, [loadAll]);
  const reload = () => { setLoading(true); setLoadError(''); void loadAll(); };

  // A tab is loaded the first time it is opened.
  useEffect(() => {
    if (!selectedId || edits[selectedId] || loading) return;
    let cancelled = false;
    fetchTab(selectedId).then(d => { if (!cancelled) store(selectedId, d, true); })
      .catch(e => { if (!cancelled) setLoadError(friendlyError(e, 'Could not load that schedule. Please try again.')); });
    return () => { cancelled = true; };
  }, [selectedId, edits, loading, fetchTab, store]);

  // ---- derived ------------------------------------------------------------------------------------------------
  const edit = edits[selectedId];
  const working: Working = edit ? edit.working : NO_SETS;
  const tabMeta = meta[selectedId];
  const pendingByTab = useMemo(() => Object.fromEntries(Object.entries(edits).map(([k, e]) => [k, changeCount(e)])), [edits]);
  const pendingTotal = Object.values(pendingByTab).reduce((a, b) => a + b, 0);
  const dirty = pendingTotal > 0;
  const conflictsByTab = useMemo(() => Object.fromEntries(Object.entries(edits).map(([k, e]) => [k, conflictPairs(e.working.entries, e.working)])), [edits]);
  const conflictTotal = Object.values(conflictsByTab).reduce((a, p) => a + p.length, 0);
  const redKeys = useMemo(() => new Set((conflictsByTab[selectedId] || []).flat()), [conflictsByTab, selectedId]);
  // The 4-hour total is required of a tab in use; a tab on standby is checked when it is set active.
  const totals = useMemo(() => Object.entries(edits).filter(([k]) => meta[k]?.inUse).map(([k, e]) => [k, totalsProblem(e, role)] as const).filter(([, p]) => p), [edits, meta, role]);
  const canSave = dirty && !saving && conflictTotal === 0 && totals.length === 0;
  // Pending changes in a schedule in use (never drafted: leaving asks first).
  const activeDirty = Object.entries(pendingByTab).some(([k, n]) => n > 0 && meta[k]?.inUse);
  const locked = dirty || busy || saving;            // Set active, Delete, Alternate weekly
  const lockedSoft = activeDirty || busy || saving;  // Add schedule, rename (drafts of standby schedules survive them)

  useEffect(() => { onDirtyChange?.(activeDirty); }, [activeDirty, onDirtyChange]);

  // An import changed a schedule: load it, and open it. Unsaved changes are never dropped for this: it waits until they are
  // saved or discarded. (Saving over the imported schedule is refused by the server: its version changed.)
  const seenImport = useRef(applied.count);
  useEffect(() => {
    if (applied.count === seenImport.current || locked) return;
    seenImport.current = applied.count;
    if (applied.facultyId !== facultyId) return;
    fetchTabs().then(info => showTabs(info, applied.setId))
      .catch(e => setLoadError(friendlyError(e, 'Could not load your schedules. Please try again.')));
  }, [applied, locked, facultyId, fetchTabs, showTabs]);

  useEffect(() => {
    if (!activeDirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [activeDirty]);

  // Drafts: keep the pending changes of each schedule on standby in this browser; none for a schedule in use.
  useEffect(() => {
    for (const [id, e] of Object.entries(edits)) {
      const m = meta[id];
      if (!m) continue;
      const key = draftKey(facultyId, id);
      try {
        if (!m.inUse && changeCount(e) > 0) localStorage.setItem(key, JSON.stringify({ version: e.saved.version, entries: e.working.entries, savedAt: new Date().toISOString() }));
        else localStorage.removeItem(key);
      } catch { /* storage full or blocked: the changes stay on screen until saved */ }
    }
  }, [edits, meta, facultyId]);

  // A weekend column with any entry (a class, or added hours on Saturday / Sunday) is always shown.
  const DAY_VALUES = visibleDays({ classDays: working.entries.map(e => e.dayOfWeek), showWeekend });
  const weekendHasClass = working.entries.some(e => e.dayOfWeek === 0 || e.dayOfWeek === 6);

  const updateWorking = (fn: (w: Working) => Working) => {
    setEdits(prev => (prev[selectedId] ? { ...prev, [selectedId]: { ...prev[selectedId], working: fn(prev[selectedId].working) } } : prev));
    setProblem(p => (p && p.stale ? p : null)); // a new edit clears the old save errors (they may no longer apply)
  };

  // ---- drag and resize (pending only) -------------------------------------------------------------------------
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);

  const startDrag = (e: ReactPointerEvent<HTMLElement>, entry: EditorEntry, mode: DragMode, colIndex: number) => {
    if (e.pointerType === 'touch' || e.button !== 0 || saving) return;
    if (isLocked(entry)) { e.stopPropagation(); return; }   // the Admin cannot move consultation hours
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
      updateWorking(w => ({ ...w, entries: w.entries.map(x => (x.key === d.key ? { ...x, ...p } : x)) })); // the tab never changes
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
  const win = tabMeta?.oneTimeWindow || null;
  const openNew = (day: number, start: number) => {
    setConfirmDelete(false);
    setDraft({ key: null, group: 'class', consultKind: 'consultation', dayOfWeek: day, start, end: Math.min(start + 60, LAST), subject: '', room: '', error: '', repeat: true, date: '' });
  };
  const openEdit = (e: EditorEntry) => {
    setConfirmDelete(false);
    setDraft({
      key: e.key, group: e.type === 'class' ? 'class' : 'consultation', consultKind: e.type === 'added' ? 'added' : 'consultation',
      dayOfWeek: e.dayOfWeek, start: toMin(e.startTime), end: toMin(e.endTime), subject: e.subject || '', room: e.room || '', error: '',
      repeat: e.repeat !== false, date: e.date || '',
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
    const oneTime = draftType === 'added' && !draft.repeat;
    const raw = {
      dayOfWeek: draft.dayOfWeek, startTime: toHHMM(draft.start), endTime: toHHMM(draft.end), weekSet: 'ALL', subject: draft.subject, room: draft.room,
      ...(draftType === 'added' ? { repeat: draft.repeat, date: oneTime ? draft.date : null } : {}),
    };
    const check = validateEntryShape(draftType, raw);
    if (!check.ok) { setDraft({ ...draft, error: check.error }); return; }
    const unchangedDate = existing && existing.repeat === false && existing.date === draft.date;
    if (oneTime && !unchangedDate && (!win || draft.date < win.from || draft.date > win.to)) {
      setDraft({ ...draft, error: win ? `Choose a date from ${longDate(win.from)} to ${longDate(win.to)}.` : '"This week only" hours can only be added to the schedule in use this week.' });
      return;
    }
    const tempId = existing?.tempId || (existing ? undefined : newTempId());
    const candidate: EditorEntry = {
      key: existing ? existing.key : `new:${tempId}`, ...(existing?.id ? { id: existing.id } : {}), ...(tempId ? { tempId } : {}),
      type: draftType, dayOfWeek: check.value.dayOfWeek, startTime: check.value.startTime, endTime: check.value.endTime, weekSet: 'ALL',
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

  // ---- discard, save -------------------------------------------------------------------------------------------
  const discard = () => {
    setEdits(prev => Object.fromEntries(Object.entries(prev).map(([k, e]) => [k, { ...e, working: { ...NO_SETS, entries: e.saved.entries } }])));
    setProblem(null);
    setNote('');
  };

  // Each changed tab is saved in its own request, one after the other. A tab that fails stops the rest; the tabs
  // saved before it stay saved (and are shown as saved).
  const save = async () => {
    if (!canSave) return;
    const parts = Object.entries(edits).filter(([k]) => pendingByTab[k] > 0);
    setSaving(true);
    setProblem(null);
    const general: string[] = [];
    const byKey = new Map<string, string>();
    let stale = false;
    const saved: string[] = [];
    try {
      for (const [id, e] of parts) {
        const ops = diffToOps(e);
        const res = await authFetch(`${API}/api/faculty/schedule-sets/${id}/batch?${q}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseVersion: e.saved.version, ops }),
        });
        const data = await res.json() as { error?: string; code?: string; errors?: ServerError[] };
        const prefix = parts.length > 1 ? `${nameOf(id)}: ` : '';
        if (res.status === 422 && Array.isArray(data.errors)) {
          const r = errorsByKey(data.errors, id, ops);
          r.byKey.forEach((v, key) => byKey.set(key, v));
          general.push(...r.general.map(m => `${prefix}${m}`));
          if (!r.general.length) general.push(`${prefix}Nothing was saved in this schedule.`);
          break;
        }
        if (res.status === 409 && data.code === 'STALE') {
          general.push(`${prefix}${data.error || 'This schedule was changed somewhere else.'}`);
          stale = true;
          break;
        }
        if (!res.ok) throw responseError(res, data.error || 'Could not save the schedule. Please try again.');
        saved.push(id);
      }
    } catch (e) {
      general.push(friendlyError(e, 'Could not save the schedule. Your changes are still here; try again.'));
    }
    if (saved.length) {
      // Show what the server now has (new entries get their real ids from it).
      try {
        const fresh = await Promise.all(saved.map(async id => [id, await fetchTab(id)] as const));
        fresh.forEach(([id, d]) => store(id, d));
      } catch {
        general.push('Saved, but the schedule could not be shown again. Reload the page.');
      }
    }
    if (general.length || byKey.size) {
      if (saved.length) general.unshift(`Saved: ${saved.map(nameOf).join(', ')}.`);
      setProblem({ general, byKey, stale });
    } else {
      // The weekly view shows this week, so a schedule on standby (or the other alternating one) is not in it yet.
      const view = asAdmin ? `${ownerName}'s weekly view` : 'Your weekly view';
      const shown = !tabs || saved.includes(tabs.today.setId);
      toast({ title: 'Schedule saved', description: shown ? `${view} now shows these changes.` : `${view} shows these changes once that schedule is in use.`, status: 'success', duration: 3000 });
    }
    setSaving(false);
  };

  const askSave = () => {
    if (!canSave) return;
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    const changed = Object.entries(edits).filter(([k]) => pendingByTab[k] > 0);
    setConfirmCfg({
      title: 'Save these changes?',
      body: (
        <Box maxH="55vh" overflowY="auto" tabIndex={0} role="group" aria-label="What changed">
          {changed.map(([id, e]) => (
            <Box key={id} mb={3}>
              <ScheduleChangeList heading={nameOf(id)} changes={changesFromEdit(e)} from={effectiveDate(tabs, id, day)}
                effective={effectiveText({ date: effectiveDate(tabs, id, day), today: day, from: day, name: nameOf(id) })} />
            </Box>
          ))}
        </Box>
      ),
      confirmLabel: 'Save changes', cancelLabel: 'Keep editing', run: () => void save(),
    });
  };

  // ---- tabs: add, rename, Set active, delete --------------------------------------------------------------------
  // Returns the new tab list, or the error message. A list of affected appointments opens its own dialog.
  const tabRequest = async (path: string, method: string, body?: object): Promise<{ ok: true; data: TabsResponse } | { ok: false; error: string }> => {
    setBusy(true);
    try {
      const res = await authFetch(`${API}/api/faculty/schedule-sets${path}?${q}`, {
        method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await res.json() as TabsResponse;
      if (res.status === 409 && data.code === 'AFFECTED') {
        setDialog({ kind: 'affected', message: data.error || 'Some upcoming appointments would be affected.', appointments: data.appointments || [] });
        return { ok: false, error: '' };
      }
      if (!res.ok) throw responseError(res, data.error || 'Could not change your schedules. Please try again.');
      if (data.message) toast({ title: data.message, status: 'success', duration: 3000 });
      return { ok: true, data };
    } catch (e) {
      return { ok: false, error: friendlyError(e, 'Could not change your schedules. Please try again.') };
    } finally {
      setBusy(false);
    }
  };

  const openAlternate = () => {
    if (!tabs) return;
    const on = tabs.alternate.enabled;
    const a = on ? tabs.alternate.setAId : tabs.activeSetId || tabs.sets[0]?._id || '';
    const b = on ? tabs.alternate.setBId : tabs.sets.find(s => s._id !== a)?._id || '';
    setDialog({ kind: 'alternate', setAId: a, setBId: b, firstWeek: firstWeekOf(tabs), error: '' });
  };
  const toggleAlternate = (on: boolean) => {
    if (!tabs) return;
    if (on) openAlternate();
    else setDialog({ kind: 'alternateOff', keepSetId: tabs.today.setId || tabs.alternate.setAId, error: '' });
  };

  const freeName = tabs ? freeSlotName(tabs.sets, tabs.maxSets) : '';

  // ---- import from PDF (Doc 8) ----------------------------------------------------------------------------------
  const importMode = asAdmin ? 'admin' : 'faculty';
  const importFromPdf = (name: string, file: File) => {
    const start = () => {
      const started = importActions.begin('single', importMode, facultyId, facultyName, {
        callbacks: { onApplied: onImported }, file, newSchedule: { name, taken: tabs?.sets.map(s => s.name) || [], freeName },
      });
      if (started) setDialog(null);
    };
    // The same question as in the import window, for the Admin too (Doc 9, Dec 15, 2026).
    const question = fileNameQuestion(file.name, facultyName, !asAdmin);
    if (!question) { start(); return; }
    setConfirmCfg({
      title: question.title,
      body: <>The file name <b>{question.file}</b> {question.rest}</>,
      confirmLabel: question.confirmLabel, cancelLabel: 'Choose another file', run: start,
    });
  };
  const importInto = (tab: TabInfo) => importActions.begin('single', importMode, facultyId, facultyName, {
    callbacks: { onApplied: onImported }, scheduleSet: { id: tab._id, name: tab.name },
  });

  const runDialog = async () => {
    if (!dialog || dialog.kind === 'affected') return;
    if (dialog.kind === 'add' && dialog.from === 'pdf') {
      if (dialog.file) importFromPdf(dialog.name.trim(), dialog.file);
      return;
    }
    let r: Awaited<ReturnType<typeof tabRequest>>;
    if (dialog.kind === 'add') r = await tabRequest('', 'POST', { name: dialog.name.trim() || undefined, copyFromId: dialog.from || undefined });
    else if (dialog.kind === 'rename') r = await tabRequest(`/${dialog.id}`, 'PUT', { name: dialog.name });
    else if (dialog.kind === 'delete') r = await tabRequest(`/${dialog.id}`, 'DELETE');
    else if (dialog.kind === 'activate') r = await tabRequest(`/${dialog.id}/activate`, 'POST');
    else if (dialog.kind === 'alternate') r = await tabRequest('/alternate', 'PUT', { enabled: true, setAId: dialog.setAId, setBId: dialog.setBId, firstWeek: dialog.firstWeek });
    else r = await tabRequest('/alternate', 'PUT', { enabled: false, keepSetId: dialog.keepSetId });
    if (r.ok) {
      if (dialog.kind === 'delete') localStorage.removeItem(draftKey(facultyId, dialog.id));
      setDialog(null);
      const open = dialog.kind === 'add' ? r.data.setId
        : dialog.kind === 'rename' || dialog.kind === 'activate' ? dialog.id
          : dialog.kind === 'alternate' ? dialog.setAId : dialog.kind === 'alternateOff' ? dialog.keepSetId : undefined;
      showTabs(r.data, open);
    } else if (r.error) {
      setDialog(d => (d && d.kind !== 'affected' ? { ...d, error: r.error } : d));
    }
  };

  // ---- render --------------------------------------------------------------------------------------------------
  const rowLabels = Array.from({ length: ROWS }, (_, i) => FIRST + i * STEP);
  const officialMinutes = working.entries.filter(e => e.type === 'consultation').reduce((t, e) => t + toMin(e.endTime) - toMin(e.startTime), 0);
  // Doc 3 Q1: everyone, the Dean included, needs exactly 4 hours in a schedule in use. Saved hours that do not add up
  // are flagged here; the next change to the consultation hours must fix them (other changes still save).
  const savedHoursProblem = edit && tabMeta?.inUse && working.entries.some(e => e.type === 'consultation') && !totalsProblem(edit, role) ? weeklyHoursProblem(working, role) : null;
  const selectedTab = tabs?.sets.find(s => s._id === selectedId) || null;
  const selectedInUse = Boolean(tabs && tabs.inUse.includes(selectedId));
  // Panelist request 3 (CCIS Sync 14): the printed schedule is the SAVED rows of the open schedule, so unsaved changes wait.
  // No school term on it: a schedule does not record its term, and the term of today could be the wrong one.
  const unsavedHere = (pendingByTab[selectedId] || 0) > 0;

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
            {editorIntro(facultyName, asAdmin)}
            {' '}Drag a {asAdmin ? 'class' : 'block'} to move it, or drag its top or bottom edge to change the time.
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

      {/* Schedule tabs (Doc 4): up to 4; "+ Add schedule" is hidden at 4. Double-click a tab to rename it. */}
      {tabs && (
        <Flex gap={2} mb={2} wrap="wrap" align="center">
          {/* Long names scroll in their own row on a phone, not the whole page. */}
          <ButtonGroup size="sm" isAttached variant="outline" role="tablist" aria-label="Schedules" maxW="100%" overflowX="auto">
            {tabs.sets.map(s => {
              const badge = tabBadge(tabs, s._id);
              const open = s._id === selectedId;
              return (
                <Button key={s._id} role="tab" flexShrink={0} aria-selected={open} variant={open ? 'solid' : 'outline'} colorScheme="blue"
                  title={`${s.name}${badge ? ` (${badge})` : ' (standby)'}. Double-click to rename.`}
                  onClick={() => setSelectedId(s._id)}
                  onDoubleClick={() => { if (!lockedSoft) setDialog({ kind: 'rename', id: s._id, name: s.name, error: '' }); }}>
                  {s.name}{pendingByTab[s._id] ? ' •' : ''}
                  {badge && <Badge ml={2} fontSize="9px" colorScheme={badge === 'Active' ? 'green' : 'purple'}>{badge}</Badge>}
                </Button>
              );
            })}
          </ButtonGroup>
          {tabs.sets.length < tabs.maxSets && (
            <Button size="sm" variant="outline" colorScheme="blue" isDisabled={lockedSoft}
              title={activeDirty ? 'Save or discard your changes to the schedule in use first.' : undefined}
              onClick={() => setDialog({ kind: 'add', name: '', from: '', file: null, error: '' })}>+ Add schedule</Button>
          )}
        </Flex>
      )}
      {tabs && selectedTab && (
        <Flex gap={2} mb={2} wrap="wrap" align="center">
          <Button size="xs" variant="ghost" leftIcon={<EditIcon />} isDisabled={lockedSoft} aria-label={`Rename ${selectedTab.name}`}
            onClick={() => setDialog({ kind: 'rename', id: selectedTab._id, name: selectedTab.name, error: '' })}>Rename</Button>
          <Button size="xs" variant="outline" colorScheme="blue" isDisabled={locked}
            title="Upload the scanned Faculty Individual Load form. You check it first; nothing changes until you confirm."
            onClick={() => importInto(selectedTab)}>Import PDF into this schedule</Button>
          <Button size="xs" variant="outline" colorScheme="blue" isDisabled={!edit || unsavedHere}
            title={unsavedHere ? 'Save or discard your changes first. The print shows the saved schedule.' : `Print ${selectedTab.name} on one page, or save it as a PDF.`}
            onClick={() => printSchedule('printable-schedule-saved')}>Print / Save as PDF</Button>
          {!selectedInUse && (
            <>
              <Button size="xs" colorScheme="green" variant="outline" isDisabled={locked}
                onClick={() => setDialog({ kind: 'activate', id: selectedTab._id, error: '' })}>Set active</Button>
              <Button size="xs" colorScheme="red" variant="outline" isDisabled={locked}
                onClick={() => setDialog({ kind: 'delete', id: selectedTab._id, error: '' })}>Delete</Button>
            </>
          )}
          {dirty && (
            <Text fontSize="xs" color={muted}>
              {activeDirty ? 'Save or discard your changes to add, rename, set active or delete a schedule, to import a PDF, or to change Alternate weekly.'
                : 'Save or discard your changes to set a schedule active, delete one, import a PDF into one, or change Alternate weekly.'}
            </Text>
          )}
        </Flex>
      )}
      {/* Alternate weekly (Doc 4 decisions 6 and 7): on asks for Set A, Set B and the first Set A week; off asks which stays active. */}
      {tabs && (
        <Flex gap={3} mb={2} wrap="wrap" align="center">
          <FormControl display="flex" alignItems="center" w="auto">
            <Switch id="alternate-weekly" isChecked={tabs.alternate.enabled} isDisabled={locked || (!tabs.alternate.enabled && tabs.sets.length < 2)}
              onChange={e => toggleAlternate(e.target.checked)} mr={2} />
            <FormLabel htmlFor="alternate-weekly" mb={0} fontSize="sm" color={text}>Alternate weekly</FormLabel>
          </FormControl>
          {tabs.alternate.enabled && <Button size="xs" variant="outline" colorScheme="purple" isDisabled={locked} onClick={openAlternate}>Change</Button>}
          {!tabs.alternate.enabled && tabs.sets.length < 2 && <Text fontSize="xs" color={muted}>Add a second schedule to alternate weekly.</Text>}
        </Flex>
      )}
      {tabs && <Text fontSize="xs" color={muted} mb={2}>{scheduleLegend(tabs, selectedId)}</Text>}
      {draftNote && <Text fontSize="xs" color="blue.500" mb={2} role="status">{draftNote}</Text>}
      {dirty && !activeDirty && <Text fontSize="xs" color={muted} mb={2}>Unsaved changes in a schedule on standby are kept as a draft in this browser until you save or discard them.</Text>}

      {savedHoursProblem && (
        <Box borderWidth="1px" borderColor="orange.300" bg={reviewBg} borderRadius="md" p={3} mb={3} role="status">
          <Text fontSize="sm" color={text}>
            {savedHoursProblem} Consultation hours must total exactly 4 hours a week. {asAdmin
              ? `Only ${ownerName} can change them; class changes still save.`
              : 'Other changes still save; your next change to the consultation hours must bring them to 4 hours.'}
          </Text>
        </Box>
      )}

      <Flex gap={4} mb={2} wrap="wrap" fontSize="xs" color={muted} align="center">
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.class.bg} /><Text>Class</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.consultation.bg} /><Text>Consultation hours{asAdmin ? ' (read only)' : ''}</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.added.bg} borderWidth="1px" borderStyle="dashed" borderColor={colors.added.fg} /><Text>Added hours</Text></HStack>
        <HStack><Box w="12px" h="12px" borderRadius="sm" bg={colors.conflict.bg} /><Text>Overlap</Text></HStack>
        <Text>Consultation hours: {(officialMinutes / 60).toFixed(1)} / 4.0 hours</Text>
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
                {working.entries.map(e => (drag && drag.moved && drag.preview && drag.key === e.key ? { ...e, ...drag.preview } : e)).filter(e => e.dayOfWeek === day).map(e => {
                  const top = ((toMin(e.startTime) - FIRST) / STEP) * ROW_PX;
                  const height = Math.max(ROW_PX - 2, ((toMin(e.endTime) - toMin(e.startTime)) / STEP) * ROW_PX - 2);
                  const dragging = !!drag && drag.moved && drag.key === e.key;
                  const red = redKeys.has(e.key);
                  const serverError = problem?.byKey.get(e.key);
                  const palette = red ? colors.conflict : colors[e.type];
                  const once = e.repeat === false && e.date ? ` · ${shortDate(e.date)} only` : '';
                  const label = e.type === 'class' ? (e.subject || 'Class') : TYPE_LABEL[e.type];
                  const readOnly = isLocked(e);
                  return (
                    <Box
                      as="button" key={e.key} position="absolute" left="2px" right="2px" top={`${top + 1}px`} h={`${height}px`}
                      bg={palette.bg} color={palette.fg} borderRadius="sm" px={1} py="1px" overflow="hidden" textAlign="left"
                      borderWidth={red || serverError ? '2px' : e.type === 'added' ? '1px' : 0}
                      borderStyle={e.type === 'added' && !red && !serverError ? 'dashed' : 'solid'}
                      borderColor={red ? 'red.500' : serverError ? 'orange.400' : colors.added.fg}
                      cursor={readOnly ? 'not-allowed' : dragging ? 'grabbing' : 'grab'} opacity={dragging ? 0.85 : 1} zIndex={dragging ? 3 : red ? 2 : 1}
                      style={{ userSelect: 'none', touchAction: 'manipulation' }}
                      _hover={readOnly ? undefined : { boxShadow: '0 0 0 2px #2563eb' }}
                      onPointerDown={(ev: ReactPointerEvent<HTMLElement>) => startDrag(ev, e, 'move', i)}
                      onClick={(ev: ReactMouseEvent) => { ev.stopPropagation(); if (suppressClick.current) return; if (readOnly) { setNote(lockedText); return; } openEdit(e); }}
                      title={`${label}${e.type === 'class' && e.room ? ` · ${e.room}` : ''} · ${clock(toMin(e.startTime))} to ${clock(toMin(e.endTime))}${once}${red ? ' · overlaps another entry' : ''}${serverError ? ` · ${serverError}` : ''}${readOnly ? ` · ${lockedText}` : ''}`}
                      aria-label={`${label}, ${DAY_LONG[day]} ${clock(toMin(e.startTime))} to ${clock(toMin(e.endTime))}${once}${red ? ', overlaps another entry' : ''}.${readOnly ? ` Read only. ${lockedText}` : ' Edit'}`}
                    >
                      {!readOnly && <Box position="absolute" left={0} right={0} top={0} h="6px" cursor="ns-resize" bg="blackAlpha.200" _hover={{ bg: 'blackAlpha.400' }}
                        title="Drag to change the start time" aria-hidden="true"
                        onPointerDown={(ev: ReactPointerEvent<HTMLElement>) => startDrag(ev, e, 'start', i)} />}
                      <Flex justify="space-between" gap={1} mt="4px">
                        <Text fontSize="10px" fontWeight="700" lineHeight="1.2" noOfLines={2}>{label}</Text>
                        {e.repeat === false && e.date && <Badge fontSize="8px" colorScheme="teal" flexShrink={0}>{shortDate(e.date)}</Badge>}
                      </Flex>
                      {height > 40 && e.type === 'class' && <Text fontSize="9px" lineHeight="1.1">{e.room}</Text>}
                      {!readOnly && <Box position="absolute" left={0} right={0} bottom={0} h="6px" cursor="ns-resize" bg="blackAlpha.200" _hover={{ bg: 'blackAlpha.400' }}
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
        <Text fontSize="xs" color={muted} mt={2}>Nothing in {selectedTab?.name || 'this schedule'} yet. Select Add Schedule Entry, or click an empty spot.</Text>
      )}

      {/* Sticky save bar: visible while there are pending changes or a save problem */}
      {(dirty || problem) && (
        <Box position="sticky" bottom={0} mt={3} zIndex={5} bg={barBg} borderWidth="1px" borderColor={problem ? 'red.300' : border} borderRadius="md" p={3} shadow="md" role="region" aria-label="Unsaved changes">
          <Flex justify="space-between" align="center" gap={3} wrap="wrap">
            <Box fontSize="sm" color={text}>
              <Text fontWeight="600">{dirty ? `${pendingTotal} unsaved change${pendingTotal === 1 ? '' : 's'}` : 'Not saved'}</Text>
              {conflictTotal > 0 && <Text color="red.500">Resolve {conflictTotal} conflict{conflictTotal === 1 ? '' : 's'} to save.</Text>}
              {totals.map(([k, p]) => <Text key={k} color="red.500">{totals.length > 1 || k !== selectedId ? `${nameOf(k)}: ` : ''}{p}</Text>)}
              {problem && problem.general.map((g, i) => <Text key={i} color="red.500" role="alert">{g}</Text>)}
              {problem && problem.byKey.size > 0 && <Text color="red.500" role="alert">{problem.byKey.size} entr{problem.byKey.size === 1 ? 'y has' : 'ies have'} a problem (outlined in orange; hover for details).</Text>}
            </Box>
            <HStack>
              {problem?.stale && <Button size="sm" variant="outline" onClick={reload}>Reload schedule (drops your changes)</Button>}
              <Button size="sm" variant="ghost" onClick={discard} isDisabled={saving || !dirty}>Discard Changes</Button>
              <Button size="sm" colorScheme="blue" onClick={askSave} isLoading={saving} loadingText="Saving" isDisabled={!canSave}>Save Changes</Button>
            </HStack>
          </Flex>
        </Box>
      )}

      <ConfirmAction config={confirmCfg} onClose={() => setConfirmCfg(null)} />

      {/* Tab dialogs: add, rename, Set active, delete */}
      <Modal isOpen={!!dialog && dialog.kind !== 'affected'} onClose={() => { if (!busy) setDialog(null); }} isCentered>
        <ModalOverlay />
        <ModalContent>
          {dialog && dialog.kind === 'add' && tabs && (
            <>
              <ModalHeader>Add schedule</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <FormControl mb={3} isInvalid={!!dialog.error && dialog.from !== 'pdf'}>
                  <FormLabel>Name</FormLabel>
                  <Input value={dialog.name} maxLength={30} placeholder={dialog.from === 'pdf' ? 'From the PDF' : freeName} autoFocus
                    onChange={e => setDialog({ ...dialog, name: e.target.value, error: '' })} />
                  <FormHelperText>{dialog.from === 'pdf' ? 'Leave it empty to use the term and academic year on the PDF. You can change it before you confirm.' : `Leave it empty to use “${freeName}”. You can rename it later.`}</FormHelperText>
                </FormControl>
                <FormControl isInvalid={!!dialog.error}>
                  <FormLabel>Start from</FormLabel>
                  <Select value={dialog.from} onChange={e => setDialog({ ...dialog, from: e.target.value, file: null, error: '' })}>
                    <option value="">Start blank</option>
                    {tabs.sets.map(s => <option key={s._id} value={s._id}>Copy from {s.name}</option>)}
                    <option value="pdf">Import from PDF</option>
                  </Select>
                  {dialog.from === 'pdf' && (
                    <Input type="file" accept="application/pdf,.pdf" pt={1} mt={3} aria-label="Schedule PDF" onChange={e => {
                      const file = e.target.files?.[0] || null;
                      const error = file ? pdfFileProblem(file) : '';
                      setDialog({ ...dialog, file: error ? null : file, error });
                    }} />
                  )}
                  <FormHelperText>{dialog.from === 'pdf'
                    ? 'Choose the scanned Faculty Individual Load form (PDF, up to 4.5 MB). It is read in the background, then you check it. The schedule is added only when you confirm, and it is on standby until you set it active.'
                    : 'A copy takes the classes, consultation hours and weekly added hours. The new schedule is on standby until you set it active.'}</FormHelperText>
                  {dialog.error && <FormErrorMessage>{dialog.error}</FormErrorMessage>}
                </FormControl>
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="blue" onClick={() => void runDialog()} isLoading={busy} isDisabled={dialog.from === 'pdf' && !dialog.file}>{dialog.from === 'pdf' ? 'Read PDF' : 'Add schedule'}</Button>
              </ModalFooter>
            </>
          )}
          {dialog && dialog.kind === 'rename' && (
            <>
              <ModalHeader>Rename schedule</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <FormControl isInvalid={!!dialog.error}>
                  <FormLabel>Name</FormLabel>
                  <Input value={dialog.name} maxLength={30} autoFocus
                    onChange={e => setDialog({ ...dialog, name: e.target.value, error: '' })}
                    onKeyDown={e => { if (e.key === 'Enter') void runDialog(); }} />
                  {dialog.error && <FormErrorMessage>{dialog.error}</FormErrorMessage>}
                </FormControl>
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="blue" onClick={() => void runDialog()} isLoading={busy} isDisabled={!dialog.name.trim()}>Rename</Button>
              </ModalFooter>
            </>
          )}
          {dialog && dialog.kind === 'activate' && (
            <>
              <ModalHeader>Set {nameOf(dialog.id)} active?</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <Text fontSize="sm" color={text}>
                  From today, students see {nameOf(dialog.id)} every week{tabs?.alternate.enabled ? ', and Alternate weekly is turned off' : ''}.
                  The schedule in use now stays on standby (kept, not deleted). Past dates keep the schedule that was in use then.
                </Text>
                <Text fontSize="sm" color={text} fontWeight="700" mt={3}>{startsText(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }))}</Text>
                {dialog.error && <Text mt={3} fontSize="sm" color="red.500" role="alert">{dialog.error}</Text>}
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="green" onClick={() => void runDialog()} isLoading={busy}>Set active</Button>
              </ModalFooter>
            </>
          )}
          {dialog && dialog.kind === 'alternate' && tabs && (
            <>
              <ModalHeader>Alternate weekly</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <Text fontSize="sm" color={text} mb={3}>
                  Two schedules take turns week by week. Both are active; students see the one for the week they look at.
                </Text>
                <FormControl mb={3}>
                  <FormLabel>Set A</FormLabel>
                  <Select value={dialog.setAId} onChange={e => setDialog({ ...dialog, setAId: e.target.value, error: '' })}>
                    {tabs.sets.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                  </Select>
                </FormControl>
                <FormControl mb={3}>
                  <FormLabel>Set B</FormLabel>
                  <Select value={dialog.setBId} onChange={e => setDialog({ ...dialog, setBId: e.target.value, error: '' })}>
                    {tabs.sets.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                  </Select>
                </FormControl>
                <FormControl>
                  <FormLabel>Which week is Set A?</FormLabel>
                  <ButtonGroup size="sm" isAttached variant="outline" role="group" aria-label="Which week is Set A">
                    <Button variant={dialog.firstWeek === 'this' ? 'solid' : 'outline'} colorScheme="purple" aria-pressed={dialog.firstWeek === 'this'}
                      onClick={() => setDialog({ ...dialog, firstWeek: 'this', error: '' })}>This week</Button>
                    <Button variant={dialog.firstWeek === 'next' ? 'solid' : 'outline'} colorScheme="purple" aria-pressed={dialog.firstWeek === 'next'}
                      onClick={() => setDialog({ ...dialog, firstWeek: 'next', error: '' })}>Next week</Button>
                  </ButtonGroup>
                  <FormHelperText>
                    {dialog.firstWeek === 'this' ? 'This week uses Set A, next week Set B, and so on.' : 'This week uses Set B, next week Set A, and so on.'}
                    {' '}Weeks keep counting through breaks and holidays. Each schedule needs 4 consultation hours a week.
                  </FormHelperText>
                </FormControl>
                {dialog.setAId === dialog.setBId && <Text mt={3} fontSize="sm" color="red.500">Set A and Set B must be different schedules.</Text>}
                {dialog.error && <Text mt={3} fontSize="sm" color="red.500" role="alert">{dialog.error}</Text>}
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="purple" onClick={() => void runDialog()} isLoading={busy} isDisabled={!dialog.setAId || !dialog.setBId || dialog.setAId === dialog.setBId}>
                  {tabs.alternate.enabled ? 'Save' : 'Turn on'}
                </Button>
              </ModalFooter>
            </>
          )}
          {dialog && dialog.kind === 'alternateOff' && tabs && (
            <>
              <ModalHeader>Which schedule do you want to keep active?</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <Text fontSize="sm" color={text} mb={3}>
                  The schedule you keep is used every week from today. The other stays on standby: it is kept, not deleted.
                </Text>
                <Select value={dialog.keepSetId} onChange={e => setDialog({ ...dialog, keepSetId: e.target.value, error: '' })} aria-label="Schedule to keep active">
                  {tabs.sets.filter(s => s._id === tabs.alternate.setAId || s._id === tabs.alternate.setBId).map(s => (
                    <option key={s._id} value={s._id}>{s.name} ({s._id === tabs.alternate.setAId ? 'Set A' : 'Set B'})</option>
                  ))}
                </Select>
                {dialog.error && <Text mt={3} fontSize="sm" color="red.500" role="alert">{dialog.error}</Text>}
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="purple" onClick={() => void runDialog()} isLoading={busy} isDisabled={!dialog.keepSetId}>Turn off</Button>
              </ModalFooter>
            </>
          )}
          {dialog && dialog.kind === 'delete' && (
            <>
              <ModalHeader>Delete {nameOf(dialog.id)}?</ModalHeader>
              <ModalCloseButton />
              <ModalBody>
                <Text fontSize="sm" color={text}>
                  The schedule and its tab are removed from the editor, and its scheduled imports are cancelled. Past dates that used it keep showing it in History.
                </Text>
                {dialog.error && <Text mt={3} fontSize="sm" color="red.500" role="alert">{dialog.error}</Text>}
              </ModalBody>
              <ModalFooter>
                <Button variant="ghost" mr={3} onClick={() => setDialog(null)} isDisabled={busy}>Cancel</Button>
                <Button colorScheme="red" onClick={() => void runDialog()} isLoading={busy}>Delete schedule</Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* Decision 9: blocked because upcoming appointments would be affected */}
      <Modal isOpen={!!dialog && dialog.kind === 'affected'} onClose={() => setDialog(null)} isCentered scrollBehavior="inside">
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Upcoming appointments are affected</ModalHeader>
          <ModalCloseButton />
          {dialog && dialog.kind === 'affected' && (
            <ModalBody>
              <Text fontSize="sm" color={text} mb={3}>{dialog.message}</Text>
              <List spacing={1} fontSize="sm" color={text}>
                {dialog.appointments.map(a => <ListItem key={a._id}>{affectedLine(a)}</ListItem>)}
              </List>
              <Text fontSize="xs" color={muted} mt={3}>{asAdmin
                ? `${ownerName} must answer or cancel these on their Requests page first. Then try again.`
                : 'Answer or cancel these on your Requests page first. Then try again.'}</Text>
            </ModalBody>
          )}
          <ModalFooter>
            <Button colorScheme="blue" onClick={() => setDialog(null)}>OK</Button>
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
                      isDisabled={(!!draft.key && draft.group !== g) || (asAdmin && g === 'consultation')}
                      title={asAdmin && g === 'consultation' ? lockedText : draft.key && draft.group !== g ? 'To change the type, remove this entry and add a new one.' : undefined}
                      onClick={() => setD({ group: g, ...(g === 'consultation' && draft.consultKind === 'consultation' && !(CONSULTATION_DAYS as readonly number[]).includes(draft.dayOfWeek) ? { dayOfWeek: 1 } : {}) })}>
                      {g === 'class' ? 'Class Schedule' : 'Consultation Hours'}
                    </Button>
                  ))}
                </ButtonGroup>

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
                    <FormHelperText>Students can send requests for both kinds. Fixed hours are Monday to Friday; added hours can be on any day, Saturday and Sunday included.</FormHelperText>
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
                      {draft.repeat ? 'These hours repeat every week in this schedule.' : 'These hours are for one date only. They end after that day, and you get a notification.'}
                      {!win ? ' "This week only" hours can only be added to the schedule in use this week.' : ''}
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
                <Text mt={3} fontSize="xs" color={muted}>The change stays pending until you select Save Changes. It goes into {selectedTab?.name || 'this schedule'}.</Text>
              </ModalBody>
              <ModalFooter>
                {draft.key && (
                  <Button mr="auto" variant="outline" colorScheme="red" onClick={() => (confirmDelete ? removeDraft() : setConfirmDelete(true))}>
                    {confirmDelete ? 'Click again to remove' : 'Remove entry'}
                  </Button>
                )}
                <Button variant="ghost" mr={3} onClick={() => setDraft(null)}>Cancel</Button>
                <Button colorScheme="blue" onClick={applyDraft} isDisabled={draft.group === 'class' && (!draft.subject.trim() || !draft.room.trim())}>
                  {draft.key ? 'Apply' : 'Add'}
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
      {edit && selectedTab && (
        <SchedulePrintSheet sheetId="printable-schedule-saved" personName={facultyName} scheduleName={selectedTab.name} entries={edit.saved.entries} />
      )}
    </Box>
  );
}
