import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  Box, Button, Flex, FormControl, FormLabel, HStack, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter,
  ModalHeader, ModalOverlay, Select, Text, useColorModeValue, useToast,
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { visibleDays, DAY_SHORT, DAY_LONG } from '../utils/daySettings';
import { friendlyError, responseError } from '../utils/friendlyError';
import { coveredToast } from '../utils/classOverPending';
import { findClashes, moveInterval, resizeInterval } from '../utils/calendarMath';

// The admin's class schedule editor: an empty weekly grid with a line every 30 minutes (7:00 AM to 7:00 PM,
// Monday to Friday, plus Saturday / Sunday when needed). Click an empty spot to add a class, click a class to change or delete it.
// Drag a class to move it (to another time or day) or drag its bottom edge to change its length; it snaps to 30 minutes.
// Every save goes to the server, which checks the times (30-minute steps, no overlap with another class, no clash
// with an approved consultation) and answers with a plain message when it refuses.

interface ClassBlock { _id: string; subject: string; room: string; dayOfWeek: number; startTime: string; endTime: string }
interface Draft { id: string | null; subject: string; room: string; day: number; start: number; end: number }

const FIRST = 7 * 60;      // 7:00 AM
const LAST = 19 * 60;      // 7:00 PM
const STEP = 30;
const ROW_PX = 24;         // height of one 30-minute row
// The columns come from utils/daySettings.ts: Monday to Friday always, Saturday / Sunday only when needed (see below).
const ROWS = (LAST - FIRST) / STEP;

const toMin = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const toHHMM = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const clock = (min: number): string => `${((Math.floor(min / 60) + 11) % 12) + 1}:${String(min % 60).padStart(2, '0')} ${Math.floor(min / 60) >= 12 ? 'PM' : 'AM'}`;
const range = (from: number, to: number): number[] => Array.from({ length: Math.floor((to - from) / STEP) + 1 }, (_, i) => from + i * STEP);

interface Props {
  facultyId: string;
  facultyName: string;
}

export default function ClassGridEditor({ facultyId, facultyName }: Props) {
  const toast = useToast();
  const border = useColorModeValue('#dde3ec', '#1e3048');
  const muted = useColorModeValue('#6b7fa0', '#7a93b0');
  const text = useColorModeValue('#0f2240', '#e8f0fe');
  const classBg = useColorModeValue('#cbd5e1', '#334155');
  const classFg = useColorModeValue('#0f2240', '#ffffff');
  const [blocks, setBlocks] = useState<ClassBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showWeekend, setShowWeekend] = useState(false); // display preference: reveal empty Saturday / Sunday columns
  // Monday to Friday, plus Saturday / Sunday when this faculty has a class that day or "Show weekend" is on. A weekend column
  // that holds a class is always shown. Each column carries its stored day (Sunday is 0).
  const DAY_VALUES = visibleDays({ classDays: blocks.map(b => b.dayOfWeek), showWeekend });
  const DAYS = DAY_VALUES.map(d => DAY_SHORT[d]);
  const DAY_NAMES = DAY_VALUES.map(d => DAY_LONG[d]);
  const weekendHasClass = blocks.some(b => b.dayOfWeek === 0 || b.dayOfWeek === 6);

  // ---- Drag to move / resize ----------------------------------------------------------------------------------
  // A press that moves less than DRAG_PX is a click (opens the editor). Touch screens keep click-to-edit only, so that
  // scrolling still works. The server stays the judge: a refused move snaps back and shows its message.
  const DRAG_PX = 4;
  interface DragState { id: string; mode: 'move' | 'resize'; x: number; y: number; colWidth: number; colIndex: number; moved: boolean; preview: { dayOfWeek: number; startTime: string; endTime: string } | null; clash: boolean }
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [dragNote, setDragNote] = useState('');

  const asInterval = (b: ClassBlock) => ({ id: b._id, dayOfWeek: b.dayOfWeek, startTime: b.startTime, endTime: b.endTime });

  const startDrag = (e: ReactPointerEvent<HTMLElement>, b: ClassBlock, mode: 'move' | 'resize', colIndex: number) => {
    if (e.pointerType === 'touch' || e.button !== 0 || saving) return;
    const column = (e.currentTarget.closest('[data-grid-column]') as HTMLElement | null);
    const colWidth = column ? column.getBoundingClientRect().width : 92;
    e.stopPropagation();
    setDragNote('');
    setDrag({ id: b._id, mode, x: e.clientX, y: e.clientY, colWidth, colIndex, moved: false, preview: null, clash: false });
  };

  const previewFor = useCallback((d: DragState, clientX: number, clientY: number) => {
    const b = blocks.find(x => x._id === d.id);
    if (!b) return null;
    const dy = clientY - d.y;
    const deltaMinutes = Math.round(dy / ROW_PX) * STEP;
    if (d.mode === 'resize') return resizeInterval(asInterval(b), 'end', toMin(b.endTime) + deltaMinutes);
    const deltaCols = Math.round((clientX - d.x) / d.colWidth);
    const targetIndex = Math.min(DAY_VALUES.length - 1, Math.max(0, d.colIndex + deltaCols));
    const moved = moveInterval(asInterval(b), deltaMinutes, 0);
    return moved ? { ...moved, dayOfWeek: DAY_VALUES[targetIndex] } : null;
  }, [blocks, DAY_VALUES]);

  const commitMove = useCallback(async (id: string, placement: { dayOfWeek: number; startTime: string; endTime: string }) => {
    const original = blocks.find(x => x._id === id);
    if (!original) return;
    setBlocks(list => list.map(x => (x._id === id ? { ...x, ...placement } : x))); // show it at once
    setSaving(true);
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/schedule/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facultyId, subject: original.subject, room: original.room, dayOfWeek: placement.dayOfWeek, startTime: placement.startTime, endTime: placement.endTime }),
      });
      const data = await res.json();
      if (!res.ok) throw responseError(res, data.error || 'Could not save the class. Please try again.');
      toast({ title: 'Class moved', description: 'This class changes every week.', status: 'success', duration: 2500 });
      const covered = coveredToast(data); // Doc 5 F6: Pending requests this class now covers
      if (covered) toast({ ...covered, status: 'warning', duration: 12000, isClosable: true });
    } catch (e) {
      setBlocks(list => list.map(x => (x._id === id ? original : x))); // snap back
      toast({ title: 'Not saved', description: friendlyError(e, 'Could not save the class. Please try again.'), status: 'error', duration: 7000 });
    }
    setSaving(false);
  }, [blocks, facultyId, toast]);

  useEffect(() => {
    dragRef.current = drag; // the window listeners below read the latest drag through this (set here, not while rendering)
    if (!drag) return;
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.abs(ev.clientX - d.x) > DRAG_PX || Math.abs(ev.clientY - d.y) > DRAG_PX;
      if (!moved) return;
      const preview = previewFor(d, ev.clientX, ev.clientY);
      const clash = !!preview && findClashes({ id: d.id, ...preview }, blocks.map(asInterval)).length > 0;
      setDrag({ ...d, moved: true, preview, clash });
    };
    const onUp = (ev: PointerEvent) => {
      const d = dragRef.current;
      setDrag(null);
      if (!d || !d.moved) return;
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      const preview = previewFor(d, ev.clientX, ev.clientY);
      const original = blocks.find(x => x._id === d.id);
      if (!preview || !original) return;
      if (preview.dayOfWeek === original.dayOfWeek && preview.startTime === original.startTime && preview.endTime === original.endTime) return;
      if (findClashes({ id: d.id, ...preview }, blocks.map(asInterval)).length) {
        setDragNote('That time overlaps another class, so nothing was changed.');
        return;
      }
      void commitMove(d.id, preview);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setDrag(null); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('keydown', onKey); };
  }, [drag, blocks, previewFor, commitMove]);

  const fetchBlocks = useCallback(async (): Promise<ClassBlock[]> => {
    const res = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/my-schedule/${facultyId}`);
    const data = await res.json();
    if (!res.ok) throw responseError(res, data.error || 'Could not load the schedule. Please try again.');
    return Array.isArray(data) ? data : [];
  }, [facultyId]);
  const loadFailed = useCallback((e: unknown) => {
    toast({ title: 'Could not load the schedule', description: friendlyError(e, 'Could not load the schedule. Please try again.'), status: 'error' });
  }, [toast]);

  // Reload after a save or delete (called from event handlers).
  const load = useCallback(async () => {
    setLoading(true);
    try { setBlocks(await fetchBlocks()); } catch (e) { loadFailed(e); }
    setLoading(false);
  }, [fetchBlocks, loadFailed]);

  // First load. loading starts true; the component is remounted for another faculty member (keyed by id).
  useEffect(() => {
    let cancelled = false;
    fetchBlocks()
      .then(list => { if (!cancelled) setBlocks(list); })
      .catch(e => { if (!cancelled) loadFailed(e); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [fetchBlocks, loadFailed]);

  const openNew = (day: number, start: number) => {
    setConfirmDelete(false);
    setDraft({ id: null, subject: '', room: '', day, start, end: Math.min(start + 60, LAST) });
  };
  const openEdit = (b: ClassBlock) => {
    setConfirmDelete(false);
    setDraft({ id: b._id, subject: b.subject, room: b.room, day: b.dayOfWeek, start: toMin(b.startTime), end: toMin(b.endTime) });
  };

  const onColumnClick = (day: number, e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) return; // the release of a drag must not open "Add class"
    const rect = e.currentTarget.getBoundingClientRect();
    const row = Math.min(ROWS - 1, Math.max(0, Math.floor((e.clientY - rect.top) / ROW_PX)));
    openNew(day, FIRST + row * STEP);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const body = JSON.stringify({ facultyId, subject: draft.subject, room: draft.room, dayOfWeek: draft.day, startTime: toHHMM(draft.start), endTime: toHHMM(draft.end) });
      const res = await authFetch(
        `${import.meta.env.VITE_API_URL}/api/faculty/schedule${draft.id ? `/${draft.id}` : '/add'}`,
        { method: draft.id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body },
      );
      const data = await res.json();
      if (!res.ok) throw responseError(res, data.error || 'Could not save the class. Please try again.');
      toast({ title: draft.id ? 'Class updated' : 'Class added', status: 'success', duration: 2500 });
      const covered = coveredToast(data); // Doc 5 F6: Pending requests this class now covers
      if (covered) toast({ ...covered, status: 'warning', duration: 12000, isClosable: true });
      setDraft(null);
      await load();
    } catch (e) {
      toast({ title: 'Not saved', description: friendlyError(e, 'Could not save the class. Please try again.'), status: 'error', duration: 7000 });
    }
    setSaving(false);
  };

  const remove = async () => {
    if (!draft || !draft.id) return;
    setSaving(true);
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/schedule/${draft.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw responseError(res, data.error || 'Could not remove the class. Please try again.');
      toast({ title: 'Class removed', status: 'success', duration: 2500 });
      setDraft(null);
      await load();
    } catch (e) {
      toast({ title: 'Not removed', description: friendlyError(e, 'Could not remove the class. Please try again.'), status: 'error' });
    }
    setSaving(false);
  };

  const set = (patch: Partial<Draft>) => setDraft(d => (d ? { ...d, ...patch } : d));
  const rowLabels = Array.from({ length: ROWS }, (_, i) => FIRST + i * STEP);

  return (
    <Box>
      <Flex justify="space-between" align="center" mb={3} gap={3} wrap="wrap">
        <Box>
          <Text fontWeight="700" color={text}>{facultyName}</Text>
          <Text fontSize="xs" color={muted}>Click an empty spot to add a class. Click a class to change or delete it. Drag a class to move it, or drag its bottom edge to change the length (changes every week).</Text>
          {dragNote && <Text fontSize="xs" color="red.500" role="alert">{dragNote}</Text>}
        </Box>
        <HStack spacing={2}>
          <Button size="sm" variant={showWeekend ? 'solid' : 'outline'} colorScheme="blue" aria-pressed={showWeekend}
            title={weekendHasClass ? 'A weekend column that has classes is always shown' : 'Show empty Saturday and Sunday columns, to add a weekend class'}
            onClick={() => setShowWeekend(v => !v)}>Show weekend</Button>
          <Button size="sm" colorScheme="blue" onClick={() => openNew(1, 8 * 60)}>Add class</Button>
        </HStack>
      </Flex>

      <Box overflowX="auto" opacity={loading ? 0.6 : 1}>
        <Flex minW={`${58 + DAYS.length * 92}px`} borderWidth="1px" borderColor={border} borderRadius="md" overflow="hidden">
          <Box w="58px" flexShrink={0} borderRightWidth="1px" borderColor={border}>
            <Box h="28px" />
            {rowLabels.map(min => (
              <Text key={min} h={`${ROW_PX}px`} fontSize="10px" color={muted} textAlign="right" pr={1} lineHeight={`${ROW_PX}px`}>
                {clock(min)}
              </Text>
            ))}
          </Box>
          {DAYS.map((day, i) => (
            <Box key={day} flex="1" minW="0" borderRightWidth={i < DAYS.length - 1 ? '1px' : 0} borderColor={border}>
              <Text h="28px" lineHeight="28px" textAlign="center" fontSize="xs" fontWeight="700" color={text} borderBottomWidth="1px" borderColor={border}>{day}</Text>
              <Box data-grid-column position="relative" h={`${ROWS * ROW_PX}px`} cursor="cell" onClick={(e) => onColumnClick(DAY_VALUES[i], e)} aria-label={`${day} column`}>
                {rowLabels.map((min, r) => (
                  <Box key={min} position="absolute" left={0} right={0} top={`${r * ROW_PX}px`} borderTopWidth={r ? '1px' : 0}
                    borderTopStyle={min % 60 === 0 ? 'solid' : 'dashed'} borderColor={border} opacity={min % 60 === 0 ? 0.9 : 0.5} pointerEvents="none" />
                ))}
                {blocks.map(b => (drag && drag.moved && drag.preview && drag.id === b._id ? { ...b, ...drag.preview } : b)).filter(b => b.dayOfWeek === DAY_VALUES[i]).map(b => {
                  const top = ((toMin(b.startTime) - FIRST) / STEP) * ROW_PX;
                  const height = Math.max(ROW_PX - 2, ((toMin(b.endTime) - toMin(b.startTime)) / STEP) * ROW_PX - 2);
                  const dragging = !!drag && drag.moved && drag.id === b._id;
                  return (
                    <Box
                      as="button" key={b._id} position="absolute" left="2px" right="2px" top={`${top + 1}px`} h={`${height}px`}
                      bg={dragging && drag?.clash ? 'red.200' : classBg} color={dragging && drag?.clash ? 'red.900' : classFg} borderRadius="sm" px={1} py="1px" overflow="hidden" textAlign="left"
                      cursor={dragging ? 'grabbing' : 'grab'} opacity={dragging ? 0.85 : 1} zIndex={dragging ? 2 : 1} style={{ userSelect: 'none' }}
                      _hover={{ boxShadow: '0 0 0 2px #2563eb' }}
                      onPointerDown={(e: ReactPointerEvent<HTMLElement>) => startDrag(e, b, 'move', i)}
                      onClick={(e: ReactMouseEvent) => { e.stopPropagation(); if (suppressClick.current) return; openEdit(b); }}
                      title={`${b.subject} · ${b.room} · ${clock(toMin(b.startTime))} to ${clock(toMin(b.endTime))}`}
                      aria-label={`${b.subject}, ${DAYS[i]} ${clock(toMin(b.startTime))} to ${clock(toMin(b.endTime))}. Edit`}
                    >
                      <Text fontSize="10px" fontWeight="700" lineHeight="1.2" noOfLines={2}>{b.subject}</Text>
                      {height > 34 && <Text fontSize="9px" lineHeight="1.1">{b.room}</Text>}
                      <Box position="absolute" left={0} right={0} bottom={0} h="6px" cursor="ns-resize" bg="blackAlpha.200"
                        title="Drag to change the length" aria-hidden="true"
                        onPointerDown={(e: ReactPointerEvent<HTMLElement>) => startDrag(e, b, 'resize', i)} />
                    </Box>
                  );
                })}
              </Box>
            </Box>
          ))}
        </Flex>
      </Box>
      {!loading && blocks.length === 0 && <Text fontSize="xs" color={muted} mt={2}>No classes yet. Faculty can still be booked in vacant hours (Mon to Fri, 8 AM to 5 PM).</Text>}

      <Modal isOpen={!!draft} onClose={() => { if (!saving) setDraft(null); }} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>{draft?.id ? 'Change class' : 'Add class'}</ModalHeader>
          <ModalCloseButton isDisabled={saving} />
          {draft && (
            <>
              <ModalBody>
                <FormControl isRequired mb={3}>
                  <FormLabel>Subject</FormLabel>
                  <Input value={draft.subject} maxLength={100} onChange={e => set({ subject: e.target.value })} placeholder="e.g. LIS 6 (BLIS 2-A)" />
                </FormControl>
                <FormControl isRequired mb={3}>
                  <FormLabel>Room</FormLabel>
                  <Input value={draft.room} maxLength={60} onChange={e => set({ room: e.target.value })} placeholder="e.g. ICT 309" />
                </FormControl>
                <FormControl mb={3}>
                  <FormLabel>Day</FormLabel>
                  <Select value={draft.day} onChange={e => set({ day: Number(e.target.value) })}>
                    {DAYS.map((d, i) => <option key={d} value={DAY_VALUES[i]}>{DAY_NAMES[i]}</option>)}
                  </Select>
                </FormControl>
                <HStack align="flex-start">
                  <FormControl>
                    <FormLabel>Start</FormLabel>
                    <Select value={draft.start} onChange={e => { const s = Number(e.target.value); set({ start: s, end: draft.end <= s ? Math.min(s + 60, LAST) : draft.end }); }}>
                      {range(FIRST, LAST - STEP).map(m => <option key={m} value={m}>{clock(m)}</option>)}
                    </Select>
                  </FormControl>
                  <FormControl>
                    <FormLabel>End</FormLabel>
                    <Select value={draft.end} onChange={e => set({ end: Number(e.target.value) })}>
                      {range(draft.start + STEP, LAST).map(m => <option key={m} value={m}>{clock(m)}</option>)}
                    </Select>
                  </FormControl>
                </HStack>
              </ModalBody>
              <ModalFooter>
                {draft.id && (
                  <Button mr="auto" variant="outline" colorScheme="red" onClick={() => (confirmDelete ? remove() : setConfirmDelete(true))} isDisabled={saving}>
                    {confirmDelete ? 'Click again to delete' : 'Delete class'}
                  </Button>
                )}
                <Button variant="ghost" mr={3} onClick={() => setDraft(null)} isDisabled={saving}>Cancel</Button>
                <Button colorScheme="blue" onClick={save} isLoading={saving} isDisabled={!draft.subject.trim() || !draft.room.trim()}>Save</Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </Box>
  );
}
