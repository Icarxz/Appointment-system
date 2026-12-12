import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  Box, Button, Checkbox, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Text, VStack, useColorModeValue,
} from '@chakra-ui/react';
import { defaultPicks } from '../utils/groupMates';
import type { GroupOptions } from '../utils/groupMates';
import type { RequestRow } from './appointmentStatus';

// The faculty member approves 2 or 3 matching requests as one group session, or adds waiting students to a session that is
// already approved. Mount it only while it is open: the checked students start fresh each time.

interface Props {
  apt: RequestRow;             // the row it was opened from
  options: GroupOptions;
  requests: RequestRow[];
  whenLabel: string;
  timePickers: ReactNode;      // start and length, shown only when a new group starts (a session keeps its own)
  isSaving: boolean;
  onClose: () => void;
  onApprove: (ids: string[]) => void;
}

export default function ApproveTogetherModal({ apt, options, requests, whenLabel, timePickers, isSaving, onClose, onApprove }: Props) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const [picked, setPicked] = useState(() => defaultPicks(apt._id, options.pendingIds, options.seatsLeft));
  const adding = options.groupIds.length > 0;
  const byId = new Map(requests.map((r) => [r._id, r]));
  const rowsOf = (ids: string[]) => ids.flatMap((id) => { const r = byId.get(id); return r ? [r] : []; });
  const person = (r: RequestRow) => `${r.studentName || 'Unknown'}${r.studentSection ? ` (${r.studentSection})` : ''}`;
  const full = picked.length >= options.seatsLeft;
  const enough = picked.length >= (adding ? 1 : 2);
  const label = (text: string) => <Text fontSize="xs" fontWeight="700" color={muted} textTransform="uppercase" mb={1}>{text}</Text>;
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return (
    <Modal isOpen onClose={() => { if (!isSaving) onClose(); }} isCentered scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent mx={3}>
        <ModalHeader>{adding ? 'Add to group session' : 'Approve together'}</ModalHeader>
        <ModalCloseButton isDisabled={isSaving} />
        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Text fontSize="sm">The students you choose share one consultation. Each student keeps a separate appointment and record.</Text>
            <Box>{label('When')}<Text fontSize="sm">{whenLabel}</Text></Box>
            <Box>{label('Purpose')}<Text fontSize="sm" overflowWrap="anywhere">{apt.reason}</Text></Box>
            {adding && (
              <Box>
                {label('Already in this session')}
                {rowsOf(options.groupIds).map((r) => <Text key={r._id} fontSize="sm">{person(r)}{r.status === 'PENDING' ? ', pending' : ''}</Text>)}
              </Box>
            )}
            <Box role="group" aria-label="Students to approve">
              {label('Students to approve')}
              <VStack align="stretch" spacing={2}>
                {rowsOf([apt._id, ...options.pendingIds]).map((r) => (
                  <Checkbox key={r._id} isChecked={picked.includes(r._id)} isDisabled={isSaving || (full && !picked.includes(r._id))} onChange={() => toggle(r._id)}>
                    <Text as="span" fontSize="sm">{person(r)}</Text>
                  </Checkbox>
                ))}
              </VStack>
              <Text fontSize="xs" color={muted} mt={2}>A group session can have up to 3 students. Requests you leave out stay pending.</Text>
            </Box>
            {!adding && timePickers && <Box>{label('Start time and length')}{timePickers}</Box>}
          </VStack>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" mr={3} onClick={onClose} isDisabled={isSaving}>Cancel</Button>
          <Button colorScheme="green" isLoading={isSaving} isDisabled={!enough} onClick={() => onApprove(picked)}>
            Approve {picked.length} {picked.length === 1 ? 'student' : 'students'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
