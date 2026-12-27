import AppointmentDetailsDrawer from './AppointmentDetailsDrawer';
import FacultyScheduleModal from './FacultyScheduleModal';
import { EventChangeList } from './ScheduleChangeList';
import { eventChanges } from '../utils/scheduleChanges';
import ExportBar from './ExportBar';
import HistoryToolbar from './HistoryToolbar';
import SearchableSelect from './SearchableSelect';
import { useTermCalendar } from '../utils/useTermCalendar.ts';
import { useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import {
  Badge, Box, Button, ButtonGroup, Flex, Heading, HStack, Select, Spinner, Table, Tbody, Td, Text, Th, Thead, Tr, VStack,
  useColorModeValue,
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { formatDate, formatLength, formatTimeRange } from './dateUtils';
import { TERMS } from '../utils/terms';
import { statusColor, appointmentStatusLabel, statusFilterLabel } from './appointmentStatus';
import { periodRange, thisMonth } from '../utils/periods.ts';
import { fetchAllPages } from '../utils/fetchAllPages.ts';
import { historyTabs, statusWindow } from '../utils/historyTabs.ts';
import type { HistoryTab } from '../utils/historyTabs.ts';
import { ROLE_LABELS, rolePeriodText, roleTimeline } from '../utils/roleTimeline.ts';
import { countText } from '../utils/weekUtils.ts';
import { activeSide, hiddenSideNote, showSideSwitch, sideOfRole, SIDE_LABELS, SIDE_ORDER } from '../utils/consultationRoles.ts';
import type { ConsultationSide, SideCounts } from '../utils/consultationRoles.ts';
import MonthlyCountTable, { PrintedMonthlyCounts } from './MonthlyCountTable';
import type { MonthlyCounts } from '../utils/monthlyCounts.ts';

interface Consultation {
  _id: string;
  date: string;
  time: string;
  duration: number;
  status: string;
  reason: string;
  historyRole: 'STUDENT' | 'FACULTY';
  studentName?: string;
  studentId?: { name?: string } | string;
  facultyId?: { name?: string } | string;
  academicYear: string | null;
  term: string | null;
  casePresented?: string;
  interventionTaken?: string;
  remarks?: string;
  cancelReason?: string;
  autoRejected?: boolean;
  missReason?: string;
}

interface HistoryEvent {
  _id: string;
  eventType: string;
  actorRole: string;
  occurredAt: string;
  details: Record<string, unknown>;
  // Wording and grouping come from the backend (utils/eventDescription.js, utils/eventGroups.js).
  description: string;
  group: 'ACCOUNT' | 'SCHEDULE' | 'APPOINTMENT' | null;
  hasSnapshot: boolean; // the schedule right after this change was recorded (utils/scheduleSnapshot.js)
}

interface ImportBlock { dayOfWeek: number; startTime: string; endTime: string; subject?: string; room?: string }
type CalendarView = Omit<ComponentProps<typeof FacultyScheduleModal>, 'faculty' | 'isOpen' | 'onClose'>;

// One status or notice (backend utils/statusTimeline.js)
interface StatusRow {
  id: string;
  kind: 'STATUS' | 'NOTICE' | 'OLD';
  label: string;
  startAt: string;
  endAt: string | null;
  endedAt: string | null;
  state: 'UPCOMING' | 'NOW' | 'ENDED' | 'ENDED_EARLY' | 'CANCELLED';
  reason: string;
  makeUpInfo: string;
}

interface PersonalHistory {
  activatedAt: string | null;
  events: HistoryEvent[];
  statusLog?: StatusRow[];
  schedule: {
    imports: Array<{
      _id: string;
      status: string;
      effectivityDate: string;
      term: string;
      academicYear: string;
      createdAt: string;
      classes?: ImportBlock[];
      consultationHours?: ImportBlock[];
    }>;
  };
}

interface ConsultationResponse {
  appointments: Consultation[];
  page: number;
  limit: number;
  total: number;
  pages: number;
  statusCounts: Record<string, number>;
  purposes: string[]; // every Purpose in this person's history, for the filter
  sides?: SideCounts; // CCIS Sync 12: consultations as student and as employee over the whole history
  monthlyCounts?: MonthlyCounts; // CCIS Sync 13: per month for the period, side and Purpose (not the Status filter)
  hiddenSides?: ConsultationSide[]; // the Admin's view only: what this person no longer sees in their own History
}

const API = import.meta.env.VITE_API_URL;
const FRIENDLY_ERROR = 'Could not load history. Please try again.';
const PRINT_PAGE_LIMIT = 20; // 20 pages of 100 = 2000 consultations in one printout
// Which date of a record the period filters (docs/history-nav-plan.md section 3.2), said on screen.
const DATE_BASIS: Record<HistoryTab, string> = {
  consultations: 'Consultations are filtered by their scheduled date.',
  schedule: 'Changes are filtered by the day they were made; imports by their effective date.',
  status: 'Statuses and notices are filtered by the day they start.',
  account: 'Account events are filtered by the day they happened. The role timeline always shows the whole account.',
};
const TAB_LABELS: Record<HistoryTab, string> = { consultations: 'Consultations', schedule: 'Schedule', status: 'Status and notices', account: 'Account' };
const STATE_BADGES: Record<StatusRow['state'], { label: string; color: string }> = {
  UPCOMING: { label: 'Upcoming', color: 'purple' },
  NOW: { label: 'Now', color: 'green' },
  ENDED: { label: 'Ended', color: 'gray' },
  ENDED_EARLY: { label: 'Ended early', color: 'gray' },
  CANCELLED: { label: 'Cancelled', color: 'red' },
};
const KIND_LABELS: Record<StatusRow['kind'], string> = { STATUS: 'Status', NOTICE: 'Notice', OLD: 'Older record' };
const manilaDay = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(value));
const inRange = (day: string, from: string, to: string) => !!day && (!from || day >= from) && (!to || day <= to);

const displayDate = (date: string) => date ? formatDate(date) : 'Date unavailable';
const displayTimestamp = (value?: string | null) => value
  ? new Date(value).toLocaleString(undefined, { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
  : 'Date unavailable';
const appointmentPerson = (appointment: Consultation) => appointment.historyRole === 'STUDENT'
  ? (typeof appointment.facultyId === 'object' ? appointment.facultyId?.name : appointment.facultyId)
  : (typeof appointment.studentId === 'object' ? appointment.studentId?.name : appointment.studentName);

// A history line that opens the calendar (mouse, Enter or Space). The hint is screen-only.
function ClickRow({ children, label, onOpen }: { children: React.ReactNode; label: string; onOpen: () => void }) {
  const hover = useColorModeValue('gray.50', 'whiteAlpha.100');
  return (
    <Flex role="button" tabIndex={0} aria-label={label} onClick={onOpen} cursor="pointer" justify="space-between" align="center" gap={3}
      py={1} px={2} mx={-2} borderRadius="md" fontSize="sm" _hover={{ bg: hover }} _focusVisible={{ outline: '2px solid', outlineColor: 'blue.400' }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <Text>{children}</Text>
      <Text className="no-print" fontSize="xs" color="blue.500" flexShrink={0}>View calendar</Text>
    </Flex>
  );
}

function HistoryCard({ children }: { children: React.ReactNode }) {
  const bg = useColorModeValue('white', 'gray.800');
  const border = useColorModeValue('gray.200', 'whiteAlpha.300');
  return <Box borderWidth="1px" borderColor={border} borderRadius="lg" p={{ base: 3, md: 4 }} bg={bg}>{children}</Box>;
}

/** Whose history: the signed-in person (default), or one user opened by the Admin from System activity (Phase 3). */
export interface HistorySubject { _id: string; name: string; role: string }

interface Props {
  /** Admin only: show this user's history instead of your own. Consultation hours are left out (Doc 3). */
  subject?: HistorySubject;
  /** With subject: the "Back to System activity" button. */
  onBack?: () => void;
  /** Inside another page (the Admin's own account history): no page heading, padding or scrolling of its own. */
  embedded?: boolean;
}

// The tabs follow the role (utils/historyTabs.ts): the signed-in person's, or the subject's when the Admin opens one.
export default function HistoryPage({ subject, onBack, embedded = false }: Props) {
  const tabs = historyTabs(subject ? subject.role : localStorage.getItem('userRole') || '');
  const hasTab = (tab: HistoryTab) => tabs.includes(tab);
  const showScheduleHours = !subject; // Doc 3: consultation hours are the faculty member's own
  const historyBase = subject ? `${API}/api/history/users/${subject._id}` : `${API}/api/history/me`;
  const historyPath = subject ? `/api/history/users/${subject._id}` : '/api/history/me';
  const consultationsPath = subject ? `/api/history/users/${subject._id}/consultations` : '/api/history/consultations';
  const personName = subject ? subject.name : localStorage.getItem('userName') || '';
  const { calendar, failed: calendarFailed } = useTermCalendar();
  const [period, setPeriod] = useState(thisMonth);
  const [consultations, setConsultations] = useState<ConsultationResponse | null>(null);
  const [personalHistory, setPersonalHistory] = useState<PersonalHistory | null>(null);
  const [status, setStatus] = useState('');
  const [purpose, setPurpose] = useState('');
  // CCIS Sync 12: As employee | As student, starting on the current role; used only while the person has both sides.
  // Each side has its own Purpose list, so a switch clears the Purpose.
  const [chosenSide, setChosenSide] = useState<ConsultationSide>(() => sideOfRole(subject ? subject.role : localStorage.getItem('userRole') || ''));
  const [sideCounts, setSideCounts] = useState<SideCounts | null>(null);
  const side = activeSide(sideCounts, chosenSide);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [printRows, setPrintRows] = useState<{ items: Consultation[]; truncated: boolean }>({ items: [], truncated: false });
  const [activeTab, setActiveTab] = useState<HistoryTab>(tabs[0]);
  const muted = useColorModeValue('gray.600', 'gray.300');
  const heading = useColorModeValue('gray.800', 'gray.100');
  const rule = useColorModeValue('gray.100', 'whiteAlpha.200');
  const range = periodRange(period, calendar);
  const { from, to } = range;
  const waitingForSemesters = period.kind === 'semester' && !calendar.length;

  // The filters as query parameters: the same for the list, the CSV and the printout.
  const filterParams = (extra: Record<string, string> = {}) => {
    const params = new URLSearchParams(extra);
    if (status) params.set('status', status);
    if (purpose) params.set('purpose', purpose);
    if (side) params.set('side', side);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return params;
  };

  const loadsConsultations = hasTab('consultations');
  useEffect(() => {
    if (waitingForSemesters || !loadsConsultations) return;
    let active = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) params.set('status', status);
    if (purpose) params.set('purpose', purpose);
    if (side) params.set('side', side);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    let askAgain = false;
    authFetch(`${API}${consultationsPath}?${params}`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<ConsultationResponse>;
      })
      .then((consultationData) => {
        if (!active) return;
        // The counts cover the whole history. When they first show both sides, the list is asked for again with the side,
        // and this answer (every consultation) is not shown, so the count does not jump from 8 to 5.
        const counts = consultationData.sides;
        if (counts) setSideCounts((prev) => (prev && prev.STUDENT === counts.STUDENT && prev.FACULTY === counts.FACULTY ? prev : counts));
        askAgain = activeSide(counts, chosenSide) !== side;
        if (!askAgain) setConsultations(consultationData);
      })
      .catch(() => { if (active) setError(FRIENDLY_ERROR); })
      .finally(() => { if (active && !askAgain) setLoading(false); });
    return () => { active = false; };
  }, [status, purpose, side, chosenSide, from, to, page, waitingForSemesters, consultationsPath, loadsConsultations]);

  // Every role has the Account tab, so the personal history is always loaded.
  useEffect(() => {
    let active = true;
    authFetch(historyBase)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<PersonalHistory>;
      })
      .then((data) => { if (active) setPersonalHistory(data); })
      .catch(() => { if (active) setError(FRIENDLY_ERROR); });
    return () => { active = false; };
  }, [historyBase]);

  const statusCounts = consultations?.statusCounts || {};
  const currentRole = subject ? subject.role : localStorage.getItem('userRole') || '';
  // Click a consultation to see its details; faculty and Dean can also open their schedule as a read-only calendar.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  // The calendar dialog: this week (and earlier weeks as they stood), one change, or one import's contents.
  const [calendarView, setCalendarView] = useState<CalendarView | null>(null);
  const ownId = subject ? subject._id : localStorage.getItem('userId') || ''; // whose schedule the calendar shows
  const statusOptions = [...new Set([...Object.keys(statusCounts), 'PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'MISSED (STUDENT)', 'MISSED (FACULTY)', 'CANCELLED BY STUDENT', 'CANCELLED BY FACULTY', 'OFFER DECLINED'])].sort();
  // Statuses and notices are in the Schedule group too; they have their own tab (statusLog), so they are left out here.
  const allEvents = personalHistory?.events || [];
  const datedEvents = allEvents.filter((event) => inRange(manilaDay(event.occurredAt), from, to));
  const scheduleEvents = datedEvents.filter((event) =>
    event.group === 'SCHEDULE' && !event.eventType.startsWith('FACULTY_STATUS_') && !event.eventType.startsWith('NOTICE_'),
  );
  const statusRows = (personalHistory?.statusLog || []).filter((row) => inRange(manilaDay(row.startAt), from, to));
  const accountEvents = datedEvents.filter((event) => event.group === 'ACCOUNT');
  const imports = (personalHistory?.schedule.imports || []).filter((item) => inRange(item.effectivityDate, from, to));
  // The role timeline is the whole story of the account, so it ignores the period.
  const roleChanges = allEvents.filter((event) => event.group === 'ACCOUNT').filter((event) => event.eventType === 'ROLE_CHANGED');
  const roles = roleTimeline(currentRole, personalHistory?.activatedAt, roleChanges);

  // The printout lists every consultation that matches, not just the page on screen.
  const loadPrintRows = async () => {
    try {
      const result = await fetchAllPages<Consultation>(async (n) => {
        const response = await authFetch(`${API}${consultationsPath}?${filterParams({ page: String(n), limit: '100' })}`);
        if (!response.ok) throw new Error();
        const data = await response.json() as ConsultationResponse;
        return { items: data.appointments, pages: data.pages };
      }, PRINT_PAGE_LIMIT);
      setPrintRows(result);
      return true;
    } catch {
      setError('Could not prepare the printout. Please try again.');
      return false;
    }
  };

  const changePeriod = (next: typeof period) => { setPeriod(next); setPage(1); };
  const printHeading = (title: string, withFilters: boolean) => (
    <Box className="print-only" mb={3}>
      <Heading size="md" color="black">{title}</Heading>
      <Text fontSize="sm">{personName} · {range.label}{withFilters && side ? ` · ${SIDE_LABELS[side]}` : ''}{withFilters && status ? ` · ${status}` : ''}{withFilters && purpose ? ` · Purpose: ${purpose}` : ''}</Text>
      <Text fontSize="xs">Printed {new Date().toLocaleString(undefined, { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })}</Text>
    </Box>
  );

  const tabSummary: Record<HistoryTab, string> = {
    consultations: '',
    schedule: `${imports.length} imports · ${scheduleEvents.length} schedule changes`,
    status: `${statusRows.length} statuses and notices`,
    account: `${accountEvents.length} account events`,
  };
  const printTitle = (text: string) => (subject ? text : `My ${text.charAt(0).toLowerCase()}${text.slice(1)}`);

  return (
    <Box {...(embedded ? {} : { flex: '1', minH: 0, overflowY: 'auto' as const, p: { base: 3, md: 6 } })}>
      {embedded ? null : subject ? (
        <Box mb={4}>
          {onBack && <Button size="sm" variant="ghost" ml={-3} mb={1} className="no-print" onClick={onBack}>Back to System activity</Button>}
          <Flex align="center" gap={3} flexWrap="wrap">
            <Heading size="lg" color={heading}>{subject.name}</Heading>
            <Badge colorScheme="blue">{ROLE_LABELS[subject.role] || subject.role}</Badge>
          </Flex>
          <Text fontSize="sm" color={muted} mt={1}>Their history as recorded, read-only.{hasTab('schedule') ? ' Consultation hours are shown to the faculty member only.' : ''}</Text>
        </Box>
      ) : <Heading size="lg" color={heading} mb={4}>History</Heading>}
      {tabs.length > 1 && (
        <HStack mb={4} spacing={2} flexWrap="wrap" role="group" aria-label="History records">
          {tabs.map((tab) => (
            <Button key={tab} size="sm" variant={activeTab === tab ? 'solid' : 'outline'} colorScheme="blue" aria-pressed={activeTab === tab}
              onClick={() => setActiveTab(tab)}>{TAB_LABELS[tab]}</Button>
          ))}
        </HStack>
      )}
      {error && <Text role="alert" color="red.500" mb={3}>{error}</Text>}

      <Box mb={4} className="no-print">
        <HistoryCard>
          <HistoryToolbar period={period} onChange={changePeriod} calendar={calendar} calendarFailed={calendarFailed}
            dateBasis={DATE_BASIS[activeTab]} />
          <Flex mt={4} justify="space-between" align="end" gap={3} flexWrap="wrap">
            {activeTab === 'consultations' ? (
              <HStack spacing={3} align="end" flexWrap="wrap">
                {showSideSwitch(sideCounts) && (
                  <Box>
                    <Text fontSize="sm" mb={1}>Consultations</Text>
                    <ButtonGroup size="sm" isAttached variant="outline" colorScheme="blue" role="group" aria-label="Consultations as employee or as student">
                      {SIDE_ORDER.map((value) => (
                        <Button key={value} variant={chosenSide === value ? 'solid' : 'outline'} aria-pressed={chosenSide === value}
                          onClick={() => { setChosenSide(value); setPurpose(''); setPage(1); }}>{SIDE_LABELS[value]}</Button>
                      ))}
                    </ButtonGroup>
                  </Box>
                )}
                <Box minW="220px">
                  <Text fontSize="sm" mb={1}>Status</Text>
                  {/* Requests are the PENDING status; pick it here to see only open requests. */}
                  <Select size="sm" aria-label="Status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
                    <option value="">All statuses</option>
                    {statusOptions.map((value) => <option key={value} value={value}>{statusFilterLabel(value)}{value === 'PENDING' ? ' (requests)' : ''}</option>)}
                  </Select>
                </Box>
                <Box w="260px" maxW="100%">
                  <Text fontSize="sm" mb={1}>Purpose</Text>
                  <SearchableSelect size="sm" value={purpose} onChange={(value) => { setPurpose(value); setPage(1); }} placeholder="All Purposes"
                    ariaLabel={`Purpose: ${purpose || 'All Purposes'}`} options={(consultations?.purposes || []).map((value) => ({ value, label: value }))} />
                </Box>
                <Text fontSize="sm" color={muted} pb={1}>{countText(consultations?.total || 0, 'consultation')}</Text>
              </HStack>
            ) : (
              <Text fontSize="sm" color={muted}>{tabSummary[activeTab]}</Text>
            )}
            {activeTab === 'consultations'
              ? <ExportBar csvPath={`${consultationsPath}/export.csv?${filterParams()}`} fileBase={subject ? 'user-consultation-history' : 'consultation-history'} beforePrint={loadPrintRows} />
              : <ExportBar csvPath={`${historyPath}/export.csv?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`} fileBase={subject ? 'user-history' : 'my-history'} />}
          </Flex>
        </HistoryCard>
      </Box>

      {activeTab === 'consultations' && (
        <Box id="printable-report" className="print-only">
          {printHeading('Consultation history', true)}
          {printRows.truncated && <Text fontSize="sm" mb={2}>Only the first {printRows.items.length} consultations are printed. Download the CSV for the full list.</Text>}
          {printRows.items.length ? (
            <Table size="sm">
              <Thead><Tr><Th>{TERMS.consultationDate}</Th><Th>Time</Th><Th>With</Th><Th>Purpose</Th><Th>Status</Th></Tr></Thead>
              <Tbody>
                {printRows.items.map((appointment) => (
                  <Tr key={appointment._id}>
                    <Td fontWeight="700">{displayDate(appointment.date)}</Td>
                    <Td>{formatTimeRange(appointment.time, appointment.duration)} ({formatLength(appointment.duration)})</Td>
                    <Td>{appointmentPerson(appointment) || 'unknown'}</Td>
                    <Td>{appointment.reason}</Td>
                    <Td>{appointmentStatusLabel(appointment)}</Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          ) : <Text>No consultations match these filters.</Text>}
          {consultations?.monthlyCounts && <PrintedMonthlyCounts counts={consultations.monthlyCounts} />}
        </Box>
      )}

      {activeTab === 'consultations' && (
        <VStack align="stretch" spacing={4} className="no-print">

          {subject && hiddenSideNote(subject.name, consultations?.hiddenSides, side) && (
            <Text fontSize="sm" color={muted}>{hiddenSideNote(subject.name, consultations?.hiddenSides, side)}</Text>
          )}
          {!!Object.keys(statusCounts).length && (
            <Flex gap={2} flexWrap="wrap" aria-label="Consultation counts by status">
              {Object.entries(statusCounts).sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => (
                <Badge key={key} px={2} py={1} borderRadius="full">{statusFilterLabel(key)}: {count}</Badge>
              ))}
            </Flex>
          )}

          {!loading && <MonthlyCountTable counts={consultations?.monthlyCounts} />}
          {loading && <Flex justify="center" py={8}><Spinner /></Flex>}
          {!loading && !error && !consultations?.appointments.length && (
            <HistoryCard><Text color={muted}>No consultations match these filters.</Text></HistoryCard>
          )}
          {!loading && consultations?.appointments.map((appointment) => {
            const person = appointmentPerson(appointment);
            const earlierRole = appointment.historyRole !== currentRole && !(currentRole === 'DEAN' && appointment.historyRole === 'FACULTY');
            const notes = [
              appointment.cancelReason && `Cancellation: ${appointment.cancelReason}`,
              appointment.missReason && `${appointment.status === 'COMPLETED' ? 'Marked missed, then corrected' : 'Missed'}: ${appointment.missReason}`,
              appointment.casePresented && `Case: ${appointment.casePresented}`,
              appointment.interventionTaken && `Intervention: ${appointment.interventionTaken}`,
              appointment.remarks && `Notes: ${appointment.remarks}`,
            ].filter(Boolean);
            return (
              <HistoryCard key={appointment._id}>
                <Box role="button" tabIndex={0} cursor="pointer" aria-label={`View details of the consultation on ${displayDate(appointment.date)}`}
                  onClick={() => setDetailsId(appointment._id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailsId(appointment._id); } }}>
                <Flex justify="space-between" align="start" gap={2} flexWrap="wrap">
                  <Box>
                    <Text fontSize="xs" color={muted}>{TERMS.consultationDate}</Text>
                    <Heading size="sm" color={heading}>{displayDate(appointment.date)}</Heading>
                  </Box>
                  <HStack spacing={2} flexWrap="wrap">
                    <Badge colorScheme={statusColor(appointment.status)}>{appointmentStatusLabel(appointment)}</Badge>
                    {earlierRole && !side && <Badge colorScheme="purple">as {appointment.historyRole === 'STUDENT' ? 'Student' : 'Faculty'}</Badge>}
                  </HStack>
                </Flex>
                <Text mt={1} fontWeight="700">{formatTimeRange(appointment.time, appointment.duration)} <Text as="span" fontWeight="400" color={muted}>· {formatLength(appointment.duration)}</Text></Text>
                <Text color={muted} mt={1}>With {person || 'unknown'}</Text>
                {appointment.reason && <Text mt={2}>Purpose: {appointment.reason}</Text>}
                {appointment.academicYear && appointment.term && <Text fontSize="sm" color={muted}>{appointment.term} · {appointment.academicYear}</Text>}
                {!!notes.length && <Text fontSize="sm" mt={2} whiteSpace="pre-wrap">{notes.join(' · ')}</Text>}
                <Text fontSize="xs" color={muted} mt={2}>Click to view details</Text>
                </Box>
              </HistoryCard>
            );
          })}
          {!loading && !!consultations && consultations.pages > 1 && (
            <Flex justify="space-between" align="center">
              <Button size="sm" onClick={() => setPage((value) => Math.max(1, value - 1))} isDisabled={page <= 1}>Previous</Button>
              <Text fontSize="sm" color={muted}>Page {page} of {consultations.pages}</Text>
              <Button size="sm" onClick={() => setPage((value) => Math.min(consultations.pages, value + 1))} isDisabled={page >= consultations.pages}>Next</Button>
            </Flex>
          )}
        </VStack>
      )}

      {activeTab === 'schedule' && hasTab('schedule') && (
        <VStack align="stretch" spacing={4} id="printable-report">
          {printHeading(printTitle('Schedule history'), false)}
          <Box className="no-print">
            <HistoryCard>
              <Heading size="sm" color={heading} mb={2}>{subject ? 'Schedule' : 'My schedule'}</Heading>
              <Text fontSize="sm" color={muted} mb={3}>{subject ? 'Their classes as a weekly calendar, each past week as it stood.' : 'Your classes and consultation hours as a weekly calendar, each past week as it stood.'} This view cannot be edited.</Text>
              <Button size="sm" colorScheme="blue" variant="outline" isDisabled={!ownId}
                onClick={() => setCalendarView({ history: {}, title: subject ? `${subject.name}: schedule` : 'My schedule' })}>View calendar</Button>
            </HistoryCard>
          </Box>
          <HistoryCard>
            <Heading size="sm" color={heading} mb={3}>Schedule imports</Heading>
            {!imports.length
              ? <Text color={muted}>{from || to ? 'No schedule imports take effect in this period.' : 'No schedule imports yet.'}</Text>
              : imports.map((item) => (
                <ClickRow key={item._id} label={`View what the import effective ${item.effectivityDate} contained`}
                  onOpen={() => setCalendarView({
                    title: `Schedule import, effective ${item.effectivityDate}`,
                    initialWeek: item.effectivityDate,
                    initialWeekLabel: 'Effective week',
                    fixed: {
                      classes: item.classes || [],
                      official: item.consultationHours || [],
                      added: [],
                      note: `What this import contained (${item.status.toLowerCase()}, effective ${item.effectivityDate}): its classes${showScheduleHours ? ' and consultation hours' : ''}, every week. It is the import itself, not the whole schedule in use that week.`,
                    },
                  })}>
                  {item.status} · effective {item.effectivityDate} · {item.term || 'Term not specified'} {item.academicYear} · added {displayTimestamp(item.createdAt)}
                </ClickRow>
              ))}
          </HistoryCard>
          <HistoryCard>
            <Heading size="sm" color={heading} mb={3}>Schedule changes</Heading>
            {!scheduleEvents.length
              ? <Text color={muted}>{from || to ? 'No schedule changes in this period.' : 'No schedule changes recorded.'}</Text>
              : scheduleEvents.map((event) => {
                const info = eventChanges(event); // what changed and from when (kept since comment 4)
                // The schedule right after this change, from the week it was made (approximate for changes made before snapshots).
                return (
                  <Box key={event._id}>
                    <ClickRow label={`View the schedule after: ${event.description}`}
                      onOpen={() => setCalendarView({
                        title: `Schedule after this change: ${event.description}`,
                        initialWeek: manilaDay(event.occurredAt),
                        initialWeekLabel: 'Week of the change',
                        history: { asOf: event.occurredAt },
                      })}>
                      {event.description} · {displayTimestamp(event.occurredAt)}
                    </ClickRow>
                    {info && <EventChangeList info={info} />}
                  </Box>
                );
              })}
          </HistoryCard>
        </VStack>
      )}

      {activeTab === 'status' && hasTab('status') && (
        <VStack align="stretch" spacing={4} id="printable-report">
          {printHeading(printTitle('Status and notices history'), false)}
          <HistoryCard>
            <Heading size="sm" color={heading} mb={1}>Statuses and notices</Heading>
            <Text fontSize="sm" color={muted} mb={3}>Statuses set in My Status and notices posted ahead (meetings and leave), newest first.</Text>
            {!statusRows.length
              ? <Text color={muted}>{from || to ? 'No statuses or notices start in this period.' : 'No statuses or notices recorded.'}</Text>
              : (
                <VStack as="ul" listStyleType="none" align="stretch" spacing={0} m={0}>
                  {statusRows.map((row) => (
                    <Box as="li" key={row.id} py={2} borderTopWidth="1px" borderColor={rule} _first={{ borderTopWidth: 0 }}>
                      <Flex justify="space-between" align="start" gap={2} flexWrap="wrap">
                        <Text fontWeight="semibold" fontSize="sm">{row.label} <Text as="span" fontWeight="normal" color={muted}>· {KIND_LABELS[row.kind]}</Text></Text>
                        <Badge colorScheme={STATE_BADGES[row.state].color}>{STATE_BADGES[row.state].label}</Badge>
                      </Flex>
                      <Text fontSize="sm">{statusWindow(row.startAt, row.endAt)}</Text>
                      {row.endedAt && <Text fontSize="sm" color={muted}>{row.state === 'CANCELLED' ? 'Cancelled' : 'Ended'} {displayTimestamp(row.endedAt)}</Text>}
                      {row.reason && <Text fontSize="sm" color={muted}>{row.kind === 'OLD' ? 'Note' : 'Reason'}: {row.reason}</Text>}
                      {row.makeUpInfo && <Text fontSize="sm" color={muted}>Make-up: {row.makeUpInfo}</Text>}
                    </Box>
                  ))}
                </VStack>
              )}
          </HistoryCard>
        </VStack>
      )}

      {activeTab === 'account' && (
        <VStack align="stretch" spacing={4} id="printable-report">
          {printHeading(printTitle('Account history'), false)}
          <HistoryCard>
            <Heading size="sm" color={heading} mb={3}>Account and role history</Heading>
            <Text fontWeight="semibold" mb={2}>Role timeline</Text>
            {roles.map((period, index) => (
              <Text key={`${period.role}-${index}`} fontSize="sm">{rolePeriodText(period, displayTimestamp)}</Text>
            ))}
            <Text fontWeight="semibold" mt={4} mb={2}>Account events</Text>
            {!accountEvents.length
              ? <Text color={muted}>{from || to ? 'No account events in this period.' : 'No account events recorded.'}</Text>
              : [...accountEvents].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()).map((event) => (
                <Text key={event._id} fontSize="sm" py={1}>{event.description} · {displayTimestamp(event.occurredAt)}</Text>
              ))}
          </HistoryCard>
        </VStack>
      )}
      <AppointmentDetailsDrawer aptId={detailsId} onClose={() => setDetailsId(null)} />
      <FacultyScheduleModal {...(calendarView || {})} faculty={calendarView && ownId ? { _id: ownId, name: personName || 'My schedule' } : null}
        isOpen={!!calendarView && !!ownId} onClose={() => setCalendarView(null)} />
    </Box>
  );
}
