import type { FormEvent } from 'react';
import {
  Box, Button, FormControl, HStack, FormLabel, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay,
  Select, Text, Textarea, VStack, useColorModeValue,
} from '@chakra-ui/react';
import type { Slot } from '../utils/weekGrid';
import { TERMS } from '../utils/terms';

// The confirm step after a student clicks a calendar cell: shows the chosen hour and its length, and asks for the
// purpose of the meeting. The parent owns the form state and the submit (it posts the request).
interface Props {
  isOpen: boolean;
  onClose: () => void;
  facultyName: string;
  slot: Slot | undefined;
  whenLabel: string;          // e.g. "Tue, Nov 3 · 9:00 AM – 10:00 AM"
  purposeOptions: string[];
  purpose: string;
  onPurposeChange: (value: string) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  isSubmitting: boolean;
  onSubmit: (e: FormEvent) => void;
  // An approved session for the same purpose, same day, at another time with seats left (never shows names).
  offers?: { groupId: string; time: string; duration: number; seatsLeft: number }[];
  onJoin?: (groupId: string) => void;
  onViewOffer?: (groupId: string) => void;
  formatTime?: (hhmm: string) => string;
}

export default function BookingConfirmModal({
  isOpen, onClose, facultyName, slot, whenLabel, purposeOptions, purpose, onPurposeChange, reason, onReasonChange, isSubmitting, onSubmit, offers = [], onJoin, onViewOffer, formatTime = (t) => t,
}: Props) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const offerBg = useColorModeValue('yellow.50', 'whiteAlpha.100');
  const label = (t: string) => <Text fontSize="xs" fontWeight="700" color={muted} textTransform="uppercase" mb="2px">{t}</Text>;

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!isSubmitting) onClose(); }} isCentered>
      <ModalOverlay />
      <ModalContent>
        <ModalHeader pr={12}>Request this consultation appointment</ModalHeader>
        <ModalCloseButton isDisabled={isSubmitting} />
        <form onSubmit={onSubmit}>
          <ModalBody>
            <VStack align="stretch" spacing={4}>
              <Box>{label(TERMS.facultyLabel)}<Text fontSize="sm">{facultyName}</Text></Box>
              <Box>{label('When')}<Text fontSize="sm">{whenLabel}</Text></Box>
              <Box>
                {label('Length')}
                <Text fontSize="sm">{slot ? `${slot.duration} minutes` : ''}</Text>
                <Text fontSize="xs" color={muted}>The faculty member can shorten it when approving.</Text>
              </Box>
              {slot && slot.pending > 0 && (
                <Text fontSize="xs" color={muted}>{slot.pending} other {slot.pending === 1 ? 'student has' : 'students have'} already requested this hour. The {TERMS.faculty} {TERMS.answerRule}.</Text>
              )}
              <FormControl isRequired>
                <FormLabel>{TERMS.purpose}</FormLabel>
                <Select placeholder="Select your Purpose" value={purpose} onChange={(e) => onPurposeChange(e.target.value)}>
                  {purposeOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                </Select>
                {purpose === 'Others' && (
                  <Textarea mt={2} placeholder="Please type your Purpose..." value={reason} onChange={(e) => onReasonChange(e.target.value)} />
                )}
              </FormControl>
              {purpose !== 'Others' && offers.length > 0 && onJoin && offers.map(o => (
                <Box key={o.groupId} p={3} borderWidth="1px" borderColor="yellow.400" borderRadius="md" bg={offerBg}>
                  <Text fontSize="sm">A consultation appointment for {purpose} is already Approved at {formatTime(o.time)} ({o.seatsLeft} {o.seatsLeft === 1 ? 'spot' : 'spots'} left). You can join it, or keep your own time and submit below.</Text>
                  <HStack mt={2} spacing={2}>
                    <Button size="sm" variant="outline" onClick={() => onJoin(o.groupId)} isDisabled={isSubmitting}>Join this consultation</Button>
                    {onViewOffer && <Button size="sm" variant="ghost" onClick={() => onViewOffer(o.groupId)} isDisabled={isSubmitting}>View Details</Button>}
                  </HStack>
                </Box>
              ))}
            </VStack>
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" mr={3} onClick={onClose} isDisabled={isSubmitting}>Back to calendar</Button>
            <Button type="submit" colorScheme="blue" isLoading={isSubmitting}>Submit request</Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
