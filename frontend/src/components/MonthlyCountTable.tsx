import { Box, Heading, Table, Tbody, Td, Tfoot, Th, Thead, Tr, useColorModeValue } from '@chakra-ui/react';
import { TERMS } from '../utils/terms.ts';
import type { MonthlyCounts } from '../utils/monthlyCounts.ts';

// CCIS Sync 13: "Consultations per month" (Month | Completed | Missed | Cancelled | Total), on screen and at the end of a printout.
// One component, so History, the Consultation Log page and the printed log show the same numbers the same way.
export const COUNT_TITLE = 'Consultations per month';
export const COUNT_TOTAL = 'Total consultations';
const HEAD = ['Month', TERMS.completed, TERMS.missed, TERMS.cancelled, 'Total'];
// On a phone the month and the total row get a short label, so all five columns fit without scrolling sideways.
const Wide = ({ long, short }: { long: string; short: string }) => (
  <><Box as="span" display={{ base: 'none', md: 'inline' }}>{long}</Box><Box as="span" display={{ base: 'inline', md: 'none' }}>{short}</Box></>
);

/** The plain black table of a printout (index.css: .consultation-print-counts). */
export function PrintedMonthlyCounts({ counts }: { counts: MonthlyCounts }) {
  if (!counts.rows.length) return null;
  return (
    <div className="consultation-print-counts">
      <div className="consultation-print-counts-title">{COUNT_TITLE}</div>
      <table>
        <thead><tr>{HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {counts.rows.map((row) => (
            <tr key={row.month}><td>{row.label}</td><td>{row.completed}</td><td>{row.missed}</td><td>{row.cancelled}</td><td>{row.total}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>{COUNT_TOTAL}</td><td>{counts.total.completed}</td><td>{counts.total.missed}</td><td>{counts.total.cancelled}</td><td>{counts.total.total}</td></tr>
        </tfoot>
      </table>
    </div>
  );
}

/** The on-screen table. Up to a year shows whole; longer periods scroll inside it, with the header and the total row kept in view. */
export default function MonthlyCountTable({ counts, note }: { counts: MonthlyCounts | null | undefined; note?: string }) {
  const border = useColorModeValue('gray.200', 'whiteAlpha.300');
  const heading = useColorModeValue('gray.800', 'gray.100');
  const muted = useColorModeValue('gray.600', 'gray.300');
  const headBg = useColorModeValue('gray.50', 'gray.700');
  if (!counts || !counts.rows.length) return null;
  return (
    <Box>
      <Heading as="h3" size="xs" color={heading} mb={2}>{COUNT_TITLE}</Heading>
      <Box maxH={counts.rows.length > 12 ? '420px' : undefined} overflowY="auto" overflowX="auto" borderWidth="1px" borderColor={border} borderRadius="md" w="fit-content" maxW="100%">
        <Table size="sm" aria-label={COUNT_TITLE} sx={{ 'th, td': { px: { base: 1, md: 4 }, fontSize: { base: 'xs', md: 'sm' }, whiteSpace: 'nowrap' }, th: { letterSpacing: { base: 'normal', md: 'wider' }, fontSize: { base: '10px', md: 'xs' } } }}>
          <Thead position="sticky" top={0} bg={headBg} zIndex={1}>
            <Tr>{HEAD.map((h, i) => <Th key={h} isNumeric={i > 0}>{h}</Th>)}</Tr>
          </Thead>
          <Tbody>
            {counts.rows.map((row) => (
              <Tr key={row.month}>
                <Td><Wide long={row.label} short={`${row.label.slice(0, 3)} ${row.month.slice(0, 4)}`} /></Td><Td isNumeric>{row.completed}</Td><Td isNumeric>{row.missed}</Td><Td isNumeric>{row.cancelled}</Td><Td isNumeric>{row.total}</Td>
              </Tr>
            ))}
          </Tbody>
          <Tfoot position="sticky" bottom={0} bg={headBg} zIndex={1}>
            <Tr fontWeight="bold">
              <Td fontWeight="bold"><Wide long={COUNT_TOTAL} short="Total" /></Td><Td isNumeric>{counts.total.completed}</Td><Td isNumeric>{counts.total.missed}</Td>
              <Td isNumeric>{counts.total.cancelled}</Td><Td isNumeric>{counts.total.total}</Td>
            </Tr>
          </Tfoot>
        </Table>
      </Box>
      {note && <Box fontSize="xs" color={muted} mt={1}>{note}</Box>}
    </Box>
  );
}
