import { useRef, useState } from 'react';
import {
  AlertDialog, AlertDialogOverlay, AlertDialogContent, AlertDialogHeader, AlertDialogBody, AlertDialogFooter, Button,
  Box, FormControl, FormLabel, Input, Text, VStack, Alert, AlertIcon, Flex,
} from '@chakra-ui/react';
import { coveredDialog, itemLine, itemNote } from '../utils/noticeCovered';
import type { CoverSource, CoveredItem } from '../utils/noticeCovered';

export interface CoveredConfig {
  source: CoverSource;
  items: CoveredItem[];
  defaultReason: string;
  /** The server said the list changed since the faculty member last saw it. */
  changed?: boolean;
  /** Runs with the choice; the dialog closes first. */
  run: (choice: 'CANCEL' | 'KEEP', reason: string) => void;
}

// Doc 5 F4: before a meeting or leave goes up (Post a Notice, or Set Status In a Meeting / On Leave), the faculty member
// sees the consultation appointments it covers and chooses: "… and cancel these N" (one reason), "Back", or "… anyway".
// Back is focused first, so Enter never posts by accident.
export default function CoveredAppointmentsDialog({ config, onClose }: { config: CoveredConfig | null; onClose: () => void }) {
  // A new list starts fresh, with the reason filled in again.
  return config ? <CoveredDialogBody key={config.items.map(x => x._id).join(',') + String(config.changed)} config={config} onClose={onClose} /> : null;
}

function CoveredDialogBody({ config, onClose }: { config: CoveredConfig; onClose: () => void }) {
  const backRef = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState(config.defaultReason || '');
  const words = coveredDialog(config.source, config.items);
  const choose = (choice: 'CANCEL' | 'KEEP') => { const run = config.run; const r = reason.trim(); onClose(); run(choice, r); };

  return (
    <AlertDialog isOpen leastDestructiveRef={backRef} onClose={onClose} isCentered motionPreset="scale" size="lg" scrollBehavior="inside">
      <AlertDialogOverlay>
        <AlertDialogContent mx={4}>
          <AlertDialogHeader>{words.title}</AlertDialogHeader>
          <AlertDialogBody fontSize="sm">
            {config.changed && (
              <Alert status="warning" borderRadius="md" mb={3} fontSize="sm"><AlertIcon />The list changed since you opened it. Check it again.</Alert>
            )}
            <Text mb={3}>{words.intro}</Text>
            <VStack spacing={2} alignItems="stretch" mb={4}>
              {config.items.map(item => (
                <Box key={item._id} p={2} borderWidth="1px" borderRadius="md">
                  <Text fontWeight="600">{itemLine(item)}</Text>
                  <Text fontSize="xs" opacity={0.8}>{itemNote(item)}</Text>
                </Box>
              ))}
            </VStack>
            {words.cancelLabel && (
              <FormControl>
                <FormLabel fontSize="sm">Reason for cancelling (the students see it)</FormLabel>
                <Input maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
              </FormControl>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <Flex gap={2} wrap="wrap" justify="flex-end" w="100%">
              <Button ref={backRef} variant="ghost" onClick={onClose}>{words.backLabel}</Button>
              <Button variant="outline" colorScheme="blue" onClick={() => choose('KEEP')}>{words.keepLabel}</Button>
              {words.cancelLabel && (
                <Button colorScheme="red" isDisabled={!reason.trim()} onClick={() => choose('CANCEL')}>{words.cancelLabel}</Button>
              )}
            </Flex>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialogOverlay>
    </AlertDialog>
  );
}
