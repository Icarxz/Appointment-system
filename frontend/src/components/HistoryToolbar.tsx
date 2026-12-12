import { Box, Button, ButtonGroup, Flex, FormControl, FormLabel, IconButton, Input, Text, useColorModeValue } from '@chakra-ui/react';
import { ChevronLeftIcon, ChevronRightIcon } from '@chakra-ui/icons';
import { PERIOD_KINDS, canShift, isCurrentPeriod, periodRange, shiftPeriod } from '../utils/periods.ts';
import type { CalendarTerm, Period, PeriodKind } from '../utils/periods.ts';
import { manilaToday } from '../utils/weekUtils.ts';

// The period control shared by every History list and the Analytics reports: pick All dates, a week, a month, a year,
// a semester, an academic year or a custom range, and step back and forth. It only produces { from, to };
// each list sends those to the server. dateBasis says which date of a record is filtered.
// Start a period with newPeriod() (utils/periods.ts); load the semesters with useTermCalendar().

const UNIT: Record<PeriodKind, string> = { all: '', week: 'week', month: 'month', year: 'year', semester: 'semester', academicYear: 'academic year', custom: '' };

export default function HistoryToolbar({ period, onChange, calendar, calendarFailed = false, dateBasis }: {
  period: Period;
  onChange: (next: Period) => void;
  calendar: CalendarTerm[];
  calendarFailed?: boolean;
  dateBasis: string;
}) {
  const muted = useColorModeValue('gray.600', 'gray.300');
  const range = periodRange(period, calendar);
  const unit = UNIT[period.kind];
  const today = manilaToday();
  const showsToday = !range.from || isCurrentPeriod(period, calendar, today);

  const pick = (kind: PeriodKind) => {
    if (kind === period.kind) return;
    // Custom starts from the range on screen, so switching to it changes nothing until a date is edited.
    if (kind === 'custom') onChange({ ...period, kind, customFrom: range.from, customTo: range.to });
    else onChange({ ...period, kind });
  };

  return (
    <Box className="no-print">
      <Box overflowX="auto" pb={1}>
        <ButtonGroup size="sm" isAttached variant="outline" colorScheme="blue" role="group" aria-label="Period">
          {PERIOD_KINDS.map((item) => (
            <Button key={item.kind} variant={period.kind === item.kind ? 'solid' : 'outline'} aria-pressed={period.kind === item.kind}
              onClick={() => pick(item.kind)}>{item.label}</Button>
          ))}
        </ButtonGroup>
      </Box>

      {unit && (
        <Flex mt={3} align="center" gap={2} flexWrap="wrap">
          <IconButton size="sm" variant="ghost" aria-label={`Previous ${unit}`} icon={<ChevronLeftIcon boxSize={5} />}
            isDisabled={!canShift(period, -1, calendar)} onClick={() => onChange(shiftPeriod(period, -1, calendar))} />
          <Text fontWeight="semibold" minW={{ base: 'auto', md: '220px' }} textAlign="center" aria-live="polite">{range.label}</Text>
          <IconButton size="sm" variant="ghost" aria-label={`Next ${unit}`} icon={<ChevronRightIcon boxSize={5} />}
            isDisabled={!canShift(period, 1, calendar)} onClick={() => onChange(shiftPeriod(period, 1, calendar))} />
          {!showsToday && (
            <Button size="xs" variant="link" colorScheme="blue" ml={1} onClick={() => onChange({ ...period, anchor: today })}>This {unit}</Button>
          )}
        </Flex>
      )}

      {period.kind === 'custom' && (
        <Flex mt={3} gap={3} flexWrap="wrap">
          <FormControl maxW="200px">
            <FormLabel fontSize="sm" mb={1}>From</FormLabel>
            <Input size="sm" type="date" value={period.customFrom} max={period.customTo || undefined}
              onChange={(event) => onChange({ ...period, customFrom: event.target.value })} />
          </FormControl>
          <FormControl maxW="200px">
            <FormLabel fontSize="sm" mb={1}>To</FormLabel>
            <Input size="sm" type="date" value={period.customTo} min={period.customFrom || undefined}
              onChange={(event) => onChange({ ...period, customTo: event.target.value })} />
          </FormControl>
        </Flex>
      )}

      <Text fontSize="xs" color={muted} mt={2}>
        {dateBasis}
        {period.kind === 'semester' && calendarFailed && ' The semester list could not be loaded; pick Custom to set the dates yourself.'}
        {period.kind === 'academicYear' && calendarFailed && ' The term dates could not be loaded, so this shows August 1 to July 31.'}
      </Text>
    </Box>
  );
}
