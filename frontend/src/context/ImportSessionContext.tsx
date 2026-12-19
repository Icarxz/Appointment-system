"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useToast } from '@chakra-ui/react';
import { authFetch } from '../components/authFetch';
import { matchFacultyByFilename, needsNameConfirmation, type FacultyLite, type FileMatch } from '../utils/facultyMatch';
import { ImportSessionContext } from './ImportSessionContextCore';
import { friendlyError, responseError } from '../utils/friendlyError';
import type { ScheduleChange } from '../utils/scheduleChanges';
import { importDateBody, importTargetBody, suggestedName } from '../utils/scheduleTabs';
import type { AffectedAppointment } from '../utils/scheduleTabs';
import { pdfFileProblem, fileRefusal, duplicateInBatch, DUPLICATE_IN_BATCH } from '../utils/scheduleImportMessages';

// The PDF import answers these statuses with a sentence written for the user: reading the PDF (busy, too many uploads,
// took too long, could not be read) and applying the schedule (500: whether the old schedule was changed or not).
const READ_STATUSES = [429, 502, 503, 504];
const APPLY_STATUSES = [500];

const API = import.meta.env.VITE_API_URL;

// One import session at a time per user. The provider wraps <Routes> in App.tsx so it stays mounted
// when the user changes nav pages or minimizes an import window. Work survives navigation; only a
// browser refresh / logout may lose it (beforeunload warns while there is unsaved work).

export interface ImportRow {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  needsReview: boolean;
  reviewReasons: string[];
  rawText?: string;
  subject?: string;
  section?: string;
  room?: string;
  label?: string;
}

export interface ImportIssue {
  code: string;
  message: string;
  ref: { type: 'class' | 'consult'; id: string } | null;
}

export interface ImportReport {
  /** What the import would change in the schedule it fills (comment 4). */
  changes?: ScheduleChange[];
  /** Upcoming appointments in the time of an imported class: approved ones block the import, pending ones are only told. */
  clashes?: AffectedAppointment[];
  scheduleFingerprint?: string;
  scheduleName?: string | null;
  ok: boolean;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  summary: { weeklyConsultationMinutes: number };
  identity?: { status: 'match' | 'mismatch' | 'unreadable'; read: string };
}

export interface ImportParsed {
  metadata: {
    term: string;
    academicYear: string;
    effectivityDate: string;
    facultyName: string;
    facultyNameConfidence: number | null;
    facultyNameNeedsReview: boolean;
  };
  workload: { lectureHours: number | null; laboratoryHours: number | null; totalHours?: number | null };
  /** CCIS Sync 11: this exact file was already imported for this same account (a note only). */
  alreadyImported?: { effectivityDate: string };
  classes: ImportRow[];
  consultationHours: ImportRow[];
  warnings: ImportIssue[];
  excludedWeekendConsultations: number;
  /** What the reader left out, one line per entry. */
  skipped?: string[];
}

export interface ImportOutcome {
  status: 'ACTIVE' | 'SCHEDULED';
  effectivityDate: string;
  scheduleName?: string | null;   // Doc 4: the schedule tab the import filled
  isNew?: boolean;                // Doc 8: the import made that schedule
  counts?: { classes: number; hours: number };
}

export interface ImportDraftSnapshot {
  parsed: ImportParsed;
  classes: ImportRow[];
  hours: ImportRow[];
  identity: boolean;
  effDate: string;
}

export interface ImportFileBatchCheck {
  status: 'checking' | 'ready' | 'blocked' | 'failed' | 'submitting' | 'submitFailed';
  message?: string;
  report?: ImportReport;
  snapshot?: ImportDraftSnapshot;
}

export interface ImportSessionCallbacks {
  onApplied?: () => void;
  onDone?: (status: ImportOutcome['status']) => void;
  onCancel?: () => void;
}

export interface ImportSessionStartOptions {
  files?: File[];
  facultyList?: FacultyLite[];
  callbacks?: ImportSessionCallbacks;
  /** A single import fills this schedule (Edit Schedule > Import PDF into this schedule). */
  scheduleSet?: { id: string; name: string };
  /** A single import makes a new schedule (Add schedule > Import from PDF), created only when the import is applied.
   *  name: what the person typed ('' = suggest one from the PDF). taken / freeName: for that suggestion. */
  newSchedule?: { name: string; taken: string[]; freeName: string };
  /** Read this PDF right away, with the window minimized. */
  file?: File;
}

export interface ImportFile {
  id: string;
  file: File;
  match: FileMatch;
  facultyId: string;
  ocr: 'waiting' | 'queued' | 'reading' | 'done' | 'failed';
  error: string;
  data: ImportParsed | null;
  fileHash: string;
  identity: 'unchecked' | 'checking' | 'match' | 'mismatch' | 'unreadable';
  identityRead: string;
  ownershipConfirmed: boolean;
  nameOverrideConfirmed: boolean;
  alreadyImported: string;
  importAgain: boolean;
  /** CCIS Sync 11: the server refused this file because another account already imported it. */
  fileBlocked?: boolean;
  importState: 'pending' | 'imported' | 'scheduled';
  reviewDraft?: ImportDraftSnapshot;
  batchCheck?: ImportFileBatchCheck;
}

export interface ImportSessionState {
  active: boolean;
  kind: 'single' | 'bulk';
  mode: 'admin' | 'faculty';
  facultyId: string;
  facultyName: string;
  facultyList: FacultyLite[];
  minimized: boolean;
  pendingOpen: boolean;
  parsed: ImportParsed | null;
  classes: ImportRow[];
  hours: ImportRow[];
  report: ImportReport | null;
  busy: boolean;
  reading: boolean;
  nextId: number;
  outcome: ImportOutcome | null;
  fileHash: string;
  effDate: string;
  scheduleSetId: string;   // Doc 4: the tab a single import fills ('' = the server's default)
  scheduleSetName: string;
  newScheduleName: string | null;   // Doc 8: the name of the schedule this import will make; null = it fills an existing one
  /** The last schedule change made by an import (or by undoing one), so an open Edit Schedule can load it. */
  applied: { count: number; facultyId: string; setId: string };
  identity: boolean;
  uploadError: string;
  confirming: boolean;
  files: ImportFile[];
  problems: string[];
  skipped: number;
  reviewId: string | null;
  bulkChecking: boolean;
  bulkSubmitting: boolean;
}

interface ImportSessionActions {
  begin: (kind: 'single' | 'bulk', mode: 'admin' | 'faculty', facultyId: string, facultyName: string, options?: ImportSessionStartOptions) => boolean;
  minimize: () => void;
  restore: () => void;
  clear: () => void;
  uploadPdf: (file: File | undefined) => Promise<void>;
  loadFile: (file: File | undefined) => Promise<void>;
  check: () => Promise<void>;
  confirm: () => Promise<void>;
  editClass: (id: string, patch: Partial<ImportRow>) => void;
  editHour: (id: string, patch: Partial<ImportRow>) => void;
  addClass: () => void;
  addHour: () => void;
  removeRow: (type: 'class' | 'consult', id: string) => void;
  notifyApplied: () => void;
  setIdentity: (checked: boolean) => void;
  setFileOwnership: (id: string, checked: boolean) => void;
  setEffDate: (date: string) => void;
  setNewScheduleName: (name: string) => void;
  resetDraft: () => void;
  setReviewId: (id: string | null) => void;
  openReview: (id: string) => void;
  backToList: () => void;
  closeReview: () => void;
  addFiles: (files: File[]) => Promise<void>;
  assignFaculty: (id: string, facultyId: string, confirmNameOverride?: boolean) => void;
  setFileImportAgain: (id: string, checked: boolean) => void;
  retryFile: (id: string) => void;
  removeFile: (id: string) => void;
  resetBulk: () => void;
  prepareBulkSubmit: () => Promise<void>;
  submitBulk: () => Promise<void>;
}

export interface ImportSessionContextValue {
  state: ImportSessionState;
  actions: ImportSessionActions;
}

export default function ImportSessionProvider({ children }: { children: ReactNode }) {
  const toast = useToast();

  // ── session metadata ──
  // ── session metadata ──
  const [active, setActive] = useState(false);
  const [kind, setKind] = useState<'single' | 'bulk'>('single');
  const [mode, setMode] = useState<'admin' | 'faculty'>('admin');
  const [facultyId, setFacultyId] = useState<string>('');
  const [facultyName, setFacultyName] = useState<string>('');
  const [facultyList, setFacultyList] = useState<FacultyLite[]>([]);
  const [minimized, setMinimized] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);

  // ── single-importer draft ──
  const [parsed, setParsed] = useState<ImportParsed | null>(null);
  const [classes, setClasses] = useState<ImportRow[]>([]);
  const [hours, setHours] = useState<ImportRow[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [nextId, setNextId] = useState(1);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [fileHash, setFileHash] = useState('');
  const [effDate, setEffDateState] = useState<string>('');
  const [scheduleSetId, setScheduleSetIdState] = useState<string>('');
  const [scheduleSetName, setScheduleSetName] = useState<string>('');
  const [newScheduleName, setNewScheduleNameState] = useState<string | null>(null);
  const [applied, setApplied] = useState({ count: 0, facultyId: '', setId: '' });
  const [identity, setIdentityState] = useState(false);
  const [uploadError, setUploadErrorState] = useState<string>('');
  const [confirming, setConfirming] = useState(false);

  // ── bulk-importer files ──
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [bulkChecking, setBulkChecking] = useState(false);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  // refs kept so the one-at-a-time OCR pump survives re-renders / minimisation
  const itemsRef = useRef<ImportFile[]>([]);
  const pumping = useRef(false);
  const activeRef = useRef(false);
  const generationRef = useRef(0);
  const draftGenerationRef = useRef(0);
  const bulkOperationRef = useRef(false);
  const counter = useRef(1);
  const histories = useRef<Record<string, Promise<{ status: string; effectivityDate: string }[]>>>({});
  const callbacksRef = useRef<ImportSessionCallbacks>({});
  const newScheduleRef = useRef<ImportSessionStartOptions['newSchedule']>(undefined);

  const MAX_BYTES = 4500000; // same limit as backend/utils/pdfUpload.js
  const MAX_FILES = 10;
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

  const setAll = (next: ImportFile[]) => { itemsRef.current = next; setFiles(next); };
  const patch = (id: string, p: Partial<ImportFile>) => setAll(itemsRef.current.map(i => (i.id === id ? { ...i, ...p } : i)));
  const invalidateBulkChecks = () => {
    if (itemsRef.current.some(item => item.batchCheck)) {
      setAll(itemsRef.current.map(item => ({ ...item, batchCheck: undefined })));
    }
  };

  const facultyListRef = useRef<FacultyLite[]>([]);

  // ── helpers ──
  const setSession = (values: Partial<ImportSessionState>) => {
    setActive(true);
    if (values.kind !== undefined) setKind(values.kind);
    if (values.mode !== undefined) setMode(values.mode);
    if (values.facultyId !== undefined) setFacultyId(values.facultyId);
    if (values.facultyName !== undefined) setFacultyName(values.facultyName);
    if (values.facultyList !== undefined) setFacultyList(values.facultyList);
    if (values.minimized !== undefined) setMinimized(values.minimized);
    if (values.pendingOpen !== undefined) setPendingOpen(values.pendingOpen);
    if (values.parsed !== undefined) setParsed(values.parsed);
    if (values.classes !== undefined) setClasses(values.classes);
    if (values.hours !== undefined) setHours(values.hours);
    if (values.report !== undefined) setReport(values.report);
    if (values.busy !== undefined) setBusy(values.busy);
    if (values.reading !== undefined) setReading(values.reading);
    if (values.nextId !== undefined) setNextId(values.nextId);
    if (values.outcome !== undefined) setOutcome(values.outcome);
    if (values.fileHash !== undefined) setFileHash(values.fileHash);
    if (values.effDate !== undefined) setEffDateState(values.effDate);
    if (values.scheduleSetId !== undefined) setScheduleSetIdState(values.scheduleSetId);
    if (values.scheduleSetName !== undefined) setScheduleSetName(values.scheduleSetName);
    if (values.newScheduleName !== undefined) setNewScheduleNameState(values.newScheduleName);
    if (values.identity !== undefined) setIdentityState(values.identity);
    if (values.uploadError !== undefined) setUploadErrorState(values.uploadError);
    if (values.confirming !== undefined) setConfirming(values.confirming);
    if (values.files !== undefined) setFiles(values.files);
    if (values.problems !== undefined) setProblems(values.problems);
    if (values.skipped !== undefined) setSkipped(values.skipped);
    if (values.reviewId !== undefined) setReviewId(values.reviewId);
    if (values.bulkChecking !== undefined) setBulkChecking(values.bulkChecking);
    if (values.bulkSubmitting !== undefined) setBulkSubmitting(values.bulkSubmitting);
  };

  const resetDraft = () => {
    draftGenerationRef.current += 1;
    setParsed(null);
    setClasses([]);
    setHours([]);
    setReport(null);
    setOutcome(null);
    setFileHash('');
    setNextId(1);
    setEffDateState('');
    setIdentityState(false);
    setUploadErrorState('');
    setBusy(false);
    setReading(false);
    setConfirming(false);
  };

  const clear = () => {
    if (outcome === null) callbacksRef.current.onCancel?.();
    activeRef.current = false;
    generationRef.current += 1;
    draftGenerationRef.current += 1;
    bulkOperationRef.current = false;
    setMinimized(false);
    setPendingOpen(false);
    setActive(false);
    setFacultyList([]);
    resetDraft();
    setFiles([]);
    setProblems([]);
    setSkipped(0);
    setReviewId(null);
    setBulkChecking(false);
    setBulkSubmitting(false);
    itemsRef.current = [];
    counter.current = 1;
    histories.current = {};
    facultyListRef.current = [];
    callbacksRef.current = {};
    newScheduleRef.current = undefined;
    setScheduleSetIdState('');
    setScheduleSetName('');
    setNewScheduleNameState(null);
  };

  const begin = (
    nextKind: 'single' | 'bulk',
    nextMode: 'admin' | 'faculty',
    nextFacultyId: string,
    nextFacultyName: string,
    options?: ImportSessionStartOptions,
  ): boolean => {
    if (activeRef.current) {
      toast({ title: 'Another import is still open', description: 'Finish or discard it before you start another.', status: 'warning', duration: 5000 });
      return false;
    }
    activeRef.current = true;
    generationRef.current += 1;
    draftGenerationRef.current += 1;
    bulkOperationRef.current = false;
    callbacksRef.current = options?.callbacks || {};
    facultyListRef.current = options?.facultyList || [];
    newScheduleRef.current = options?.newSchedule;
    setSession({
      kind: nextKind, mode: nextMode, facultyId: nextFacultyId, facultyName: nextFacultyName,
      facultyList: options?.facultyList || [],
      active: true, minimized: Boolean(options?.file), pendingOpen: false,
      parsed: null, classes: [], hours: [], report: null, busy: false, reading: false, nextId: 1,
      outcome: null, fileHash: '', effDate: '', identity: false,
      scheduleSetId: options?.scheduleSet?.id || '', scheduleSetName: options?.scheduleSet?.name || '', newScheduleName: options?.newSchedule ? options.newSchedule.name : null,
       uploadError: '', confirming: false,
      files: [], problems: [], skipped: 0, reviewId: null, bulkChecking: false, bulkSubmitting: false,
    });
    itemsRef.current = [];
    counter.current = 1;
    histories.current = {};
    if (nextKind === 'bulk' && options?.files) {
      void addFiles(options.files);
    }
    if (nextKind === 'single' && options?.file) void uploadPdf(options.file, nextFacultyId); // the state above is not set yet
    return true;
  };

  const minimize = () => {
    const hasWork = kind === 'bulk'
      ? itemsRef.current.length > 0
      : parsed !== null || reading || classes.length > 0 || hours.length > 0 || outcome !== null;
    if (!hasWork) {
      clear();
      return;
    }
    setMinimized(true);
    setPendingOpen(false);
  };
  const restore = () => { setMinimized(false); setPendingOpen(false); };

  // What was read becomes the draft. A new schedule gets its name from the form, unless the person typed one.
  const showDraft = (data: ImportParsed & { fileHash?: string }) => {
    setParsed(data);
    setClasses(data.classes);
    setHours(data.consultationHours);
    setReport(null);
    setFileHash(data.fileHash || '');
    setEffDateState(data.metadata?.effectivityDate || '');
    const wanted = newScheduleRef.current;
    if (wanted) setNewScheduleNameState(wanted.name.trim() || suggestedName(data.metadata, wanted.taken, wanted.freeName));
  };

  // ── single: upload PDF ──
  const uploadPdf = async (file: File | undefined, owner = facultyId) => {
    if (!file) return;
    const generation = ++draftGenerationRef.current;
    setUploadErrorState('');
    const fileProblem = pdfFileProblem(file);
    if (fileProblem) { setUploadErrorState(fileProblem); return; }
    setReading(true);
    try {
      const res = await authFetch(`${API}/api/schedule-import/preview?facultyId=${encodeURIComponent(owner)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (generation !== draftGenerationRef.current) return;
      if (!res.ok) { setUploadErrorState(fileRefusal(data) || friendlyError(responseError(res, data.error), 'Could not read that PDF.', READ_STATUSES)); return; }
      showDraft(data);
    } catch (error) { if (generation === draftGenerationRef.current) setUploadErrorState(friendlyError(error, 'Could not reach the server.')); }
    finally { if (generation === draftGenerationRef.current) setReading(false); }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    const generation = ++draftGenerationRef.current;
    try {
      const draft = JSON.parse(await file.text());
      const res = await authFetch(`${API}/api/schedule-import/parse`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft }),
      });
      const data = await res.json();
      if (generation !== draftGenerationRef.current) return;
      if (!res.ok) {
        toast({ title: 'Could not read the draft', description: friendlyError(responseError(res, data.error), 'Please try again.'), status: 'error', duration: 5000 });
        return;
      }
      showDraft({ ...data, fileHash: '' });
    } catch {
      if (generation === draftGenerationRef.current) {
        toast({ title: 'That file is not a schedule draft', description: 'Choose the JSON file the OCR program wrote.', status: 'error', duration: 5000 });
      }
    }
  };

  const editClass = (id: string, patch: Partial<ImportRow>) => {
    setClasses(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
    setReport(null);
  };
  const editHour = (id: string, patch: Partial<ImportRow>) => {
    setHours(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
    setReport(null);
  };
  const addClass = () => {
    setClasses(rs => [...rs, { id: `n${nextId}`, dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: '', section: '', room: '', needsReview: false, reviewReasons: [] }]);
    setNextId(n => n + 1);
    setReport(null);
  };
  const addHour = () => {
    setHours(rs => [...rs, { id: `n${nextId}`, dayOfWeek: 1, startTime: '09:00', endTime: '10:00', label: 'CONSULTATION HOURS', needsReview: false, reviewReasons: [] }]);
    setNextId(n => n + 1);
    setReport(null);
  };
  const removeRow = (type: 'class' | 'consult', id: string) => {
    if (type === 'class') setClasses(rs => rs.filter(r => r.id !== id));
    else setHours(rs => rs.filter(r => r.id !== id));
    setReport(null);
  };
  const notifyApplied = (setId = scheduleSetId) => {
    setApplied(last => ({ count: last.count + 1, facultyId, setId }));
    callbacksRef.current.onApplied?.();
  };
  const setIdentity = (checked: boolean) => { setIdentityState(checked); setReport(null); };
  const setFileOwnership = (id: string, checked: boolean) => {
    invalidateBulkChecks();
    const item = itemsRef.current.find(file => file.id === id);
    patch(id, {
      ownershipConfirmed: checked,
      reviewDraft: item?.reviewDraft ? { ...item.reviewDraft, identity: checked } : undefined,
    });
  };
  const setEffDate = (date: string) => setEffDateState(date);
  // The server checks the name too (taken, too long), so a new name needs a new check.
  const setNewScheduleName = (name: string) => {
    if (newScheduleRef.current) newScheduleRef.current = { ...newScheduleRef.current, name };
    setNewScheduleNameState(name);
    setReport(null);
  };
  const target = () => importTargetBody({ kind, newScheduleName, scheduleSetId });

  // ── single: server re-check ──
  const check = async () => {
    const generation = draftGenerationRef.current;
    setBusy(true);
    try {
      const res = await authFetch(`${API}/api/schedule-import/validate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facultyId, classes, consultationHours: hours, metadata: parsed?.metadata, workload: parsed?.workload, identityConfirmed: identity, ...target() }),
      });
      const data = await res.json();
      if (generation !== draftGenerationRef.current) return;
      if (!res.ok) { toast({ title: 'Could not check the schedule', description: friendlyError(responseError(res, data.error), 'Please try again.'), status: 'error', duration: 5000 }); return; }
      setReport(data);
    } catch (error) { if (generation === draftGenerationRef.current) toast({ title: 'Could not reach the server', description: friendlyError(error, 'Could not reach the server.'), status: 'error', duration: 4000 }); }
    finally { if (generation === draftGenerationRef.current) setBusy(false); }
  };

  // ── single: confirm ──
  const confirm = async () => {
    const generation = draftGenerationRef.current;
    setConfirming(true);
    try {
      const res = await authFetch(`${API}/api/schedule-import/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facultyId, classes, consultationHours: hours, metadata: parsed?.metadata, workload: parsed?.workload, identityConfirmed: identity,
            ...importDateBody({ kind, effDate }), scheduleFingerprint: report?.scheduleFingerprint, fileHash, ...target() }),
      });
      const data = await res.json().catch(() => ({}));
      if (generation !== draftGenerationRef.current) return;
      if (!res.ok) {
        setReport(null);
        toast({ title: 'The schedule was not applied', description: fileRefusal(data) || friendlyError(responseError(res, data.error), 'Please check the schedule again.', APPLY_STATUSES), status: 'error', duration: 8000, isClosable: true });
        return;
      }
      if (kind === 'bulk' && reviewId) {
        patch(reviewId, { importState: data.status === 'ACTIVE' ? 'imported' : 'scheduled', reviewDraft: undefined });
      }
      setOutcome({ status: data.status, effectivityDate: data.effectivityDate, counts: data.counts, scheduleName: data.scheduleName || null, isNew: data.isNew === true });
      callbacksRef.current.onDone?.(data.status);
      if (data.status === 'ACTIVE') notifyApplied(data.scheduleSetId || '');
    } catch (error) { if (generation === draftGenerationRef.current) toast({ title: 'Could not reach the server', description: friendlyError(error, 'Could not reach the server.'), status: 'error', duration: 4000 }); }
    finally { if (generation === draftGenerationRef.current) setConfirming(false); }
  };

  // ── bulk: add files ──
  const addFiles = async (incoming: File[]) => {
    const list: ImportFile[] = itemsRef.current.map(item => ({ ...item, batchCheck: undefined }));
    const issues: string[] = [];
    for (const file of incoming) {
      if (list.length >= MAX_FILES) { issues.push(`Only ${MAX_FILES} files at a time. The rest were left out.`); break; }
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { issues.push(`${file.name}: not a PDF.`); continue; }
      if (file.size > MAX_BYTES) { issues.push(`${file.name}: larger than 4.5 MB.`); continue; }
      if (list.some(i => i.file.name === file.name && i.file.size === file.size)) { issues.push(`${file.name}: already in the list.`); continue; }
      const match = matchFacultyByFilename(file.name, facultyListRef.current);
      const auto = match.status === 'matched';
      list.push({
        id: `f${counter.current++}`, file, match, facultyId: auto ? match.candidates[0]._id : '', ocr: auto ? 'queued' : 'waiting',
        error: '', data: null, fileHash: '', identity: 'unchecked', identityRead: '', ownershipConfirmed: false, nameOverrideConfirmed: false, alreadyImported: '', importAgain: false, importState: 'pending',
      });
    }
    setAll(list);
    setProblems(issues);
    void pump();
  };

  // ── bulk: check one file (identity + duplicate history) ──
  const checkOne = async (id: string, generation: number) => {
    const it = itemsRef.current.find(i => i.id === id);
    if (generation !== generationRef.current || !it || !it.data || !it.facultyId) return;
    patch(id, { identity: 'checking', alreadyImported: '' });
    let identity: ImportFile['identity'] = 'unreadable', read = '';
    try {
      const res = await authFetch(`${API}/api/schedule-import/validate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facultyId: it.facultyId, classes: it.data.classes, consultationHours: it.data.consultationHours, metadata: it.data.metadata, workload: it.data.workload, identityConfirmed: false }),
      });
      const rep = await res.json().catch(() => ({}));
      if (generation !== generationRef.current) return;
      if (res.ok && rep.identity && (rep.identity.status === 'match' || rep.identity.status === 'mismatch')) {
        identity = rep.identity.status; read = rep.identity.read || '';
      } else if (res.ok && rep.identity) { read = rep.identity.read || ''; }
    } catch { /* leave as unreadable */ }
    let already = '';
    if (it.fileHash) {
      const hist = await loadHistory(it.facultyId);
      if (generation !== generationRef.current) return;
      const hit = hist.find(h => h.fileHash === it.fileHash && ['ACTIVE', 'SCHEDULED', 'SUPERSEDED'].includes(h.status));
      if (hit) already = hit.effectivityDate;
    }
    if (generation === generationRef.current) patch(id, { identity, identityRead: read, alreadyImported: already });
  };

  const loadHistory = (fid: string): Promise<{ status: string; effectivityDate: string; fileHash?: string }[]> => {
    if (!histories.current[fid]) {
      histories.current[fid] = authFetch(`${API}/api/schedule-import/history/${encodeURIComponent(fid)}`)
        .then(r => (r.ok ? r.json() : [])).catch(() => []);
    }
    return histories.current[fid];
  };

  const readOne = async (it: ImportFile, generation: number) => {
    let message = 'Could not read that PDF.';
    for (let attempt = 0; attempt < 4; attempt++) {
      if (generation !== generationRef.current) return;
      try {
        const res = await authFetch(`${API}/api/schedule-import/preview?facultyId=${encodeURIComponent(it.facultyId)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: it.file,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (generation !== generationRef.current) return;
          patch(it.id, { ocr: 'done', data, fileHash: data.fileHash || '', error: '', fileBlocked: false });
          await checkOne(it.id, generation);
          return;
        }
        const refused = fileRefusal(data);
        if (refused) { if (generation === generationRef.current) patch(it.id, { ocr: 'failed', error: refused, fileBlocked: true }); return; }
        message = friendlyError(responseError(res, data.error), message, READ_STATUSES);
        if (data.code === 'OCR_BUSY' && attempt < 3) { await sleep(6000); continue; }
        break;
      } catch (error) { message = friendlyError(error, 'Could not reach the server.'); break; }
    }
    if (generation === generationRef.current) patch(it.id, { ocr: 'failed', error: message });
  };

  const pump = async () => {
    if (pumping.current) return;
    pumping.current = true;
    const generation = generationRef.current;
    try {
      for (;;) {
        if (generation !== generationRef.current) break;
        const next = itemsRef.current.find(i => i.facultyId && i.ocr === 'queued');
        if (!next) break;
        patch(next.id, { ocr: 'reading' });
        await readOne(next, generation);
      }
    } finally {
      pumping.current = false;
      if (generation !== generationRef.current) void pump();
    }
  };

  const assignFaculty = (id: string, fid: string, confirmNameOverride = false) => {
    const it = itemsRef.current.find(i => i.id === id);
    if (!it) return;
    const nameOverrideRequired = needsNameConfirmation(it.file.name, fid, facultyListRef.current);
    if (nameOverrideRequired && (!confirmNameOverride || mode !== 'admin')) return;
    invalidateBulkChecks();
    if (it.data) {
      patch(id, { facultyId: fid, identity: fid ? 'checking' : 'unchecked', ownershipConfirmed: false, nameOverrideConfirmed: nameOverrideRequired, reviewDraft: undefined, alreadyImported: '', importAgain: false });
      if (fid) void checkOne(id, generationRef.current);
    } else {
      patch(id, { facultyId: fid, ocr: fid ? 'queued' : 'waiting', error: '', fileBlocked: false, ownershipConfirmed: false, nameOverrideConfirmed: nameOverrideRequired, reviewDraft: undefined });
      if (fid) void pump();
    }
  };
  const setFileImportAgain = (id: string, checked: boolean) => {
    patch(id, { importAgain: checked });
  };
  const retryFile = (id: string) => { invalidateBulkChecks(); patch(id, { ocr: 'queued', error: '' }); void pump(); };
  const removeFile = (id: string) => { invalidateBulkChecks(); setAll(itemsRef.current.filter(i => i.id !== id)); setSkipped(n => n + 1); };
  const resetBulk = () => {
    generationRef.current += 1;
    bulkOperationRef.current = false;
    resetDraft();
    setAll([]);
    setProblems([]);
    setSkipped(0);
    setReviewId(null);
    setBulkChecking(false);
    setBulkSubmitting(false);
    histories.current = {};
  };

  const prepareBulkSubmit = async () => {
    if (kind !== 'bulk' || bulkChecking || bulkSubmitting || bulkOperationRef.current) return;
    bulkOperationRef.current = true;
    const generation = generationRef.current;
    const pending = itemsRef.current.filter(item => item.importState === 'pending');
    const facultyCounts = new Map<string, number>();
    pending.forEach(item => {
      if (item.facultyId && item.ocr === 'done' && item.data && item.identity !== 'mismatch') {
        facultyCounts.set(item.facultyId, (facultyCounts.get(item.facultyId) || 0) + 1);
      }
    });

    invalidateBulkChecks();
    setBulkChecking(true);
    try {
      for (const item of pending) {
        if (generation !== generationRef.current) return;
        const current = itemsRef.current.find(file => file.id === item.id);
        if (!current || current.importState !== 'pending') continue;

        let blocker = '';
        if (!current.facultyId) blocker = 'Choose a faculty member before batch submission.';
        else if (needsNameConfirmation(current.file.name, current.facultyId, facultyListRef.current) && !current.nameOverrideConfirmed) {
          blocker = 'The file name does not match this faculty member. Choose the right one, or confirm if the file name has a typo.';
        }
        else if (!current.ownershipConfirmed) {
          const facultyName = facultyListRef.current.find(faculty => faculty._id === current.facultyId)?.name || current.facultyId;
          blocker = `Check the box to confirm this document belongs to ${facultyName}.`;
        }
        else if (current.fileBlocked) blocker = current.error;
        else if (duplicateInBatch(itemsRef.current, current)) blocker = DUPLICATE_IN_BATCH;
        else if (current.ocr !== 'done' || !current.data) blocker = 'Wait for this PDF to finish reading, or retry it before batch submission.';
        else if (current.identity === 'checking') blocker = 'Wait for the faculty account check to finish.';
        else if (current.identity === 'mismatch') blocker = 'Choose the correct faculty account or remove this PDF.';
        else if ((facultyCounts.get(current.facultyId) || 0) > 1) blocker = 'More than one PDF is assigned to this faculty member. Submit only one at a time to avoid replacing one schedule with another.';

        if (blocker) {
          patch(current.id, { batchCheck: { status: 'blocked', message: blocker } });
          continue;
        }

        const source = current.reviewDraft || {
          parsed: current.data!,
          classes: current.data!.classes,
          hours: current.data!.consultationHours,
          identity: current.ownershipConfirmed,
          effDate: current.data!.metadata.effectivityDate || '',
        };
        const snapshot: ImportDraftSnapshot = {
          parsed: source.parsed,
          classes: source.classes,
          hours: source.hours,
          identity: source.identity,
          effDate: source.effDate,
        };
        patch(current.id, { batchCheck: { status: 'checking', snapshot } });

        try {
          const res = await authFetch(`${API}/api/schedule-import/validate`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              facultyId: current.facultyId,
              classes: snapshot.classes,
              consultationHours: snapshot.hours,
              metadata: snapshot.parsed.metadata,
              workload: snapshot.parsed.workload,
              identityConfirmed: snapshot.identity,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (generation !== generationRef.current) return;
          if (!res.ok) {
            patch(current.id, { batchCheck: { status: 'failed', message: 'The server could not check this schedule. Try again or review it individually.', snapshot } });
            continue;
          }
          if (typeof data.ok !== 'boolean' || !Array.isArray(data.errors) || !Array.isArray(data.warnings)) {
            patch(current.id, { batchCheck: { status: 'failed', message: 'The server returned an incomplete check. Try again or review this file individually.', snapshot } });
            continue;
          }

          const report = data as ImportReport;
          if (!report.ok) {
            patch(current.id, { batchCheck: { status: 'blocked', report, snapshot } });
            continue;
          }
          const date = snapshot.effDate;
          const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
          if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
            patch(current.id, { batchCheck: { status: 'blocked', message: 'Set a valid effectivity date in Review before batch submission.', report, snapshot } });
            continue;
          }
          if (!report.scheduleFingerprint) {
            patch(current.id, { batchCheck: { status: 'failed', message: 'The server did not provide a schedule check fingerprint. Check this file again.', report, snapshot } });
            continue;
          }
          patch(current.id, { batchCheck: { status: 'ready', report, snapshot } });
        } catch {
          if (generation === generationRef.current) {
            patch(current.id, { batchCheck: { status: 'failed', message: 'Could not reach the server to check this schedule.', snapshot } });
          }
        }
      }

      if (generation === generationRef.current) {
        const ready = itemsRef.current.filter(item => item.importState === 'pending'
          && item.batchCheck?.status === 'ready' && (!item.alreadyImported || item.importAgain)).length;
        const blocked = itemsRef.current.filter(item => item.importState === 'pending' && item.batchCheck?.status !== 'ready').length;
        toast({
          title: ready ? 'Check finished' : 'No files are ready to submit',
          description: `${ready} file(s) ready to submit${blocked ? `; ${blocked} need review` : ''}. Files with yellow warnings can still be submitted.`,
          status: ready ? 'success' : 'warning',
          duration: 6000,
          isClosable: true,
        });
      }
    } finally {
      if (generation === generationRef.current) {
        setBulkChecking(false);
        bulkOperationRef.current = false;
      }
    }
  };

  const submitBulk = async () => {
    if (kind !== 'bulk' || bulkChecking || bulkSubmitting || bulkOperationRef.current) return;
    const generation = generationRef.current;
    const ready = itemsRef.current.filter(item => item.importState === 'pending'
      && (!needsNameConfirmation(item.file.name, item.facultyId, facultyListRef.current) || item.nameOverrideConfirmed)
      && item.batchCheck?.status === 'ready' && (!item.alreadyImported || item.importAgain)
      && item.batchCheck.snapshot && item.batchCheck.report);
    if (!ready.length) return;

    setBulkSubmitting(true);
    bulkOperationRef.current = true;
    let submitted = 0;
    let failed = 0;
    try {
      for (const item of ready) {
        if (generation !== generationRef.current) return;
        const current = itemsRef.current.find(file => file.id === item.id);
        const batchCheck = current?.batchCheck;
        const snapshot = batchCheck?.snapshot;
        const report = batchCheck?.report;
        if (!current || !snapshot || !report || current.importState !== 'pending') continue;

        patch(current.id, { batchCheck: { ...batchCheck, status: 'submitting' } });
        try {
          const res = await authFetch(`${API}/api/schedule-import/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              facultyId: current.facultyId,
              classes: snapshot.classes,
              consultationHours: snapshot.hours,
              metadata: snapshot.parsed.metadata,
              workload: snapshot.parsed.workload,
              identityConfirmed: snapshot.identity,
              effectivityDate: snapshot.effDate,
              scheduleFingerprint: report.scheduleFingerprint,
              fileHash: current.fileHash,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (generation !== generationRef.current) return;
          if (!res.ok || (data.status !== 'ACTIVE' && data.status !== 'SCHEDULED')) {
            const errors = Array.isArray(data.errors) ? data.errors as ImportIssue[] : report.errors;
            patch(current.id, {
              batchCheck: {
                status: 'submitFailed',
                message: fileRefusal(data) || friendlyError(responseError(res, data.error), 'The schedule was not submitted. Review it and check again.', APPLY_STATUSES),
                report: { ...report, ok: false, errors },
                snapshot,
              },
            });
            failed += 1;
            continue;
          }

          const status: ImportOutcome['status'] = data.status;
          patch(current.id, {
            importState: status === 'ACTIVE' ? 'imported' : 'scheduled',
            reviewDraft: undefined,
            batchCheck: undefined,
          });
          callbacksRef.current.onDone?.(status);
          if (status === 'ACTIVE') callbacksRef.current.onApplied?.();
          submitted += 1;
        } catch {
          if (generation !== generationRef.current) return;
          patch(current.id, {
            batchCheck: { status: 'submitFailed', message: 'Could not reach the server. Review this file and try again.', report, snapshot },
          });
          failed += 1;
        }
      }

      if (generation === generationRef.current) {
        toast({
          title: failed ? 'Batch submission finished with issues' : 'Batch submission complete',
          description: `${submitted} submitted${failed ? `; ${failed} need attention` : ''}. Each schedule is saved separately, so a failed file does not undo successful ones.`,
          status: failed ? 'warning' : 'success',
          duration: 7000,
          isClosable: true,
        });
      }
    } finally {
      if (generation === generationRef.current) {
        setBulkSubmitting(false);
        bulkOperationRef.current = false;
      }
    }
  };

  const openReview = (id: string) => {
    invalidateBulkChecks();
    const item = itemsRef.current.find(i => i.id === id);
    if (!item || !item.data || !item.facultyId) return;
    const draft = item.reviewDraft;
    setFacultyId(item.facultyId);
    setFacultyName(facultyListRef.current.find(f => f._id === item.facultyId)?.name || '');
    setParsed(draft?.parsed || item.data);
    setClasses(draft?.classes || item.data.classes);
    setHours(draft?.hours || item.data.consultationHours);
    setReport(null);
    setIdentityState(draft?.identity ?? item.ownershipConfirmed);
    setFileHash(item.fileHash);
    setEffDateState(draft ? draft.effDate : item.data.metadata.effectivityDate || '');
    setOutcome(null);
    setReviewId(id);
  };
  const backToList = () => {
    if (kind !== 'bulk' || !reviewId || !parsed) return;
    invalidateBulkChecks();
    patch(reviewId, {
      reviewDraft: { parsed, classes, hours, identity, effDate },
      ownershipConfirmed: identity,
      importState: 'pending',
    });
    setReport(null);
    setOutcome(null);
    setReviewId(null);
  };
  const closeReview = () => {
    if (reviewId) patch(reviewId, { reviewDraft: undefined });
    resetDraft();
    setReviewId(null);
  };

  // ── beforeunload warning while there is unsaved work ──
  const hasWork = active && (kind === 'bulk'
    ? files.some(i => i.importState === 'pending')
    : outcome === null && (parsed !== null || classes.length > 0 || hours.length > 0 || reading || busy));
  useEffect(() => {
    if (!hasWork) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasWork]);

  // Clear a running import when a dashboard signs out.
  useEffect(() => {
    const onLogout = () => { clear(); };
    window.addEventListener('ccis-logout', onLogout);
    return () => window.removeEventListener('ccis-logout', onLogout);
  }, [clear]);

  const value = useMemo(() => ({
    state: {
      active, kind, mode, facultyId, facultyName, facultyList, minimized, pendingOpen,
      parsed, classes, hours, report, busy, reading, nextId, outcome, effDate, scheduleSetId, scheduleSetName, newScheduleName, applied, identity, uploadError, confirming,
      files, problems, skipped, reviewId, fileHash, bulkChecking, bulkSubmitting,
    },
    actions: {
      begin, minimize, restore, clear,
      uploadPdf, loadFile, check, confirm,
      editClass, editHour, addClass, addHour, removeRow,
      notifyApplied,
      setIdentity, setFileOwnership, setEffDate, setNewScheduleName, resetDraft,
      setReviewId,
      openReview, backToList, closeReview,
      addFiles, assignFaculty, setFileImportAgain, retryFile, removeFile, resetBulk,
      prepareBulkSubmit, submitBulk,
    },
  }), [active, kind, mode, facultyId, facultyName, facultyList, minimized, pendingOpen, parsed, classes, hours, report, busy, reading, nextId, outcome, fileHash, effDate, scheduleSetId, scheduleSetName, newScheduleName, applied, identity, uploadError, confirming, files, problems, skipped, reviewId, bulkChecking, bulkSubmitting, begin, minimize, restore, clear, uploadPdf, loadFile, check, confirm, editClass, editHour, addClass, addHour, removeRow, notifyApplied, setIdentity, setFileOwnership, setEffDate, setNewScheduleName, resetDraft, setReviewId, openReview, backToList, closeReview, addFiles, assignFaculty, setFileImportAgain, retryFile, removeFile, resetBulk, prepareBulkSubmit, submitBulk]);

  return (
    <ImportSessionContext.Provider value={value}>{children}</ImportSessionContext.Provider>
  );
}
