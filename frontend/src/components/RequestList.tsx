import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Badge, Box, Button, Flex, Grid, Heading, HStack, IconButton, Menu, MenuButton, MenuItem, MenuList, Text,
} from '@chakra-ui/react';
import { RepeatIcon } from '@chakra-ui/icons';
import { formatLength, formatTimeRange } from './dateUtils';
import AppealControls from './AppealControls';
import { statusColor, appointmentStatusLabel, statusFilterLabel, isBeforeCutoff, hasStarted, canMarkMissedNow, canCorrectMissNow, reasonLine, CANCEL_CUTOFF_HOURS } from './appointmentStatus';
import { useNavPalette } from '../utils/uiTokens';
import SearchableSelect from './SearchableSelect';
import HistoryToolbar from './HistoryToolbar';
import { newPeriod, periodRange } from '../utils/periods.ts';
import { useTermCalendar } from '../utils/useTermCalendar.ts';
import { GENDER_OPTIONS, matchesGender } from './PeopleUi';
import {
  NEXT_ACTION_LABELS, NO_FILTERS, applyFilters, distinct, facultyNextActions, filterByPeriod, groupByRequestedDay, nextActions, paginate,
  professorKey, sortPendingFirst, studentKey,
} from '../utils/requestList';
import type { Filters, ListItem, NextAction } from '../utils/requestList';
import { groupMates } from '../utils/groupMates';
import { TERMS } from '../utils/terms';
import { rescheduleNote, rescheduleView } from '../utils/rescheduleView';

// The request list of the student ("My Requests") and of the faculty member ("Appointment Requests"): filters (person,
// reason, status, what I can do next), newest first, grouped under the date, 10 per page. Every row has the same
// columns: Time, person, Reason, Status, then View Details and a "..." menu (an invisible placeholder when the menu is
// empty, so the columns of all rows line up). A faculty member's pending request also gets an answer bar under the row
// (start, length, Approve, Reject), which the dashboard supplies.

const PAGE_SIZE = 10;
const dayHeading = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const canCancelNow = (a: ListItem) => isBeforeCutoff(a.date, a.time);

const ACTION_OPTIONS: Record<'STUDENT' | 'FACULTY', NextAction[]> = { // the Admin list has no actions, so no Action filter
  STUDENT: ['CAN_CANCEL', 'CAN_REPORT_FACULTY_MISSED', 'CAN_APPEAL', 'HAS_ACCOMPLISHMENT'],
  FACULTY: ['NEEDS_ANSWER', 'CAN_CANCEL', 'CAN_MARK_NO_SHOW', 'CAN_APPEAL'],
};

interface Props {
  /** ADMIN is a read-only view: both people in every row, View Details only, no actions. */
  role: 'STUDENT' | 'FACULTY' | 'ADMIN';
  requests: any[];
  onViewDetails: (id: string) => void;
  /** Student and faculty only. */
  onCancel?: (apt: any) => void;
  /** Student only. */
  onViewAccomplishment?: (apt: any) => void;
  /** Faculty only: the student did not turn up. */
  onNoShow?: (apt: any) => void;
  /** Student only: the instructor did not turn up. */
  onReportFacultyMissed?: (apt: any) => void;
  /** Faculty only: the Approve / Reject bar shown under a request that waits for an answer (null for other rows). */
  answerBar?: (apt: any) => ReactNode;
  /** Called after something changed on the server (an appeal) so the list reloads. */
  onChanged: () => void;
}

export default function RequestList({ role, requests, onViewDetails, onCancel, onViewAccomplishment, onNoShow, onReportFacultyMissed, answerBar, onChanged }: Props) {
  const C = useNavPalette();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc'); // order of the list by date requested
  const [gender, setGender] = useState('');                       // faculty list only: the student's gender
  const [period, setPeriod] = useState(() => newPeriod('all'));
  const { calendar, failed: calendarFailed } = useTermCalendar();
  const { from, to } = periodRange(period, calendar);
  useEffect(() => { setPage(1); }, [filters, sortDir, gender, from, to]);

  const isStudent = role === 'STUDENT';
  // CCIS Sync 17: a new time offered for an approved consultation is shown in the Status column (answered in View Details)
  const viewer = { id: localStorage.getItem('userId') || '', role: localStorage.getItem('userRole') || '' };
  const isAdmin = role === 'ADMIN';
  // A row goes on one line only where all its columns fit; the Admin's has one more. Below that it is a two-column card.
  const oneLine = isAdmin ? 'xl' : 'lg';
  const purposeLabel = 'Purpose'; // same word for everyone (the student picks a "Purpose of Meeting" when booking)
  const personKey = isStudent || isAdmin ? professorKey : studentKey; // the one person filter: a student filters by professor, the Admin too
  const actionsOf = (a: ListItem): NextAction[] => (isAdmin ? [] : isStudent ? nextActions(a, canCancelNow, (x) => canMarkMissedNow(x.date, x.time)) : facultyNextActions(a, { canCancel: canCancelNow(a), started: hasStarted(a.date, a.time), missOpen: canMarkMissedNow(a.date, a.time) }));

  const people = new Map<string, string>();
  requests.forEach(a => people.set(personKey(a), isStudent || isAdmin ? (a.facultyId ? a.facultyId.name : 'Unknown') : `${a.studentName || 'Unknown'} (${a.studentSection || ''})`));
  const reasons = distinct(requests.map(a => a.reason));
  const statuses = distinct(requests.map(a => a.status));

  // Pending requests stay on top (the one waiting longest first); answered ones follow below.
  const ordered = sortPendingFirst(applyFilters(filterByPeriod(requests as ListItem[], { from, to }), filters, actionsOf, personKey), sortDir === 'asc') as any[];
  const shown = role === 'FACULTY' && gender ? ordered.filter(a => matchesGender(a.studentId?.gender, gender)) : ordered;
  const paged = paginate(shown, page, PAGE_SIZE);
  const groups = groupByRequestedDay(paged.rows as ListItem[]) as { key: string; day: string; items: any[] }[];
  const filtering = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) || !!gender || sortDir !== 'desc' || period.kind !== 'all';
  const filterCount = (isAdmin ? 3 : 4) + 1 + (role === 'FACULTY' ? 1 : 0); // + Sort by date, + Gender (faculty)
  const set = (patch: Partial<Filters>) => setFilters(f => ({ ...f, ...patch }));

  const filterBox = (label: string, control: ReactNode) => (
    <Box minW={0}>
      <Text fontSize="sm" fontWeight="700" color={C.text} mb={1}>{label}</Text>
      {control}
    </Box>
  );

  const field = (label: string, value: ReactNode, span = false) => (
    <Box minW={0} gridColumn={span ? { base: '1 / -1', [oneLine]: 'auto' } : undefined}>
      <Text fontSize="sm" fontWeight="700" color={C.text}>{label}</Text>
      {value}
    </Box>
  );

  const row = (apt: any) => {
    const actions = actionsOf(apt);
    const cancelClosed = !isAdmin && (apt.status === 'PENDING' || apt.status === 'APPROVED') && !actions.includes('CAN_CANCEL') && !hasStarted(apt.date, apt.time) && !(apt.status === 'PENDING' && !isStudent);
    const menuItems: { key: string; label: string; danger?: boolean; run: () => void }[] = [];
    if (actions.includes('CAN_CANCEL') && onCancel) menuItems.push({ key: 'cancel', label: apt.status === 'PENDING' ? 'Cancel Request' : 'Cancel Consultation Appointment', danger: true, run: () => onCancel(apt) });
    if (actions.includes('HAS_ACCOMPLISHMENT') && onViewAccomplishment) menuItems.push({ key: 'acc', label: 'View Accomplishment', run: () => onViewAccomplishment(apt) });
    if (actions.includes('CAN_REPORT_FACULTY_MISSED') && onReportFacultyMissed) menuItems.push({ key: 'facultymissed', label: 'Report Missed by Faculty', run: () => onReportFacultyMissed(apt) });
    if (actions.includes('CAN_MARK_NO_SHOW') && onNoShow) menuItems.push({ key: 'noshow', label: 'Mark Missed by Student', run: () => onNoShow(apt) });
    const bar = answerBar ? answerBar(apt) : null;
    const mates = role === 'FACULTY' ? groupMates(apt, requests) : []; // students are never shown each other's names
    return (
      <Box key={apt._id} bg={C.surface} borderWidth="1px" borderColor={C.border} borderRadius="lg" px={4} py={3}>
        <Grid
          gap={3} alignItems={{ base: 'start', [oneLine]: 'center' }}
          templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', [oneLine]: isAdmin
            ? '9.75rem minmax(0, 1.1fr) minmax(0, 1.1fr) minmax(0, 1.4fr) minmax(150px, 1.2fr) max-content'
            : '9.75rem minmax(0, 1.2fr) minmax(0, 1.6fr) minmax(150px, 1.3fr) max-content' }}
        >
          {field('Time', (
            <>
              <Text fontSize="sm" color={C.text} whiteSpace={{ [oneLine]: 'nowrap' }}>{formatTimeRange(apt.time, apt.duration)}</Text>
              <Text fontSize="xs" color={C.textMid}>{formatLength(apt.duration)}</Text>
              <Text fontSize="xs" color={C.textMid}>{dayHeading(apt.date)}</Text>
            </>
          ))}
          {isAdmin && field('Student', (
            <>
              <Text fontSize="sm" color={C.text} overflowWrap="anywhere">{apt.studentName}</Text>
              {apt.studentSection && <Text fontSize="xs" color={C.textMid}>{apt.studentSection}</Text>}
            </>
          ))}
          {isStudent || isAdmin
            ? field(TERMS.facultyLabel, <Text fontSize="sm" color={C.text} overflowWrap="anywhere">{apt.facultyId ? apt.facultyId.name : 'Unknown'}</Text>)
            : field('Student', (
              <>
                <Text fontSize="sm" color={C.text} overflowWrap="anywhere">{apt.studentName}</Text>
                {apt.studentSection && <Text fontSize="xs" color={C.textMid}>{apt.studentSection}</Text>}
                {mates.length > 0 && <Text fontSize="xs" color={C.textMid} overflowWrap="anywhere">In a group with {mates.join(', ')}</Text>}
              </>
            ))}
          {field(purposeLabel, <Text fontSize="sm" color={C.text} noOfLines={2} title={apt.reason}>{apt.reason}{apt.groupId && <Text as="span" ml={2} fontSize="xs" color={C.textMid}>(Group session)</Text>}</Text>, true)}
          {field('Status', (
            <Box>
              <Badge colorScheme={statusColor(apt.status)} px={2} py={1} borderRadius="md">{appointmentStatusLabel(apt)}</Badge>
              {cancelClosed && <Text fontSize="xs" color={C.textMid} mt={1}>Cancellation closed (less than {CANCEL_CUTOFF_HOURS} hour before).</Text>}
              {role === 'FACULTY' && canCorrectMissNow(apt) && <Text fontSize="xs" color={C.textMid} mt={1}>If it did take place, complete it in your Consultation Log within 24 hours of the mark to correct it.</Text>}
              {!isAdmin && reasonLine(apt, role) && <Text fontSize="xs" color={C.textMid} mt={1}>{reasonLine(apt, role)}</Text>}
              {!isAdmin && rescheduleNote(rescheduleView(apt, viewer)) && <Text fontSize="xs" fontWeight="600" color={C.text} mt={1}>{rescheduleNote(rescheduleView(apt, viewer))}</Text>}
              {!isAdmin && <AppealControls apt={apt} role={role as 'STUDENT' | 'FACULTY'} onChanged={onChanged} />}
            </Box>
          ), true)}
          <HStack spacing={2} justify={{ base: 'flex-start', [oneLine]: 'flex-end' }} gridColumn={{ base: '1 / -1', [oneLine]: 'auto' }}>
            <Button size="sm" variant="outline" onClick={() => onViewDetails(apt._id)}>View Details</Button>
            {isAdmin ? null : menuItems.length > 0 ? (
              <Menu placement="bottom-end">
                <MenuButton as={IconButton} size="sm" variant="outline" aria-label="More actions" icon={<span aria-hidden>⋯</span>} />
                <MenuList>
                  {menuItems.map(m => <MenuItem key={m.key} color={m.danger ? 'red.500' : undefined} onClick={m.run}>{m.label}</MenuItem>)}
                </MenuList>
              </Menu>
            ) : (
              // Same size as the menu button but invisible, so every row has the same width and the columns line up.
              <IconButton size="sm" variant="outline" aria-hidden tabIndex={-1} visibility="hidden" aria-label="No more actions" icon={<span aria-hidden>⋯</span>} />
            )}
          </HStack>
        </Grid>
        {bar && <Box mt={3} pt={3} borderTopWidth="1px" borderColor={C.border}>{bar}</Box>}
      </Box>
    );
  };

  return (
    <Box>
      <Flex gap={3} wrap="wrap" align="flex-end" mb={5}>
        <Grid flex="1" minW="240px" gap={3} templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: `repeat(${Math.min(filterCount, 4)}, minmax(0, 1fr))`, '2xl': `repeat(${filterCount}, minmax(0, 1fr))` }}>
          {filterBox(isStudent || isAdmin ? TERMS.facultyLabel : 'Student', (
            <SearchableSelect value={filters.professor} onChange={value => set({ professor: value })}
              placeholder={isStudent || isAdmin ? 'All Faculty Members' : 'All Students'}
              options={Array.from(people.entries()).sort((a, b) => a[1].localeCompare(b[1])).map(([key, name]) => ({ value: key, label: name }))} />
          ))}
          {filterBox(purposeLabel, (
            <SearchableSelect value={filters.reason} onChange={value => set({ reason: value })} placeholder="All Purposes"
              options={reasons.map(reason => ({ value: reason, label: reason }))} />
          ))}
          {filterBox('Status', (
            <SearchableSelect value={filters.status} onChange={value => set({ status: value })} placeholder="All Statuses"
              options={statuses.map(status => ({ value: status, label: statusFilterLabel(status) }))} />
          ))}
          {!isAdmin && filterBox('Action', (
            <SearchableSelect value={filters.action} onChange={value => set({ action: value as Filters['action'] })} placeholder="All Actions"
              options={ACTION_OPTIONS[role as 'STUDENT' | 'FACULTY'].map(action => ({ value: action, label: NEXT_ACTION_LABELS[action] }))} />
          ))}
          {role === 'FACULTY' && filterBox('Gender', (
            <SearchableSelect value={gender} onChange={setGender} placeholder="All Genders" options={GENDER_OPTIONS} />
          ))}
          {filterBox('Sort by day', (
            <SearchableSelect value={sortDir} onChange={value => setSortDir(value === 'asc' ? 'asc' : 'desc')} placeholder="Newest day first" searchable={false} clearable={false}
              options={[{ value: 'desc', label: 'Newest day first' }, { value: 'asc', label: 'Oldest day first' }]} />
          ))}
        </Grid>
        <IconButton aria-label="Clear filters" title="Clear filters" icon={<RepeatIcon />} variant="outline" bg={C.surface} borderColor={C.border}
          isDisabled={!filtering} onClick={() => { setFilters(NO_FILTERS); setGender(''); setSortDir('desc'); setPeriod(newPeriod('all')); }} />
      </Flex>
      <Box mb={5}>
        <HistoryToolbar period={period} onChange={setPeriod} calendar={calendar} calendarFailed={calendarFailed}
          dateBasis={`The period follows the scheduled date. Requests still waiting for ${role === 'FACULTY' ? 'your' : 'an'} answer always stay on the list.`} />
      </Box>

      {requests.length === 0 && <Text textAlign="center" py={10} color={C.textMid}>{isStudent ? 'You have no requests yet.' : isAdmin ? 'No consultation appointments yet.' : 'No requests yet.'}</Text>}
      {requests.length > 0 && shown.length === 0 && (
        <Text textAlign="center" py={10} color={C.textMid}>No requests match these filters.</Text>
      )}

      {groups.map(g => (
        <Box key={g.key} mb={5}>
          <Heading as="h3" size="sm" color={C.text} mb={2}>{g.day ? `Requested ${dayHeading(g.day)}` : 'Earlier requests'}</Heading>
          <Flex direction="column" gap={2}>{g.items.map(row)}</Flex>
        </Box>
      ))}

      {paged.pages > 1 && (
        <HStack spacing={2} justify="flex-end" mt={2} wrap="wrap">
          <Button size="sm" variant="outline" aria-label="Previous page" isDisabled={paged.page <= 1} onClick={() => setPage(paged.page - 1)}>‹</Button>
          {Array.from({ length: paged.pages }, (_, i) => i + 1).map(n => (
            <Button key={n} size="sm" variant={n === paged.page ? 'solid' : 'outline'} colorScheme={n === paged.page ? 'blue' : 'gray'}
              aria-current={n === paged.page ? 'page' : undefined} onClick={() => setPage(n)}>{n}</Button>
          ))}
          <Button size="sm" variant="outline" aria-label="Next page" isDisabled={paged.page >= paged.pages} onClick={() => setPage(paged.page + 1)}>›</Button>
        </HStack>
      )}
    </Box>
  );
}
