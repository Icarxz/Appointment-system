// CCIS Sync 18: the two dates of a request, the same on every screen. The consultation date is the only bold text on a
// request or consultation card, so bold always means "the day it takes place"; "Requested on" is plain, smaller and muted.
import { Box, Text, useColorModeValue } from '@chakra-ui/react';
import { formatLength, formatTimeRange } from './dateUtils';
import { CONSULTATION_DATE, REQUESTED_ON, consultationDay, requestedOnText } from '../utils/requestDates';

/** The muted text colour of the details panel (contrast 4.8:1 on white, 6.9:1 on the dark panel). */
const useMutedText = () => useColorModeValue('#64748b', '#8fa6c4');

/**
 * Bold day and time of the consultation. `label`: show "Consultation date" above it (leave it out where a column heading or
 * field label already says it). `length`: add "60 minutes" under it.
 */
export function ConsultationDate({ date, time, duration, label = false, length = false, color }: {
  date?: string | null; time?: string | null; duration?: number | null; label?: boolean; length?: boolean; color?: string;
}) {
  const muted = useMutedText();
  const day = consultationDay(date);
  return (
    <Box>
      {label && <Text fontSize="xs" color={muted}>{CONSULTATION_DATE}</Text>}
      <Text fontWeight="700" color={color} whiteSpace="nowrap">{day || 'Date unavailable'}</Text>
      {time && <Text fontWeight="700" color={color} fontSize="sm" whiteSpace="nowrap">{formatTimeRange(time, duration)}</Text>}
      {length && <Text fontSize="xs" color={muted}>{formatLength(duration)}</Text>}
    </Box>
  );
}

/** "Requested on: Jan 8, 2027, 2:15 PM" in plain, small, muted text. Nothing for old records without the time sent. */
export function RequestedOn({ createdAt, label = true }: { createdAt?: string | null; label?: boolean }) {
  const muted = useMutedText();
  const when = requestedOnText(createdAt);
  if (!when) return null;
  // The date and time stay together on one line; a narrow column breaks only after the label.
  return <Text fontSize="xs" fontWeight="400" color={muted}>{label ? `${REQUESTED_ON}: ` : ''}<Text as="span" whiteSpace="nowrap">{when}</Text></Text>;
}
