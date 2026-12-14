import { useEffect, useState } from 'react';
import {
  Alert, AlertIcon, Badge, Box, Button, Checkbox, HStack, Input, Modal, ModalBody, ModalCloseButton, ModalContent,
  ModalHeader, ModalOverlay, Select, Spinner, Table, TableContainer, Tbody, Td, Text, Th, Thead, Tr, VStack, useColorModeValue, useToast,
} from '@chakra-ui/react';
import ConfirmAction from './ConfirmAction';
import type { ConfirmConfig } from './ConfirmAction';
import ScheduleDraftCalendar from './ScheduleDraftCalendar';
import { authFetch } from './authFetch';
import { friendlyError, responseError } from '../utils/friendlyError';
import { useImportSession } from '../context/ImportSessionContextCore';
import { fileNameShowsName } from '../utils/facultyMatch';
import ScheduleChangeList from './ScheduleChangeList';
import { changeSummary, effectiveDate, effectiveText } from '../utils/scheduleChanges';
import type { TabsInfo } from '../utils/scheduleTabs';
import {
  blockingIssueMessage, detailsNote, IMPORT_BLOCKING_ACTION, IMPORT_CHECK_LINE, pagesNote, pendingRequestsNote, skippedText,
} from '../utils/scheduleImportMessages';

const API = import.meta.env.VITE_API_URL;

// Faculty Schedule PDF Importer (phases 4-6): upload the scanned PDF, REVIEW and CHECK the draft, then CONFIRM it. Only the final confirm
// (after an "Are you sure?") changes anything: it replaces the class schedule and official consultation hours, or stages them for a future
// effectivity date. The server checks everything again; the previous schedule is kept in the import history and can be undone. Used from three places: Admin > Class Schedules, Admin > Provision Account
// and Faculty > Master Schedule. Admins can also load a draft JSON written by ocr/schedule_ocr.py (fallback while OCR hosting is undecided).
// Doc 4 (option A): "Which schedule?" picks the schedule tab the import fills. Only that tab is replaced, on the
// effectivity date; which schedule is active never changes (Set active / Alternate weekly are in Edit Schedule).

interface HistoryItem { id: string; status: string; effectivityDate: string; term: string; academicYear: string; confirmedAt: string; failureReason: string; classBlocks: number; consultationBlocks: number; scheduleName?: string | null }
interface TabChoice { _id: string; name: string }
interface TabList { sets: TabChoice[]; inUse: string[]; today: { setId: string }; alternate: TabsInfo['alternate'] }

interface Props { facultyId: string; facultyName: string; mode: 'admin' | 'faculty'; isOpen: boolean }

export default function SchedulePdfImporter({ facultyId, facultyName, mode, isOpen }: Props) {
  const { state, actions } = useImportSession();
  const toast = useToast();
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const { parsed, classes, hours, identity, report, busy, reading, uploadError, fileHash, effDate, outcome, confirming } = state;
  const bulkFile = state.reviewId ? state.files.find(file => file.id === state.reviewId) : undefined;
  const bulkOwnershipRequired = state.kind === 'bulk' && bulkFile?.identity === 'unreadable' && !identity;
  const [confirmCfg, setConfirmCfg] = useState<ConfirmConfig | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [tabs, setTabs] = useState<TabList | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const skipped = parsed?.skipped || [];
  const details = parsed ? detailsNote(parsed.metadata, parsed.warnings) : '';
  const unreadPages = pagesNote(parsed?.warnings || []);
  const pendingRequests = pendingRequestsNote(report?.warnings || [], classes);
  const single = state.kind === 'single';
  const chosen = tabs?.sets.find(s => s._id === state.scheduleSetId) || null;
  const chosenInUse = Boolean(chosen && tabs?.inUse.includes(chosen._id));
  const inUseNames = tabs ? tabs.sets.filter(s => tabs.inUse.includes(s._id)).map(s => s.name).join(' and ') : '';

  // The person's schedule tabs for "Which schedule?" (single import only; the bulk import fills the schedule in use on
  // each effectivity date). The first choice is the schedule in use today.

  // "Effective from" (comment 4): the effectivity date, or today when that date has passed (the import is applied right away).
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const dateChosen = /^\d{4}-\d{2}-\d{2}$/.test(effDate);
  const startsOn = effDate > today ? effDate : today;
  const scheduleTabs = single && chosen ? tabs : null; // the bulk import fills the schedule in use on the date
  const effective = dateChosen
    ? effectiveText({ date: effectiveDate(scheduleTabs, chosen?._id || '', startsOn), today, from: startsOn, name: chosen?.name || '' })
    : '';
  const { setScheduleSetId } = actions;
  const hasDraft = Boolean(parsed);
  useEffect(() => {
    if (!isOpen || !single || !hasDraft || !facultyId) return;
    let cancelled = false;
    authFetch(`${API}/api/faculty/schedule-sets?facultyId=${encodeURIComponent(facultyId)}`)
      .then(r => r.json().then(d => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!cancelled && ok && Array.isArray(d.sets)) setTabs(d); })
      .catch(() => { /* the import still works without a choice: the server uses the schedule in use */ });
    return () => { cancelled = true; };
  }, [isOpen, single, hasDraft, facultyId]);
  useEffect(() => {
    if (tabs && !tabs.sets.some(s => s._id === state.scheduleSetId)) setScheduleSetId(tabs.today.setId || tabs.sets[0]?._id || '');
  }, [tabs, state.scheduleSetId, setScheduleSetId]);

  const reset = actions.resetDraft;
  const close = actions.minimize;

  // Step 1a: upload the scanned PDF; the server reads it with OCR and sends back editable rows
  const uploadPdf = actions.uploadPdf;
  // A faculty member or Dean importing a file whose name does not show their name is asked first (owner decision, Dec 12, 2026).
  // It never blocks: an honest scan may be called scan0001.pdf. The printed name is still checked after the PDF is read.
  const pickPdf = (file: File | undefined) => {
    if (!file || mode !== 'faculty' || fileNameShowsName(file.name, facultyName)) { uploadPdf(file); return; }
    setConfirmCfg({
      title: 'Is this your schedule?',
      body: <>The file name <b>{file.name}</b> does not show your name ({facultyName}). Import it only if it is your own schedule.</>,
      confirmLabel: 'Yes, it is mine', cancelLabel: 'Choose another file', run: () => uploadPdf(file),
    });
  };
  const loadFile = actions.loadFile;
  const check = actions.check;
  const confirm = actions.confirm;
  const askConfirm = () => {
    const future = dateChosen && effDate > today;
    const summary = <Text mt={3}><b>What changed:</b> {changeSummary(report?.changes || [])}<br /><b>Effective from:</b> {effective}</Text>;
    setConfirmCfg({
      title: future ? 'Start this schedule on a later date?' : 'Replace the current schedule?',
      body: future
        ? <>The new schedule for <b>{facultyName}</b>{chosen ? <> goes into <b>{chosen.name}</b></> : ' starts'} on <b>{effDate}</b>. Until then the current schedule stays. It is checked again on that day.{summary}</>
        : <>This replaces all of <b>{facultyName}</b>'s classes and official consultation hours{chosen ? <> in <b>{chosen.name}</b></> : ''} with the {classes.length} class(es) and {hours.length} consultation block(s) shown here. The old schedule is kept in the import history and can be undone. Appointments are not changed.{chosen && !chosenInUse ? <> {chosen.name} is on standby, so students keep seeing {inUseNames || 'the active schedule'}.</> : ''}{summary}</>,
      confirmLabel: future ? 'Schedule it' : 'Replace schedule', run: confirm,
    });
  };
  const loadHistory = async () => {
    try {
      const res = await authFetch(`${API}/api/schedule-import/history/${encodeURIComponent(facultyId)}`);
      const data = await res.json();
      setHistory(res.ok ? data : []);
      if (!res.ok) toast({ title: 'Could not load the history', description: friendlyError(responseError(res, data.error), 'Please try again.'), status: 'error', duration: 4000 });
    } catch { toast({ title: 'Could not reach the server', status: 'error', duration: 4000 }); }
  };
  const act = async (id: string, what: 'rollback' | 'cancel') => {
    try {
      const res = await authFetch(`${API}/api/schedule-import/${id}/${what}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ title: what === 'rollback' ? 'Could not undo' : 'Could not cancel', description: friendlyError(responseError(res, data.error), 'Please try again.'), status: 'error', duration: 7000, isClosable: true }); return; }
      toast({ title: what === 'rollback' ? 'Previous schedule restored' : 'Scheduled import cancelled', status: 'success', duration: 3000 });
      if (what === 'rollback') actions.notifyApplied();
      loadHistory();
    } catch { toast({ title: 'Could not reach the server', status: 'error', duration: 4000 }); }
  };
  const askAct = (it: HistoryItem, what: 'rollback' | 'cancel') => setConfirmCfg({
    title: what === 'rollback' ? 'Undo this import?' : 'Cancel this scheduled import?',
    body: what === 'rollback' ? <>The schedule that this import replaced goes back. This only works if nothing changed the schedule since.</> : <>It will not be applied on {it.effectivityDate}.</>,
    confirmLabel: what === 'rollback' ? 'Undo import' : 'Cancel import', run: () => act(it.id, what),
  });

  const discard = () => setConfirmCfg({
    title: state.kind === 'bulk' ? 'Cancel this schedule review?' : 'Discard this schedule import?',
    body: state.kind === 'bulk'
      ? <>The edits and check results for this PDF will be discarded. The rest of the bulk import will remain.</>
      : <>The PDF, your edits and the check results will be cleared.</>,
    confirmLabel: state.kind === 'bulk' ? 'Cancel review' : 'Discard import',
    run: state.kind === 'bulk' ? actions.closeReview : actions.clear,
  });
  return (
    <Modal isOpen={isOpen} onClose={close} size="6xl" scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent>
        <ModalHeader>{mode === 'faculty' ? 'Import your schedule PDF' : `Import schedule PDF: ${facultyName}`}</ModalHeader>
        <ModalCloseButton />
        <ModalBody pb={6}>
          {outcome ? (
            <VStack align="stretch" spacing={3}>
              <Alert status="success" borderRadius="md"><AlertIcon />
                <Text fontSize="sm">{outcome.status === 'ACTIVE'
                  ? <><b>Schedule applied.</b> {facultyName}'s class schedule and official consultation hours{outcome.scheduleName ? ` in ${outcome.scheduleName}` : ''} were replaced{outcome.counts ? ` (${outcome.counts.classes} class(es), ${outcome.counts.hours} consultation block(s))` : ''}. The previous schedule is in the import history.</>
                  : <><b>Import scheduled.</b> It will be applied{outcome.scheduleName ? ` to ${outcome.scheduleName}` : ''} on {outcome.effectivityDate} after one more check. The current schedule stays until then.</>}</Text>
              </Alert>
              <HStack justify="flex-end"><Button colorScheme="blue" onClick={state.kind === 'bulk' ? actions.closeReview : actions.clear}>Done</Button></HStack>
            </VStack>
          ) : !parsed ? (
            <VStack align="stretch" spacing={3}>
              <Alert status="info" borderRadius="md"><AlertIcon />
                <Text fontSize="sm">Upload the scanned Faculty Individual Load form (PDF, up to 4.5 MB). It is read automatically, then you correct and check it here. Nothing is saved or changed yet.</Text>
              </Alert>
              <Input type="file" accept="application/pdf,.pdf" pt={1} isDisabled={reading} onChange={e => { pickPdf(e.target.files?.[0]); e.target.value = ''; }} aria-label="Schedule PDF" />
              {reading && <HStack><Spinner size="sm" /><Text fontSize="sm" color={muted}>Reading the PDF. This can take up to a minute.</Text></HStack>}
              {uploadError && (
                <Alert status="error" borderRadius="md" role="alert">
                  <AlertIcon />
                  <VStack align="start" spacing={0}>
                    <Text fontSize="sm" fontWeight="700">The PDF was not read.</Text>
                    <Text fontSize="sm">{uploadError}</Text>
                  </VStack>
                </Alert>
              )}
              {mode === 'admin' && (
                <Box borderTopWidth="1px" pt={3}>
                  <Text fontSize="xs" color={muted} mb={1}>Admin only: load a draft file (JSON) written by the OCR program instead.</Text>
                  <Input type="file" accept="application/json,.json" size="sm" pt={1} onChange={e => loadFile(e.target.files?.[0])} aria-label="Schedule draft file" />
                </Box>
              )}
              <Box borderTopWidth="1px" pt={3}>
                <Button size="xs" variant="ghost" onClick={loadHistory}>{history ? 'Refresh import history' : 'Show import history'}</Button>
                {history && (history.length === 0 ? <Text fontSize="xs" color={muted} mt={1}>No imports yet for {facultyName}.</Text> : (
                  <TableContainer mt={1}><Table size="sm"><Thead><Tr><Th>Status</Th><Th>Effective</Th><Th>Schedule</Th><Th>Term</Th><Th>Blocks</Th><Th /></Tr></Thead>
                    <Tbody>{history.map(h => (
                      <Tr key={h.id}>
                        <Td><Badge colorScheme={h.status === 'ACTIVE' ? 'green' : h.status === 'SCHEDULED' ? 'blue' : h.status === 'FAILED' ? 'red' : 'gray'}>{h.status.replace('_', ' ')}</Badge>{h.failureReason && <Text fontSize="xs" color={muted} whiteSpace="normal">{h.failureReason}</Text>}</Td>
                        <Td>{h.effectivityDate}</Td><Td>{h.scheduleName || '—'}</Td><Td>{[h.term, h.academicYear].filter(Boolean).join(' ')}</Td><Td>{h.classBlocks} classes, {h.consultationBlocks} consult</Td>
                        <Td>{h.status === 'ACTIVE' && <Button size="xs" variant="outline" onClick={() => askAct(h, 'rollback')}>Undo</Button>}{h.status === 'SCHEDULED' && <Button size="xs" variant="outline" onClick={() => askAct(h, 'cancel')}>Cancel</Button>}</Td>
                      </Tr>))}</Tbody></Table></TableContainer>
                ))}
              </Box>
            </VStack>
          ) : (
            <VStack align="stretch" spacing={5}>
              {state.kind === 'bulk' && (
                <Button variant="link" alignSelf="flex-start" px={0} onClick={actions.backToList}>
                  {'< Back to list'}
                </Button>
              )}
              <Box fontSize="sm" color={muted}>
                {[parsed.metadata.term, parsed.metadata.academicYear && `AY ${parsed.metadata.academicYear}`, parsed.metadata.effectivityDate && `effective ${parsed.metadata.effectivityDate}`].filter(Boolean).join(' · ') || 'The term, academic year and effectivity date were not read from the PDF.'}
              </Box>
              {/* Yellow says one thing only: check the words and the times (owner, Dec 15, 2026). Other news has its own line. */}
              <Alert status="warning" borderRadius="md" py={2}><AlertIcon /><Text fontSize="sm">{IMPORT_CHECK_LINE}</Text></Alert>
              {unreadPages && <Alert status="info" borderRadius="md" py={2}><AlertIcon /><Text fontSize="sm">{unreadPages}</Text></Alert>}
              {skipped.length > 0 && (
                <Box fontSize="sm">
                  <HStack spacing={2}>
                    <Text>{skippedText(skipped.length)}</Text>
                    <Button size="sm" variant="link" colorScheme="blue" aria-expanded={showSkipped} onClick={() => setShowSkipped(v => !v)}>{showSkipped ? 'Hide' : 'Show'}</Button>
                  </HStack>
                  {showSkipped && (
                    <Box mt={1} color={muted}>
                      <Box as="ul" pl={5}>{skipped.map((entry, index) => <li key={index}>{entry}</li>)}</Box>
                      <Text mt={1}>If one of these is a class, click its time on the calendar to add it.</Text>
                    </Box>
                  )}
                </Box>
              )}

              <ScheduleDraftCalendar />

              <Box borderWidth="1px" borderRadius="md" p={3}>
                {report?.identity?.status === 'mismatch' ? (
                  <VStack align="start" spacing={0}>
                    <Text fontSize="sm" color="red.500" fontWeight={700}>{IMPORT_BLOCKING_ACTION}</Text>
                    <Text fontSize="sm">This document does not match the selected faculty account. Choose the correct account or a different PDF.</Text>
                  </VStack>
                ) : report?.identity?.status === 'match' || bulkFile?.identity === 'match' ? (
                  <Text fontSize="sm" color="green.500" fontWeight={600}>The document matches the selected faculty account.</Text>
                ) : state.kind === 'bulk' ? (
                  <Text fontSize="sm" color={identity ? 'green.500' : 'orange.500'} fontWeight={600}>
                    {identity
                      ? `Ownership confirmed for ${facultyName} in the bulk list.`
                      : `Go back to the list and check that this document belongs to ${facultyName}.`}
                  </Text>
                ) : (
                  <Checkbox isChecked={identity} onChange={e => actions.setIdentity(e.target.checked)}>
                    {mode === 'faculty' ? 'This document belongs to me' : <>This document belongs to <b>{facultyName}</b></>}
                  </Checkbox>
                )}
              </Box>

              {single && tabs && (
                <HStack borderWidth="1px" borderRadius="md" p={3} spacing={3} align="end" wrap="wrap">
                  <Box>
                    <Text fontSize="sm" fontWeight={600} mb={1}>Which schedule?</Text>
                    <Select size="sm" maxW="240px" value={state.scheduleSetId} onChange={e => setScheduleSetId(e.target.value)} aria-label="Which schedule?">
                      {tabs.sets.map(s => <option key={s._id} value={s._id}>{s.name}{tabs.inUse.includes(s._id) ? ' (in use)' : ''}</option>)}
                    </Select>
                  </Box>
                  <Text fontSize="xs" color={muted} flex="1" minW="220px">
                    The import fills only this schedule; your other schedules are not changed, and which schedule is active does not change.
                    {chosen && (chosenInUse ? ' Students see this schedule, so it is checked against upcoming appointments.' : ` ${chosen.name} is on standby: students keep seeing ${inUseNames || 'the active schedule'}. Set it active in Edit Schedule when it should be used.`)}
                  </Text>
                </HStack>
              )}

              {report && (
                <VStack align="stretch" spacing={2}>
                  {report.ok
                    ? <Alert status="success" borderRadius="md"><AlertIcon /><Text fontSize="sm"><b>Ready to confirm.</b> Nothing has been changed yet: set the effectivity date and press Confirm.</Text></Alert>
                    : <Alert status="error" borderRadius="md"><AlertIcon /><VStack align="start" spacing={0}><Text fontSize="sm" fontWeight="700">{IMPORT_BLOCKING_ACTION}</Text><Text fontSize="sm">{report.errors.length} issue(s) need to be fixed before confirming.</Text></VStack></Alert>}
                  {report.errors.filter(issue => !issue.ref).map((issue, index) => (
                    <Alert key={index} status="error" variant="left-accent" py={2}>
                      <AlertIcon />
                      <VStack align="start" spacing={0}>
                        <Text fontSize="sm" fontWeight="700">{IMPORT_BLOCKING_ACTION}</Text>
                        <Text fontSize="sm">{blockingIssueMessage(issue)}</Text>
                      </VStack>
                    </Alert>
                  ))}
                  {pendingRequests && <Alert status="info" borderRadius="md" py={2}><AlertIcon /><Text fontSize="sm">{pendingRequests}</Text></Alert>}
                </VStack>
              )}

              {report?.changes ? (
                <Box borderWidth="1px" borderRadius="md" p={3} role="group" aria-label="What changed">
                  <Text fontWeight={700} mb={2}>What changed{chosen && single ? ` in ${chosen.name}` : ''}</Text>
                  <ScheduleChangeList changes={report.changes} effective={effective || 'the effectivity date you choose before you confirm'}
                    emptyText="Nothing changed: this PDF has the same classes and consultation hours as the current schedule." />
                  {dateChosen && effDate < today && <Text fontSize="xs" color={muted}>The effectivity date, {effDate}, has passed, so the schedule takes effect when you confirm it.</Text>}
                </Box>
              ) : (
                <Text fontSize="sm" color={muted}>Select Check schedule to see what this import changes.</Text>
              )}

              {report?.ok && (
                <HStack borderWidth="1px" borderRadius="md" p={3} spacing={3} align="end" wrap="wrap">
                  <Box>
                    <Text fontSize="sm" fontWeight={600} mb={1}>Effectivity date</Text>
                    <Input type="date" size="sm" value={effDate} onChange={e => actions.setEffDate(e.target.value)} aria-label="Effectivity date" maxW="190px" />
                  </Box>
                  <Text fontSize="xs" color={muted} flex="1" minW="220px">Today or earlier: applied right away. A later date: kept until that day, then checked again and applied.{details && <Text as="span" display="block" mt={1}>{details}</Text>}</Text>
                  <Button colorScheme="green" onClick={askConfirm} isDisabled={!effDate} isLoading={confirming}>Confirm schedule</Button>
                </HStack>
              )}

              <HStack justify="space-between" wrap="wrap">
                <HStack wrap="wrap">
                  {state.kind === 'bulk' && <Button variant="ghost" onClick={actions.backToList}>Back to list</Button>}
                  <Button variant="ghost" onClick={discard}>Cancel / Discard</Button>
                  <Button variant="ghost" onClick={close}>Minimize</Button>
                  {state.kind === 'single' && <Button variant="ghost" onClick={reset} title={fileHash ? `File fingerprint ${fileHash.slice(0, 12)}` : undefined}>Choose another file</Button>}
                </HStack>
                <Button colorScheme="blue" onClick={check} isLoading={busy} isDisabled={bulkOwnershipRequired}>Check schedule</Button>
              </HStack>
            </VStack>
          )}
        </ModalBody>
      </ModalContent>
      <ConfirmAction config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </Modal>
  );
}
