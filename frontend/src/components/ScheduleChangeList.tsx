import { useState } from 'react';
import { Badge, Box, Button, List, ListItem, Text, useColorModeValue } from '@chakra-ui/react';
import { changeParts, changeSummary, KIND_NAMES, KINDS, sideLabels } from '../utils/scheduleChanges';
import type { ChangeKind, EventChanges, ScheduleChange } from '../utils/scheduleChanges';

const COLORS: Record<ChangeKind, string> = { added: 'green', removed: 'red', changed: 'orange' };

// "What changed" in a schedule (comment 4): the list by Added, Removed and Changed, with "Effective from" above it.
// Shown before a manual edit is saved, in the import review, and in History.
interface Props {
  changes: readonly ScheduleChange[];
  effective?: string;
  /** Above the list, when several schedules are saved together. */
  heading?: string;
  /** The Admin's view: consultation hours changed too, but only the faculty member sees them. */
  hoursChanged?: boolean;
  emptyText?: string;
  /** The first day of the new schedule ('YYYY-MM-DD'), for "Old (until ...)" and "New (from ...)"; leave out when not known. */
  from?: string | null;
}

export default function ScheduleChangeList({ changes, effective, heading, hoursChanged, emptyText = 'Nothing changed.', from }: Props) {
  const side = sideLabels(from);
  const muted = useColorModeValue('gray.600', 'gray.400');
  const line = useColorModeValue('gray.200', 'whiteAlpha.300');
  return (
    <Box fontSize="sm" overflowWrap="anywhere">
      {heading && <Text fontWeight="700" mb={1}>{heading}</Text>}
      {effective && <Text mb={2}><b>Effective from:</b> {effective}</Text>}
      {KINDS.map((kind) => {
        const list = changes.filter((c) => c.kind === kind);
        if (!list.length) return null;
        return (
          <Box key={kind} mb={2}>
            <Badge colorScheme={COLORS[kind]} mb={1}>{KIND_NAMES[kind]} ({list.length})</Badge>
            <List spacing={1} pl={2} borderLeftWidth="2px" borderColor={line}>
              {list.map((change, i) => {
                const p = changeParts(change);
                if ('text' in p) return <ListItem key={i}>{p.text}</ListItem>;
                return (
                  <ListItem key={i}>
                    {p.name && <Text>{p.name}</Text>}
                    <Text color={muted}><b>{side.old}:</b> {p.was}</Text>
                    <Text><b>{side.new}:</b> {p.now}</Text>
                  </ListItem>
                );
              })}
            </List>
          </Box>
        );
      })}
      {hoursChanged && <Text color={muted}>Consultation hours also changed. Only the faculty member can see them.</Text>}
      {!changes.length && !hoursChanged && <Text color={muted}>{emptyText}</Text>}
    </Box>
  );
}

/** Under a History entry: the count and the date, with the list behind a button. A printout shows the whole list. */
export function EventChangeList({ info }: { info: EventChanges }) {
  const [open, setOpen] = useState(false);
  const muted = useColorModeValue('gray.600', 'gray.400');
  const { changes, effective, scheduleName, hoursChanged, fromDay } = info;
  const count = changes && (changes.length ? changeSummary(changes) : hoursChanged ? 'Consultation hours changed' : 'Nothing changed');
  return (
    <Box pb={2}>
      <Text fontSize="xs" color={muted}>{[scheduleName, count, effective.startsWith('when ') ? `Effective ${effective}` : `Effective from ${effective}`].filter(Boolean).join(' · ')}</Text>
      {changes && changes.length > 0 && (
        <>
          <Button className="no-print" size="xs" variant="link" colorScheme="blue" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide what changed' : 'Show what changed'}
          </Button>
          <Box mt={1} display={open ? 'block' : 'none'} sx={{ '@media print': { display: 'block' } }}>
            <ScheduleChangeList changes={changes} hoursChanged={hoursChanged} from={fromDay} />
          </Box>
        </>
      )}
    </Box>
  );
}
