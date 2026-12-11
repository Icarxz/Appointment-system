import {
  Box, Button, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Text, VStack, useColorModeValue,
} from '@chakra-ui/react';
import { TERMS } from '../utils/terms';

// "View Details" for an approved consultation that other students may join (up to 3). It shows only what a student may
// see: the professor, when, the length, the Purpose of Meeting and the seats left. Never a student's name.
export interface SessionView {
  groupId: string;
  whenLabel: string;   // e.g. "Tue, Dec 1 · 1:00 PM – 2:00 PM"
  duration: number;
  reason: string;
  seatsLeft: number;
}

interface Props {
  session: SessionView | null;
  facultyName: string;
  isSubmitting: boolean;
  onClose: () => void;               // "Back"
  onJoin: (groupId: string) => void; // "Join this consultation"
}

export default function GroupSessionModal({ session, facultyName, isSubmitting, onClose, onJoin }: Props) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const label = (t: string) => <Text fontSize="xs" fontWeight="700" color={muted} textTransform="uppercase" mb="2px">{t}</Text>;
  return (
    <Modal isOpen={!!session} onClose={() => { if (!isSubmitting) onClose(); }} isCentered>
      <ModalOverlay />
      <ModalContent>
        <ModalHeader>Consultation appointment details</ModalHeader>
        <ModalCloseButton isDisabled={isSubmitting} />
        {session && (
          <>
            <ModalBody>
              <VStack align="stretch" spacing={4}>
                <Box>{label(TERMS.facultyLabel)}<Text fontSize="sm">{facultyName}</Text></Box>
                <Box>{label('When')}<Text fontSize="sm">{session.whenLabel}</Text></Box>
                <Box>{label('Length')}<Text fontSize="sm">{session.duration} minutes</Text></Box>
                <Box>{label(TERMS.purpose)}<Text fontSize="sm">{session.reason}</Text></Box>
                <Box>
                  {label('Spots left')}
                  <Text fontSize="sm">{session.seatsLeft > 0 ? `${session.seatsLeft} of 3` : 'None. This group session is full.'}</Text>
                  <Text fontSize="xs" color={muted}>Students who join share the same time and Purpose. The faculty member approves or rejects each request.</Text>
                </Box>
              </VStack>
            </ModalBody>
            <ModalFooter>
              <Button variant="ghost" mr={3} onClick={onClose} isDisabled={isSubmitting}>Back</Button>
              <Button colorScheme="blue" isLoading={isSubmitting} isDisabled={session.seatsLeft <= 0} onClick={() => onJoin(session.groupId)}>Join this consultation</Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
