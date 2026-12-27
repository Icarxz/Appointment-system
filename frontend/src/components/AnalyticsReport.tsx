import { useState } from 'react';
import {
  Accordion, AccordionButton, AccordionItem, AccordionPanel, Box, Button, Flex, Grid, HStack, Select, SimpleGrid, Spinner, Tab, TabList,
  TabPanel, TabPanels, Table, Tabs, Tbody, Td, Text, Th, Thead, Tr, VStack, useColorModeValue, useDisclosure,
} from '@chakra-ui/react';
import HistoryToolbar from './HistoryToolbar';
import { CheckCircleIcon, CloseIcon, TimeIcon, WarningIcon } from '@chakra-ui/icons';
import SimpleBarChart from './SimpleBarChart';
import { ChartCard, HBarChart, Heatmap, KpiTile, LineChart, StackedBar } from './AnalyticsCharts';
import type { HeatmapData, LV } from './AnalyticsCharts';
import { AppealsByReason, CohortTable, DrilldownDrawer } from './AnalyticsTables';
import type { AppealRow, CohortRow, Drilldown } from './AnalyticsTables';
import { usePeriodReport } from '../utils/usePeriodReport.ts';
import { PrintPeriod } from '../utils/printPeriod.ts';
import { seriesWords, trendText as trend } from '../utils/reportPeriod.ts';
import type { ChartUnit, CountWindow as Window } from '../utils/reportPeriod.ts';

interface ReportData {
  generatedAt: string;
  period: { from: string; to: string };
  chartUnit: ChartUnit;
  kpis: { requests: Window; completed: Window; missed: Window & { student: number; faculty: number }; completionRate: number | null; missedRate: number | null; activeFaculty: number };
  outcomes: {
    requests: number; pending: number; submitted: number; other: number; completed: number; upcoming: number; declined: number; expired: number; missedStudent: number; missedFaculty: number;
    cancelledStudent: number; cancelledFaculty: number;
    /** CCIS Sync 17: counted against neither side (missing from older servers). */
    offerDeclined?: number;
  };
  weekly: LV[];
  weeklyCreated: LV[];
  weeklyMissed: LV[];
  facultyLoad: { id: string; name: string; requests: number; completed: number }[];
  purposes: { total: number; items: { label: string; count: number; percent: number }[] };
  heatmap: HeatmapData;
  cohortStudents: CohortRow[];
  gender: { students: LV[]; faculty: LV[] };
  facultyOutcomes: { facultyId: string; name: string; programPosition: string; requests: number; completed: number; declined: number; expired: number; cancelledByFaculty: number; missedByFaculty: number; studentNoShows: number }[];
  studentOutcomes: { studentKey: string; name: string; section: string; completed: number; declined: number; cancelledByStudent: number; noShows: number }[];
  appeals: {
    summary: { appealRate: number | null; total: number; faculty: { made: number } };
    rows: AppealRow[]; reasons: string[];
  };
  drilldown: { requests: Drilldown; completed: Drilldown; missed: Drilldown; cancelled: Drilldown };
  accountHealth?: {
    byRole: LV[];
    profile: { role: string; complete: number; incomplete: number; incompleteList: { name: string; email: string }[] }[];
  };
}

// KPI tiles sit in a row across the top so the charts below get the full page width.
const TILE_COLUMNS = 'minmax(0, 1fr)';
const pctText = (n: number | null) => (n === null ? '—' : `${n}%`);
const ROLE_NAMES: Record<string, string> = { STUDENT: 'Students', FACULTY: 'Faculty', DEAN: 'Dean', ADMIN: 'Admins' };
const OUTCOME_COLORS = { completed: '#16a34a', upcoming: '#2563eb', declined: '#dc2626', expired: '#ca8a04', missedStudent: '#f08a3c', missedFaculty: '#e11d48', cancelledStudent: '#94a3b8', cancelledFaculty: '#64748b', offerDeclined: '#a78bfa' };

// The Reports & Analytics page shared by Admin and Dean. Admin also gets an "Account health" tab.
// onShown: the CSV address of the report on the screen, for the buttons in the Welcome bar (see usePeriodReport).
export default function AnalyticsReport({ onShown }: { onShown?: (csvPath: string | null) => void }) {
  const { data, error, loading, heading, reload, toolbar } = usePeriodReport<ReportData>('/api/analytics/report', 'Could not load analytics. Please try again.', onShown);
  const [outcomeView, setOutcomeView] = useState<'faculty' | 'student'>('faculty');
  const [panel, setPanel] = useState<{ title: string; data: Drilldown; studentLabel?: string; facultyLabel?: string } | null>(null);
  const drawer = useDisclosure();

  const border = useColorModeValue('#dde3ec', '#1e3048');
  const surface = useColorModeValue('#ffffff', '#111d30');
  const text = useColorModeValue('#0f2240', '#e8f0fe');
  const muted = useColorModeValue('#6b7fa0', '#7a93b0');

  const periodBox = (
      <Box className="no-print" bg={surface} p={4} borderRadius="lg" borderWidth="1px" borderColor={border}>
        <HistoryToolbar {...toolbar} />
      </Box>
  );
  if (error || !data) {
    return (
      <VStack align="stretch" spacing={4}>
        {periodBox}
        {error ? (
          <VStack py={8} spacing={3}>
            <Text color="red.400">{error}</Text>
            <Button size="sm" onClick={reload}>Try again</Button>
          </VStack>
        ) : <Flex justify="center" py={12}><Spinner color="blue.400" /></Flex>}
      </VStack>
    );
  }
  const allDates = !data.period.from && !data.period.to;
  const { per, note } = seriesWords(data.chartUnit, allDates);
  const noneYet = (what: string) => `No ${what} ${allDates ? 'yet' : 'in this period'}.`;
  // The registered students, gender and account health count the accounts of today, whatever the period.
  const accountsNote = <Text fontSize="xs" color={muted}>These cards count the accounts of today, so the period does not change them.</Text>;

  const { kpis: k, outcomes: o } = data;
  const open = (title: string, d: Drilldown, studentLabel?: string, facultyLabel?: string) => { setPanel({ title, data: d, studentLabel, facultyLabel }); drawer.onOpen(); };
  const countCell = (n: number, color: string) => <Td isNumeric color={n > 0 ? color : muted} fontWeight={n > 0 ? 700 : 400}>{n}</Td>;
  // On paper the tables show every row (no inner scrolling).
  const tableBox = { maxH: '340px', overflowY: 'auto' as const, borderWidth: '1px', borderColor: border, borderRadius: 'md', sx: { '@media print': { maxHeight: 'none', overflow: 'visible' } } };

  // Print / Save as PDF is on every chart card (one card at a time) and in the Welcome bar (the whole report, all tabs).
  // On paper of the whole report, each tab gets its title and every tab panel is shown.
  const tabPrintBar = (_scope: string, title: string) => (
    <Text className="print-only" fontWeight="700" fontSize="md" color="black" mb={3}>{title}</Text>
  );
  const printSx = {
    '@media print': {
      '[role=tabpanel]': { display: 'block !important' },
      '[role=tablist]': { display: 'none' },
    },
  };

  const overview = (
    <Grid templateColumns={{ base: '1fr', xl: TILE_COLUMNS }} gap={4} alignItems="start">
      <SimpleGrid columns={{ base: 2, md: 3, xl: 6 }} spacing={3}>
        <KpiTile dense label="Requests" icon={<CheckCircleIcon />} value={k.requests.total} sub={trend(k.requests)} accent="#2563eb" hint="All requests, except those still waiting for an answer."
          onClick={() => open('Requests', data.drilldown.requests)} />
        <KpiTile dense label="Pending" icon={<TimeIcon />} value={o.pending} sub="waiting for a faculty answer" accent="#0891b2" hint="Submitted but not answered yet. Pending requests are not included in Requests, Completed or any rate." />
        <KpiTile dense label="Completed" icon={<CheckCircleIcon />} value={k.completed.total} sub={trend(k.completed)} accent="#16a34a" onClick={() => open('Completed consultations', data.drilldown.completed)} />
        <KpiTile dense label="Missed" icon={<WarningIcon />} value={k.missed.total} sub={`${k.missed.student} by student · ${k.missed.faculty} by faculty · ${pctText(k.missedRate)} missed rate`} accent="#f08a3c"
          hint={`Missed rate: ${pctText(k.missedRate)} = missed ÷ (completed + missed). Reasons given do not reduce this number.`}
          onClick={() => open('Missed consultations', data.drilldown.missed, 'Missed by students', 'Missed by faculty')} />
        <KpiTile dense label="Cancelled" icon={<CloseIcon boxSize={3} />} value={o.cancelledStudent + o.cancelledFaculty} sub={`${o.cancelledStudent} by student · ${o.cancelledFaculty} by faculty`} accent="#64748b"
          onClick={() => open('Cancelled consultations', data.drilldown.cancelled, 'Cancelled by students', 'Cancelled by faculty')} />
        <KpiTile dense label="Completion rate" icon={<TimeIcon />} value={pctText(k.completionRate)} sub="completed ÷ finished" accent="#8b5cf6" hint="Of the consultations that were supposed to happen, how many were completed." />
      </SimpleGrid>

      <VStack align="stretch" spacing={4} minW={0}>
      <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={4} alignItems="stretch">
        <ChartCard title={`Requests submitted ${per}`} hint={`Counted on the day the student sent the request (Manila time), pending ones included.${note}`}>
          <LineChart data={data.weeklyCreated} color="#2563eb" />
        </ChartCard>
        <ChartCard title={`Consultations scheduled ${per}`} hint={`Counted on the consultation date, pending requests left out. A request sent one week for the next appears in the next week.${note}`}>
          <LineChart data={data.weekly} color="#0891b2" />
        </ChartCard>
      </SimpleGrid>

      <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={4} alignItems="stretch">
        <ChartCard title="What happened to requests" hint={`Share of each outcome among ${o.requests} requests. The ${o.pending} still pending are not included. Who missed or cancelled is on the Missed and Cancelled tiles.`}>
          <StackedBar segments={[
            { label: 'Completed', value: o.completed, color: OUTCOME_COLORS.completed },
            { label: 'Upcoming', value: o.upcoming, color: OUTCOME_COLORS.upcoming },
            { label: 'Rejected', value: o.declined, color: OUTCOME_COLORS.declined },
            { label: 'Expired (no response)', value: o.expired, color: OUTCOME_COLORS.expired },
            { label: 'Missed', value: o.missedStudent + o.missedFaculty, color: OUTCOME_COLORS.missedStudent },
            { label: 'Cancelled', value: o.cancelledStudent + o.cancelledFaculty, color: OUTCOME_COLORS.cancelledFaculty },
            ...((o.offerDeclined || 0) > 0 ? [{ label: 'Offer declined', value: o.offerDeclined || 0, color: OUTCOME_COLORS.offerDeclined }] : []),
            ...(o.other > 0 ? [{ label: 'Other / older status', value: o.other, color: '#a1a1aa' }] : []),
          ]} />
        </ChartCard>
        <ChartCard title="Faculty load" hint="Requests received per faculty member (completed in brackets).">
          <HBarChart color="#2563eb" items={data.facultyLoad.slice(0, 8).map(f => ({ label: f.name, value: f.requests, note: `(${f.completed})` }))} emptyText={noneYet('faculty requests')} />
        </ChartCard>
      </SimpleGrid>
      </VStack>
    </Grid>
  );

  const facultyTable = data.facultyOutcomes.length === 0 ? <Text fontSize="sm" color={muted}>No faculty accounts yet.</Text> : (
    <Box {...tableBox}>
      <Table size="sm">
        <Thead position="sticky" top={0} bg={surface} zIndex={1}><Tr>
          <Th color={muted}>Faculty Member</Th><Th color={muted} isNumeric>Completed</Th><Th color={muted} isNumeric>Rejected</Th><Th color={muted} isNumeric>Expired</Th>
          <Th color={muted} isNumeric>Cancelled by faculty</Th><Th color={muted} isNumeric>Missed by faculty</Th><Th color={muted} isNumeric>Missed by student</Th>
        </Tr></Thead>
        <Tbody>
          {data.facultyOutcomes.map(f => (
            <Tr key={f.facultyId}>
              <Td><Text fontWeight="600" color={text}>{f.name}</Text>{f.programPosition && <Text fontSize="xs" color={muted}>{f.programPosition}</Text>}</Td>
              <Td isNumeric fontWeight="700" color={text}>{f.completed}</Td>
              <Td isNumeric color={text}>{f.declined}</Td>
              {countCell(f.expired, '#ca8a04')}
              {countCell(f.cancelledByFaculty, '#64748b')}{countCell(f.missedByFaculty, '#e11d48')}{countCell(f.studentNoShows, '#f08a3c')}
            </Tr>
          ))}
        </Tbody>
      </Table>
    </Box>
  );
  const studentTable = data.studentOutcomes.length === 0 ? <Text fontSize="sm" color={muted}>{noneYet('student outcomes')}</Text> : (
    <Box {...tableBox}>
      <Table size="sm">
        <Thead position="sticky" top={0} bg={surface} zIndex={1}><Tr>
          <Th color={muted}>Student</Th><Th color={muted} isNumeric>Completed</Th><Th color={muted} isNumeric>Rejected</Th>
          <Th color={muted} isNumeric>Cancelled by student</Th><Th color={muted} isNumeric>Missed by student</Th>
        </Tr></Thead>
        <Tbody>
          {data.studentOutcomes.map(s => (
            <Tr key={s.studentKey}>
              <Td><Text fontWeight="600" color={text}>{s.name}</Text>{s.section && <Text fontSize="xs" color={muted}>{s.section}</Text>}</Td>
              <Td isNumeric fontWeight="700" color={text}>{s.completed}</Td>
              <Td isNumeric color={text}>{s.declined}</Td>
              {countCell(s.cancelledByStudent, '#64748b')}{countCell(s.noShows, '#f08a3c')}
            </Tr>
          ))}
        </Tbody>
      </Table>
    </Box>
  );

  const a = data.appeals.summary;
  const outcomes = (
    <Grid templateColumns={{ base: '1fr', xl: TILE_COLUMNS }} gap={4} alignItems="start">
      <SimpleGrid columns={{ base: 2, md: 4, xl: 4 }} spacing={3}>
        <KpiTile dense label="Reason rate" value={pctText(a.appealRate)} sub="missed consultations that got a reason" accent="#f08a3c" hint="Reasons given for 'Missed (student)' ÷ all 'Missed (student)'." />
        <KpiTile dense label="Student reasons" value={a.total} sub="given for a missed or cancelled consultation" accent="#16a34a" />
        <KpiTile dense label="Faculty reasons" value={a.faculty.made} sub="faculty gave to the Dean" accent="#8b5cf6" />
        <KpiTile dense label="Missed by students" value={k.missed.student} sub="reasons never reduce this" accent="#64748b" />
      </SimpleGrid>

      <VStack align="stretch" spacing={6} minW={0}>
      <ChartCard title={`Missed consultations ${per}`} hint={note.trim() || undefined}>
        <LineChart data={data.weeklyMissed} color="#f08a3c" />
      </ChartCard>

      <ChartCard title="Reasons for missed or cancelled consultations" hint="Reasons students gave. Use the dropdowns to zoom to a program, year level or section.">
        <AppealsByReason rows={data.appeals.rows} reasons={data.appeals.reasons} />
      </ChartCard>

      <ChartCard title={outcomeView === 'faculty' ? 'Faculty outcomes' : 'Student outcomes'}>
        <HStack mb={3} className="no-print">
          <Select size="sm" w="160px" value={outcomeView} onChange={e => setOutcomeView(e.target.value as 'faculty' | 'student')} color={text} borderColor={border} aria-label="Outcome view">
            <option value="faculty">Faculty</option>
            <option value="student">Student</option>
          </Select>
        </HStack>
        {outcomeView === 'faculty' ? facultyTable : studentTable}
      </ChartCard>
      </VStack>
    </Grid>
  );

  const demand = (
    <VStack align="stretch" spacing={6}>
      <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={4}>
        <ChartCard title="Why students request consultations" hint={`${data.purposes.total} requests, top Purposes.`}>
          <HBarChart color="#0891b2" items={data.purposes.items.map(p => ({ label: p.label, value: p.count, note: `${p.percent}%` }))} emptyText={noneYet('requests')} />
        </ChartCard>
        <ChartCard title="Busiest days and hours" hint="Requests by weekday and hour, over the actual consultation-hour window.">
          <Heatmap data={data.heatmap} />
        </ChartCard>
      </SimpleGrid>

      {accountsNote}
      <ChartCard anyPeriod title="Registered students by program and year level" hint="Use the dropdowns to zoom in; choose a year level to see its sections.">
        <CohortTable rows={data.cohortStudents} />
      </ChartCard>

      <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
        <ChartCard anyPeriod title="Student gender"><SimpleBarChart data={data.gender.students} color="#8b5cf6" height={140} /></ChartCard>
        <ChartCard anyPeriod title="Faculty gender" hint={`${k.activeFaculty} active faculty.`}><SimpleBarChart data={data.gender.faculty} color="#e11d48" height={140} /></ChartCard>
      </SimpleGrid>
      {[...data.gender.students, ...data.gender.faculty].some(g => g.label === 'Not provided') && (
        <Text fontSize="xs" color={muted}>Accounts showing Not provided were created before gender was collected.</Text>
      )}
    </VStack>
  );

  const health = data.accountHealth && (
    <VStack align="stretch" spacing={6}>
      {accountsNote}
      <ChartCard anyPeriod title="Users by role" hint="Active accounts.">
        <HBarChart color="#2563eb" items={data.accountHealth.byRole.map(r => ({ label: ROLE_NAMES[r.label] || r.label, value: r.value }))} />
      </ChartCard>
      <ChartCard anyPeriod title="Profile completion" hint="Students who have not finished their profile can look around but cannot request a consultation appointment. Open a row to see who.">
        <Accordion allowMultiple>
          {data.accountHealth.profile.map(p => (
            <AccordionItem key={p.role} borderColor={border} isDisabled={p.incomplete === 0}>
              <AccordionButton px={1}>
                <Flex flex="1" justify="space-between" align="center" gap={3}>
                  <Text fontWeight="600" color={text} textAlign="left">{ROLE_NAMES[p.role] || p.role}</Text>
                  <Text fontSize="sm" color={muted}>{p.complete} complete · <b style={{ color: p.incomplete ? '#f08a3c' : undefined }}>{p.incomplete} incomplete</b></Text>
                </Flex>
              </AccordionButton>
              <AccordionPanel>
                {p.incompleteList.map(u => (
                  <Flex key={u.email} justify="space-between" py={1} gap={3}>
                    <Text fontSize="sm" color={text}>{u.name}</Text><Text fontSize="xs" color={muted} noOfLines={1}>{u.email}</Text>
                  </Flex>
                ))}
              </AccordionPanel>
            </AccordionItem>
          ))}
        </Accordion>
      </ChartCard>
    </VStack>
  );

  return (
    <PrintPeriod.Provider value={heading}>
    <VStack align="stretch" spacing={4} id="printable-report">
      <Text className="print-only" fontWeight="700" fontSize="lg" color="black">CCIS Sync: Reports &amp; Analytics (generated {new Date(data.generatedAt).toLocaleString()})</Text>
      {periodBox}
      <Text fontWeight="700" color={text}>{heading}</Text>
      <HStack justify="space-between" className="no-print" flexWrap="wrap">
        <Text fontSize="xs" color={muted}>Calculated live by the database · updated {new Date(data.generatedAt).toLocaleTimeString()}</Text>
        {/* Download CSV and Print / Save as PDF (all tabs) are in the Welcome bar, like on the faculty analytics. */}
        <Button size="xs" variant="outline" onClick={reload} isLoading={loading}>Refresh</Button>
      </HStack>
      <Tabs variant="soft-rounded" size="sm" colorScheme="blue" sx={printSx} opacity={loading ? 0.5 : 1} aria-busy={loading}>
        <TabList mb={4} flexWrap="wrap" gap={1}>
          <Tab>Overview</Tab><Tab>Outcomes</Tab><Tab>Demand</Tab>{health && <Tab>Account health</Tab>}
        </TabList>
        <TabPanels>
          <TabPanel px={0} data-scope="overview">{tabPrintBar('overview', 'Overview')}{overview}</TabPanel>
          <TabPanel px={0} data-scope="outcomes">{tabPrintBar('outcomes', 'Outcomes')}{outcomes}</TabPanel>
          <TabPanel px={0} data-scope="demand">{tabPrintBar('demand', 'Demand')}{demand}</TabPanel>
          {health && <TabPanel px={0} data-scope="health">{tabPrintBar('health', 'Account health')}{health}</TabPanel>}
        </TabPanels>
      </Tabs>
      <DrilldownDrawer isOpen={drawer.isOpen} onClose={drawer.onClose} title={panel?.title || ''} data={panel?.data || null} studentLabel={panel?.studentLabel} facultyLabel={panel?.facultyLabel} />
    </VStack>
    </PrintPeriod.Provider>
  );
}
