import { useState } from 'react';
import { Box, Button, Grid, HStack, SimpleGrid, Spinner, Text, VStack, useDisclosure } from '@chakra-ui/react';
import HistoryToolbar from './HistoryToolbar';
import { CheckCircleIcon, CheckIcon, CloseIcon, TimeIcon, WarningIcon } from '@chakra-ui/icons';
import { ChartCard, HBarChart, KpiTile, LineChart, PieChart } from './AnalyticsCharts';
import type { HeatmapData, LV } from './AnalyticsCharts';
import { AppealsByReason, CohortTable, DrilldownDrawer } from './AnalyticsTables';
import type { AppealRow, CohortRow, Drilldown } from './AnalyticsTables';
import { useColorModeValue } from '@chakra-ui/react';
import { usePeriodReport } from '../utils/usePeriodReport.ts';
import { PrintPeriod } from '../utils/printPeriod.ts';
import { seriesWords, trendText as trend } from '../utils/reportPeriod.ts';
import type { ChartUnit, CountWindow as Window } from '../utils/reportPeriod.ts';

interface Data {
  generatedAt: string;
  period: { from: string; to: string };
  chartUnit: ChartUnit;
  kpis: { requests: Window; completed: Window; approved: Window & { declined: number; expired: number }; missed: Window & { student: number; faculty: number }; cancelled: { student: number; faculty: number }; completionRate: number | null; missedRate: number | null };
  drilldown: { requests: Drilldown; completed: Drilldown; approved: Drilldown; missed: Drilldown; cancelled: Drilldown };
  outcomes: {
    requests: number; pending: number; other: number; completed: number; upcoming: number; declined: number; expired: number; studentNoShows: number; missedByFaculty: number;
    cancelledByStudent: number; cancelledByFaculty: number; offerDeclined?: number; completionRate: number | null; missedRate: number | null; approvalRate: number | null;
  };
  weekly: LV[];
  weeklyCreated: LV[];
  monthly: LV[];
  heatmap: HeatmapData;
  appeals: { summary: { appealRate: number | null; total: number; faculty: { made: number } }; rows: AppealRow[]; reasons: string[] };
  students: { uniqueStudents: number; cohorts: CohortRow[]; purposes: { total: number; items: { label: string; count: number; percent: number }[] } };
}

const pctText = (n: number | null) => (n === null ? '—' : `${n}%`);

const OUTCOME_COLORS = {
  completed: '#16A34A',       // green
  missedStudent: '#F97316',   // orange
  cancelledStudent: '#0D9488',// teal
  missedFaculty: '#E11D48',   // rose
  cancelledFaculty: '#64748B',// slate
  offerDeclined: '#A78BFA',   // light violet (CCIS Sync 17)
  expired: '#7C3AED',         // violet
  declined: '#DC2626',        // red
  upcoming: '#2563EB',        // blue
  other: '#A1A1AA',           // grey
} as const;

// A faculty member's own analytics. The server only ever returns the logged-in faculty's data.
// onShown: the CSV address of the report on the screen, for the buttons in the Welcome bar (see usePeriodReport).
export default function FacultyAnalytics({ onShown }: { onShown?: (csvPath: string | null) => void }) {
  const { data, error, loading, heading, reload, toolbar } = usePeriodReport<Data>('/api/analytics/me', 'Could not load your analytics. Please try again.', onShown);
  const [panel, setPanel] = useState<{ title: string; data: Drilldown; split?: [string, string] } | null>(null);
  const drawer = useDisclosure();
  const muted = useColorModeValue('#6b7fa0', '#7a93b0');
  const text = useColorModeValue('#0f2240', '#e8f0fe');
  const border = useColorModeValue('#dde3ec', '#1e3048');
  const surface = useColorModeValue('#ffffff', '#111d30');

  const periodBox = (
      <Box className="no-print" bg={surface} p={4} borderRadius="lg" borderWidth="1px" borderColor={border}>
        <HistoryToolbar {...toolbar} />
      </Box>
  );
  if (error || !data) {
    return (
      <VStack align="stretch" spacing={6}>
        {periodBox}
        {error ? <VStack py={8} spacing={3}><Text color="red.500">{error}</Text><Button size="sm" onClick={reload}>Try again</Button></VStack> : <Spinner alignSelf="center" />}
      </VStack>
    );
  }
  const allDates = !data.period.from && !data.period.to;
  const { per, note } = seriesWords(data.chartUnit, allDates);
  const noneYet = (what: string) => `No ${what} ${allDates ? 'yet' : 'in this period'}.`;
  const { outcomes: o, students: s, appeals, kpis: k } = data;
  const open = (title: string, d: Drilldown, split?: [string, string]) => { setPanel({ title, data: d, split }); drawer.onOpen(); };

  return (
    <PrintPeriod.Provider value={heading}>
    <VStack align="stretch" spacing={6} id="printable-report">
      {/* No page title and no export buttons here: the buttons live in the Welcome bar (FacultyDashboard). */}
      <Text className="print-only" fontSize="sm" color="black">Generated {new Date(data.generatedAt).toLocaleString()}</Text>

      {periodBox}
      <HStack spacing={3}>
        <Text fontWeight="700" color={text}>{heading}</Text>
        {loading && <Spinner size="sm" className="no-print" />}
      </HStack>

      {/* The tiles sit in a row across the top; the charts below get the full page width. Completion rate is the last tile. */}
      <Grid templateColumns="minmax(0, 1fr)" gap={4} alignItems="start" opacity={loading ? 0.5 : 1} aria-busy={loading}>
      <SimpleGrid columns={{ base: 2, md: 3, xl: 7 }} spacing={3}>
        <KpiTile dense label="Requests" icon={<CheckCircleIcon />} value={k.requests.total} sub={trend(k.requests)} accent="#2563eb" hint="All requests sent to you, except those still waiting for your answer."
          onClick={() => open('Requests', data.drilldown.requests)} />
        <KpiTile dense label="Pending" icon={<TimeIcon />} value={o.pending} sub="waiting for your answer" accent="#0891b2" hint="Requests you have not answered yet. They are not included in Requests, Completed or any rate." />
        <KpiTile dense label="Completed" icon={<CheckCircleIcon />} value={k.completed.total} sub={trend(k.completed)} accent="#16a34a" onClick={() => open('Completed consultations', data.drilldown.completed)} />
        <KpiTile dense label="Missed" icon={<WarningIcon />} value={k.missed.total} sub={`${k.missed.student} by student · ${k.missed.faculty} by faculty · ${pctText(k.missedRate)} missed rate`} accent={OUTCOME_COLORS.missedStudent}
          hint="Missed rate = missed ÷ (completed + missed). Reasons given do not reduce this number." onClick={() => open('Missed consultations', data.drilldown.missed, ['Missed by students', 'Missed by me'])} />
        <KpiTile dense label="Cancelled" icon={<CloseIcon boxSize={3} />} value={k.cancelled.student + k.cancelled.faculty} sub={`${k.cancelled.student} by student · ${k.cancelled.faculty} by faculty`} accent="#64748b"
          onClick={() => open('Cancelled consultations', data.drilldown.cancelled, ['Cancelled by students', 'Cancelled by me'])} />
        <KpiTile dense label="Approved" icon={<CheckIcon />} value={k.approved.total} sub={`${k.approved.last4 === null ? '' : `${k.approved.last4} in last 4 wks · `}${o.declined} rejected`} accent="#0891b2" hint="Requests you approved. Approval rate = approved ÷ (approved + rejected). Requests that expired unanswered are shown separately and do not lower it."
          onClick={() => open('Approved requests', data.drilldown.approved)} />
        <KpiTile dense label="Completion rate" icon={<TimeIcon />} value={pctText(k.completionRate)} sub="completed ÷ finished" accent="#8b5cf6" hint="Of the consultations that were supposed to happen, how many were completed." />
      </SimpleGrid>

      <VStack align="stretch" spacing={4} minW={0}>
      <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={4} alignItems="stretch">
        <ChartCard title={`Requests submitted ${per}`} hint={`Counted on the day the student sent the request (Manila time), pending ones included.${note}`}>
          <LineChart data={data.weeklyCreated} color="#2563eb" />
        </ChartCard>
        <ChartCard title={`Consultations scheduled ${per}`} hint={`Counted on the consultation date, pending requests left out.${note}`}>
          <LineChart data={data.weekly} color="#0891b2" />
        </ChartCard>
      </SimpleGrid>

      <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={4} alignItems="stretch">
        <ChartCard title="What happened to requests" hint={`Your ${o.requests} requests. The ${o.pending} still pending are not included. Who missed or cancelled is on the Missed and Cancelled tiles.`}>
          <PieChart segments={[
            { label: 'Completed', value: o.completed, color: OUTCOME_COLORS.completed },
            { label: 'Missed', value: o.studentNoShows + o.missedByFaculty, color: OUTCOME_COLORS.missedStudent },
            { label: 'Cancelled', value: o.cancelledByStudent + o.cancelledByFaculty, color: OUTCOME_COLORS.cancelledFaculty },
            { label: 'Rejected by me', value: o.declined, color: OUTCOME_COLORS.declined },
            { label: 'Expired (no response)', value: o.expired, color: OUTCOME_COLORS.expired },
            { label: 'Upcoming', value: o.upcoming, color: OUTCOME_COLORS.upcoming },
            ...((o.offerDeclined || 0) > 0 ? [{ label: 'Offer declined', value: o.offerDeclined || 0, color: OUTCOME_COLORS.offerDeclined }] : []),
            ...(o.other > 0 ? [{ label: 'Other / older status', value: o.other, color: OUTCOME_COLORS.other }] : []),
          ]} />
        </ChartCard>
        <ChartCard title="Students by year level and program" hint="Different students who requested a consultation appointment with you.">
          <CohortTable rows={s.cohorts} emptyText={noneYet('students')} note="Counts each student once, even if they requested several times. Pending requests are not counted." />
        </ChartCard>
      </SimpleGrid>

      <ChartCard title="Why students request consultations" hint={`${s.purposes.total} requests, top Purposes.`}>
        <HBarChart color="#0891b2" items={s.purposes.items.map(p => ({ label: p.label, value: p.count, note: `${p.percent}%` }))} emptyText={noneYet('requests')} />
      </ChartCard>

      <ChartCard title="Reasons from my students" hint="Reasons your students gave for missed or cancelled consultations. They do not remove a Missed by Student from your totals.">
        <AppealsByReason rows={appeals.rows} reasons={appeals.reasons} />
        <Text fontSize="xs" color={muted} mt={2}>
          Reason rate {pctText(appeals.summary.appealRate)} · student reasons: {appeals.summary.total} · my own reasons to the Dean: {appeals.summary.faculty.made}
        </Text>
      </ChartCard>

      </VStack>
      </Grid>
      <DrilldownDrawer isOpen={drawer.isOpen} onClose={drawer.onClose} title={panel?.title || ''} data={panel?.data || null} studentLabel={panel?.split?.[0] || "Students"} facultyLabel={panel?.split?.[1]} studentsOnly={!panel?.split} />
    </VStack>
    </PrintPeriod.Provider>
  );
}
