import { useEffect, useState } from 'react';
import {
  Box, Button, HStack, IconButton, Modal, ModalBody, ModalCloseButton, ModalContent, ModalHeader, ModalOverlay, Text,
  useColorModeValue,
} from '@chakra-ui/react';
import { ChevronLeftIcon, ChevronRightIcon } from '@chakra-ui/icons';
import { authFetch } from './authFetch';
import WeeklyCalendar from './WeeklyCalendar';
import type { Booking } from './WeeklyCalendar';
import { visibleDays, columnOfDay, canSeeWeekend } from '../utils/daySettings';

const API = import.meta.env.VITE_API_URL;
const bookingsUrl = (facultyId: string) => `${API}/api/faculty/schedule-bookings/${facultyId}`;

// "YYYY-MM-DD" for today in Philippine time, and date maths on plain ISO dates (no time zone surprises)
const manilaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mondayOf = (iso: string) => { const dow = new Date(`${iso}T00:00:00Z`).getUTCDay(); return addDays(iso, dow === 0 ? -6 : 1 - dow); };
const rangeLabel = (monday: string, lastOffset: number) => {
  const f = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${f(monday)} – ${f(addDays(monday, lastOffset))}`;
};
const stamp = (value: string) => new Date(value).toLocaleString(undefined, { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { timeZone: 'Asia/Manila', dateStyle: 'medium' });

interface Block { dayOfWeek: number; startTime: string; endTime: string; subject?: string; room?: string }
type Rows = { classes: Block[]; official: Block[]; added: Block[] };
// GET /api/history/schedule-week (backend utils/scheduleSnapshotStore.js scheduleForWeek)
interface WeekInfo {
  source: 'snapshot' | 'live';
  approximate: boolean;
  recordedAt: string | null;
  firstRecordedAt: string | null;
  tabName: string | null;
  tabDeleted: boolean;
  week: { mode: string; weekSet: 'A' | 'B' | null };
}

interface Props {
  faculty: { _id: string; name?: string } | null;
  isOpen: boolean;
  onClose: () => void;
  /** A day of the week to open on (default: this week). */
  initialWeek?: string;
  /** Label of the button that returns to initialWeek, e.g. "Week of the change". */
  initialWeekLabel?: string;
  /** Show the schedule as it stood (schedule history). asOf: the moment of one change; without it, each week as it stood at its end. */
  history?: { asOf?: string };
  /** Show exactly these rows instead of loading a schedule (e.g. what one PDF import contained), with a note. */
  fixed?: Rows & { note: string };
  title?: string;
}

// One faculty member's schedule: classes, plus accepted ("Occupied") and "Completed" consultations for the week shown.
// Pending requests are not shown. Used by Student, Admin and History. Doc 3 Q3: the consultation hours (official and
// added) are shown to the faculty member themselves only, so this view leaves them out for everyone else; students
// still book every open hour in the booking calendar as usual.
export default function FacultyScheduleModal({ faculty, isOpen, onClose, initialWeek, initialWeekLabel, history, fixed, title }: Props) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const noteBg = useColorModeValue('blue.50', 'whiteAlpha.100');
  const warnBg = useColorModeValue('orange.50', 'whiteAlpha.100');
  const [data, setData] = useState<Rows>({ classes: [], official: [], added: [] });
  const [info, setInfo] = useState<WeekInfo | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  // Which request the shown rows belong to: loading and failure are derived from it (no setState at the start of the effect)
  const [loadedKey, setLoadedKey] = useState('');
  const [failedKey, setFailedKey] = useState('');
  const startWeek = mondayOf(initialWeek || manilaToday());
  const [weekStart, setWeekStart] = useState(startWeek);
  const id = faculty?._id;
  const isOwner = !!id && id === (localStorage.getItem('userId') || '');
  const asOf = history?.asOf || '';
  const historyMode = !!history;
  const fixedMode = !!fixed;
  const loadKey = `${id}|${weekStart}|${historyMode ? `h|${asOf}` : ''}|${isOwner ? 'o' : ''}`;
  const loading = !fixedMode && loadedKey !== loadKey;
  const failed = failedKey === loadKey;
  // Saturday / Sunday columns: staff viewers only (never students), and only when this faculty has a class that day.
  const allowWeekend = canSeeWeekend(localStorage.getItem('userRole'));
  const shown = fixed || data;
  const lastOffset = Math.max(...visibleDays({ classDays: shown.classes.map((c) => c.dayOfWeek), allowWeekend }).map(columnOfDay));

  // Back to the opening week each time the modal opens (adjusted while rendering, not in an effect)
  const openKey = isOpen && id ? `${id}|${startWeek}|${asOf}|${fixed ? fixed.note : ''}` : '';
  const [shownFor, setShownFor] = useState(openKey);
  if (openKey !== shownFor) {
    setShownFor(openKey);
    if (openKey) setWeekStart(startWeek);
  }

  // The weekly pattern of the week shown: with Alternate weekly on, another week may use another schedule (Doc 4),
  // so it is loaded again for each week (?date= is that week's Monday).
  useEffect(() => {
    if (!isOpen || !id || fixedMode) return;
    let cancelled = false;
    const key = loadKey;
    if (historyMode) {
      const q = new URLSearchParams({ facultyId: id, date: weekStart, ...(asOf ? { asOf } : {}) });
      authFetch(`${API}/api/history/schedule-week?${q}`)
        .then(async (r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((j) => {
          if (cancelled) return;
          setData({ classes: j.classes || [], official: j.official || [], added: j.added || [] });
          setInfo(j as WeekInfo);
          setLoadedKey(key);
        })
        .catch(() => {
          if (cancelled) return;
          setData({ classes: [], official: [], added: [] }); setInfo(null); setFailedKey(key); setLoadedKey(key);
        });
      return () => { cancelled = true; };
    }
    const base = `${API}/api/faculty`;
    const get = (path: string) => authFetch(`${base}/${path}`).then(r => r.json()).then(j => (Array.isArray(j) ? j : []));
    const none = () => Promise.resolve([]);
    const q = `?date=${weekStart}`;
    Promise.all([get(`my-schedule/${id}${q}`), isOwner ? get(`consultation-hours/${id}${q}`) : none(), isOwner ? get(`added-hours/of/${id}${q}`) : none()])
      .then(([classes, official, added]) => { if (!cancelled) { setData({ classes, official, added }); setLoadedKey(key); } })
      .catch(() => { if (!cancelled) { setData({ classes: [], official: [], added: [] }); setLoadedKey(key); } });
    return () => { cancelled = true; };
  }, [isOpen, id, isOwner, weekStart, historyMode, asOf, fixedMode, loadKey]);

  // Accepted and completed consultations of the shown week
  useEffect(() => {
    if (!isOpen || !id) return;
    let cancelled = false;
    authFetch(`${bookingsUrl(id)}?from=${weekStart}&to=${addDays(weekStart, 6)}`)
      .then(r => r.json())
      .then(j => { if (!cancelled) setBookings(Array.isArray(j) ? j : []); })
      .catch(() => { if (!cancelled) setBookings([]); });
    return () => { cancelled = true; };
  }, [isOpen, id, weekStart]);

  // What the calendar shows, in one sentence (history and fixed views only).
  const tab = info?.tabName ? ` Schedule in use: ${info.tabName}${info.week?.weekSet ? ` (Set ${info.week.weekSet} week)` : ''}${info.tabDeleted ? ', since deleted' : ''}.` : '';
  const banner = fixed ? { warn: false, text: fixed.note }
    : !historyMode ? null
      : failed ? { warn: true, text: 'The schedule for this week could not be loaded. Try again.' }
        : !info ? null
          : info.approximate ? {
            warn: true,
            text: `Approximate view: schedule edits made before ${info.firstRecordedAt ? day(info.firstRecordedAt) : 'schedule history was recorded'} were not saved, so this shows today's classes and hours for this week.${tab}`,
          }
            : info.source === 'snapshot' ? { warn: false, text: `As recorded on ${stamp(info.recordedAt as string)}.${tab}` }
              : { warn: false, text: `Current schedule.${tab}` };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="4xl" isCentered scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent>
        <ModalHeader>{title || `${faculty?.name}: Schedule`}</ModalHeader>
        <ModalCloseButton />
        <ModalBody pb={6}>
          <HStack mb={3} spacing={2} flexWrap="wrap">
            <IconButton aria-label="Previous week" icon={<ChevronLeftIcon boxSize={5} />} size="sm" variant="outline" onClick={() => setWeekStart(addDays(weekStart, -7))} />
            <Text fontWeight="600" fontSize="sm" minW="130px" textAlign="center" aria-live="polite">{rangeLabel(weekStart, lastOffset)}</Text>
            <IconButton aria-label="Next week" icon={<ChevronRightIcon boxSize={5} />} size="sm" variant="outline" onClick={() => setWeekStart(addDays(weekStart, 7))} />
            {initialWeek && weekStart !== startWeek && (
              <Button size="sm" variant="ghost" onClick={() => setWeekStart(startWeek)}>{initialWeekLabel || 'Back'}</Button>
            )}
            {!fixed && !asOf && weekStart !== mondayOf(manilaToday()) && (
              <Button size="sm" variant="ghost" onClick={() => setWeekStart(mondayOf(manilaToday()))}>This week</Button>
            )}
          </HStack>
          {banner && (
            <Box role={banner.warn ? 'alert' : 'status'} bg={banner.warn ? warnBg : noteBg} borderLeftWidth="3px"
              borderLeftColor={banner.warn ? 'orange.400' : 'blue.400'} px={3} py={2} mb={3} borderRadius="sm">
              <Text fontSize="sm">{banner.text}</Text>
            </Box>
          )}
          {loading ? <Text color={muted}>Loading schedule...</Text> : (
            <WeeklyCalendar classes={shown.classes} official={shown.official} added={shown.added} weekStart={weekStart} bookings={fixed ? [] : bookings} allowWeekend={allowWeekend} />
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
