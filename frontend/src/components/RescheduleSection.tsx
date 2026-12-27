import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Alert, AlertIcon, Box, Button, FormControl, FormHelperText, FormLabel, HStack, Modal, ModalBody, ModalCloseButton, ModalContent,
  ModalFooter, ModalHeader, ModalOverlay, Select, Spinner, Text, Textarea, VStack, useColorModeValue, useToast,
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { formatDate, formatTimeRange } from './dateUtils';
import { friendlyError, responseError } from '../utils/friendlyError';
import { TERMS } from '../utils/terms';
import { byDate, rescheduleView, timeKey, timeLabel } from '../utils/rescheduleView';
import type { MoveTime, RescheduleApt } from '../utils/rescheduleView';

// CCIS Sync 17 (owner, Dec 27 2026): in the details panel of an approved consultation appointment, the faculty member or
// Dean offers a new time ("Reschedule"); the student answers ("Accept new time" / "Decline"), and after declining chooses
// another time or cancels. The server checks every step (backend/routes/reschedule.js).

const API = import.meta.env.VITE_API_URL;
const REASON_MAX = 300;

async function send(path: string, body?: object): Promise<{ ok: boolean; error: string }> {
  try {
    const res = await authFetch(`${API}/api/faculty/appointment/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    if (res.ok) return { ok: true, error: '' };
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: friendlyError(responseError(res, data.error || 'Please try again.'), 'Please try again.') };
  } catch (error) {
    return { ok: false, error: friendlyError(error, 'Please try again.') };
  }
}

// The open times from the server, as one list grouped by date. Loaded when the dialog opens.
function useMoveTimes(aptId: string, isOpen: boolean) {
  const [state, setState] = useState<{ id: string; times: MoveTime[]; error: string } | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    authFetch(`${API}/api/faculty/appointment/${aptId}/reschedule/times`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.ok) return { id: aptId, times: (data.times || []) as MoveTime[], error: '' };
        return { id: aptId, times: [], error: friendlyError(responseError(res, data.error || 'Could not load the times.'), 'Could not load the times.') };
      })
      .catch((error) => ({ id: aptId, times: [], error: friendlyError(error, 'Could not load the times.') }))
      .then((r) => { if (!cancelled) setState(r); });
    return () => { cancelled = true; };
  }, [aptId, isOpen]);
  return state && state.id === aptId ? state : null;
}

function TimePicker({ id, label, times, value, onChange, help }: { id: string; label: string; times: MoveTime[]; value: string; onChange: (v: string) => void; help: string }) {
  return (
    <FormControl isRequired>
      <FormLabel htmlFor={id} fontSize="sm">{label}</FormLabel>
      <Select id={id} placeholder="Select a time" value={value} onChange={(e) => onChange(e.target.value)}>
        {byDate(times).map((g) => (
          <optgroup key={g.date} label={formatDate(g.date)}>
            {g.times.map((t) => <option key={timeKey(t)} value={timeKey(t)}>{timeLabel(t)}</option>)}
          </optgroup>
        ))}
      </Select>
      <FormHelperText fontSize="xs">{help}</FormHelperText>
    </FormControl>
  );
}

const pickOf = (times: MoveTime[], key: string) => times.find((t) => timeKey(t) === key) || null;

// Faculty member or Dean: "Reschedule".
function OfferModal({ apt, isOpen, onClose, onDone }: { apt: RescheduleApt; isOpen: boolean; onClose: () => void; onDone: () => void }) {
  const loaded = useMoveTimes(apt._id, isOpen);
  const [key, setKey] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const pick = loaded ? pickOf(loaded.times, key) : null;

  const submit = async () => {
    if (!pick) return;
    setSaving(true); setError('');
    const r = await send(`${apt._id}/reschedule`, { date: pick.date, time: pick.time, reason: reason.trim() });
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    toast({ status: 'success', title: TERMS.newTimeOffered, description: 'The student is asked to accept or decline.', duration: 5000, isClosable: true });
    onDone();
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!saving) onClose(); }} isCentered scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent mx={3}>
        <ModalHeader>{TERMS.reschedule}</ModalHeader>
        <ModalCloseButton isDisabled={saving} />
        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Text fontSize="sm">
              The student is asked to accept or decline the new time. Until they answer, the {TERMS.appointment} stays on {formatDate(apt.date)}, {formatTimeRange(apt.time, apt.duration)}.
            </Text>
            {!loaded && <Box textAlign="center" py={4}><Spinner size="sm" /></Box>}
            {loaded && loaded.error && <Alert status="error" borderRadius="md" fontSize="sm"><AlertIcon />{loaded.error}</Alert>}
            {loaded && !loaded.error && (loaded.times.length
              ? <TimePicker id="reschedule-time" label="New time" times={loaded.times} value={key} onChange={setKey}
                  help="Open times in the next 4 weeks that fit the whole consultation: your consultation hours, added hours and vacant time." />
              : <Text fontSize="sm">There is no open time in the next 4 weeks that fits this consultation.</Text>)}
            <FormControl isRequired>
              <FormLabel htmlFor="reschedule-reason" fontSize="sm">Reason</FormLabel>
              <Textarea id="reschedule-reason" value={reason} maxLength={REASON_MAX} onChange={(e) => setReason(e.target.value)} rows={3} />
              <FormHelperText fontSize="xs">The student sees this reason.</FormHelperText>
            </FormControl>
            {error && <Alert status="error" borderRadius="md" fontSize="sm"><AlertIcon />{error}</Alert>}
          </VStack>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" mr={3} onClick={onClose} isDisabled={saving}>Close</Button>
          <Button colorScheme="blue" onClick={submit} isLoading={saving} isDisabled={!pick || !reason.trim()}>{TERMS.reschedule}</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// Student, after declining: "Choose another time" or "Cancel the consultation".
function ChooseModal({ apt, isOpen, onClose, onDone }: { apt: RescheduleApt; isOpen: boolean; onClose: () => void; onDone: () => void }) {
  const loaded = useMoveTimes(apt._id, isOpen);
  const [key, setKey] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const pick = loaded ? pickOf(loaded.times, key) : null;

  const run = async (path: string, body: object | undefined, title: string) => {
    setSaving(true); setError('');
    const r = await send(`${apt._id}/reschedule/${path}`, body);
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    toast({ status: 'success', title, duration: 5000, isClosable: true });
    onDone();
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!saving) onClose(); }} isCentered scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent mx={3}>
        <ModalHeader>{TERMS.chooseAnotherTime}</ModalHeader>
        <ModalCloseButton isDisabled={saving} />
        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Text fontSize="sm">
              You declined the new time offered. Your {TERMS.appointment} stays on {formatDate(apt.date)}, {formatTimeRange(apt.time, apt.duration)} until you choose another time or cancel it.
            </Text>
            {!confirmCancel && (
              <>
                {!loaded && <Box textAlign="center" py={4}><Spinner size="sm" /></Box>}
                {loaded && loaded.error && <Alert status="error" borderRadius="md" fontSize="sm"><AlertIcon />{loaded.error}</Alert>}
                {loaded && !loaded.error && (loaded.times.length
                  ? <TimePicker id="choose-time" label="Another time" times={loaded.times} value={key} onChange={setKey}
                      help={`Open times in the faculty member's ${TERMS.hours} in the next 4 weeks. Your ${TERMS.appointment} moves at once and stays approved.`} />
                  : <Text fontSize="sm">There is no open time in the next 4 weeks. You can keep the current time or cancel the consultation.</Text>)}
              </>
            )}
            {confirmCancel && (
              <Alert status="warning" borderRadius="md" fontSize="sm" alignItems="flex-start">
                <AlertIcon />
                <Text>This closes the {TERMS.appointment} as "Offer declined". It is not counted against you or the faculty member.</Text>
              </Alert>
            )}
            {error && <Alert status="error" borderRadius="md" fontSize="sm"><AlertIcon />{error}</Alert>}
          </VStack>
        </ModalBody>
        <ModalFooter>
          {confirmCancel ? (
            <HStack spacing={3}>
              <Button variant="ghost" onClick={() => setConfirmCancel(false)} isDisabled={saving}>Back</Button>
              <Button colorScheme="red" isLoading={saving} onClick={() => run('cancel', undefined, 'Consultation appointment cancelled')}>{TERMS.cancelConsultation}</Button>
            </HStack>
          ) : (
            <HStack spacing={3} flexWrap="wrap" justify="flex-end">
              <Button variant="outline" colorScheme="red" onClick={() => setConfirmCancel(true)} isDisabled={saving}>{TERMS.cancelConsultation}</Button>
              <Button colorScheme="blue" isLoading={saving} isDisabled={!pick}
                onClick={() => pick && run('choose', { date: pick.date, time: pick.time }, 'Consultation appointment moved')}>{TERMS.chooseAnotherTime}</Button>
            </HStack>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default function RescheduleSection({ apt, onChanged }: { apt: RescheduleApt; onChanged: () => void }) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const boxBg = useColorModeValue('blue.50', 'whiteAlpha.100');
  const boxBorder = useColorModeValue('blue.200', 'whiteAlpha.300');
  const toast = useToast();
  const [offerOpen, setOfferOpen] = useState(false);
  const [chooseOpen, setChooseOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'accept' | 'decline'>('');
  const [error, setError] = useState('');
  const viewer = { id: localStorage.getItem('userId') || '', role: localStorage.getItem('userRole') || '' };
  const view = rescheduleView(apt, viewer);
  const done = () => { setOfferOpen(false); setChooseOpen(false); onChanged(); };

  const answer = async (path: 'accept' | 'decline') => {
    setBusy(path); setError('');
    const r = await send(`${apt._id}/reschedule/${path}`);
    setBusy('');
    if (!r.ok) { setError(r.error); return; }
    if (path === 'accept') { toast({ status: 'success', title: 'New time accepted', duration: 5000, isClosable: true }); onChanged(); }
    else { onChanged(); setChooseOpen(true); }
  };

  if (view.kind === 'none' && !chooseOpen) return null;
  const box = (children: ReactNode) => (
    <Box borderWidth="1px" borderColor={boxBorder} bg={boxBg} borderRadius="md" p={3}>{children}</Box>
  );

  return (
    <Box>
      {view.kind === 'canOffer' && (
        <VStack align="stretch" spacing={2}>
          {view.declined && <Text fontSize="xs" color={muted}>The student declined the new time offered. It stays at this time until the student chooses another time or cancels.</Text>}
          <Button size="sm" variant="outline" colorScheme="blue" alignSelf="flex-start" onClick={() => setOfferOpen(true)}>{TERMS.reschedule}</Button>
        </VStack>
      )}
      {view.kind === 'waiting' && box(
        <>
          <Text fontSize="sm" fontWeight="700">{TERMS.newTimeOffered}: {view.offered}</Text>
          <Text fontSize="xs" color={muted} mt={1}>Waiting for the student to accept or decline by {view.by}. If there is no answer by then, the {TERMS.appointment} keeps this time.</Text>
        </>,
      )}
      {view.kind === 'answer' && box(
        <>
          <Text fontSize="sm" fontWeight="700">{TERMS.newTimeOffered}: {view.offered}</Text>
          {view.reason && <Text fontSize="sm" mt={1} overflowWrap="anywhere">Reason: {view.reason}</Text>}
          <Text fontSize="xs" color={muted} mt={1}>Please accept or decline by {view.by}. If you do not answer, your {TERMS.appointment} keeps its current time.</Text>
          <HStack spacing={2} mt={3} flexWrap="wrap">
            <Button size="sm" colorScheme="blue" isLoading={busy === 'accept'} isDisabled={!!busy} onClick={() => answer('accept')}>{TERMS.acceptNewTime}</Button>
            <Button size="sm" variant="outline" isLoading={busy === 'decline'} isDisabled={!!busy} onClick={() => answer('decline')}>{TERMS.declineOffer}</Button>
          </HStack>
        </>,
      )}
      {view.kind === 'choose' && box(
        <>
          <Text fontSize="sm">You declined the new time offered. Choose another time or cancel the consultation.</Text>
          <Button size="sm" colorScheme="blue" mt={2} onClick={() => setChooseOpen(true)}>{TERMS.chooseAnotherTime}</Button>
        </>,
      )}
      {error && <Alert status="error" borderRadius="md" fontSize="sm" mt={2}><AlertIcon />{error}</Alert>}
      {offerOpen && <OfferModal apt={apt} isOpen onClose={() => setOfferOpen(false)} onDone={done} />}
      {chooseOpen && <ChooseModal apt={apt} isOpen onClose={() => setChooseOpen(false)} onDone={done} />}
    </Box>
  );
}
