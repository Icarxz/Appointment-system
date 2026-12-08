import { useState } from 'react';
import { Button, HStack, Text, VStack, useToast } from '@chakra-ui/react';
import { authFetch } from './authFetch';
import ConfirmAction from './ConfirmAction';
import type { ConfirmConfig } from './ConfirmAction';
import { friendlyError, responseError } from '../utils/friendlyError';
import { acceptLabel, clock, isOfferOpen, studentOfferLine } from '../utils/offers';
import type { OfferFields } from '../utils/offers';

interface Props {
  apt: OfferFields & { _id: string };
  /** Called after the student answered, so the page reloads the request. */
  onChanged: () => void;
  muted?: string;
}

// Doc 5 (Q4 A): the student's answer to a different time the professor offered, on the My Requests row and in the
// details drawer: "New time offered: 3:30 PM. Please answer by 2:30 PM." with "Accept 3:30 PM" and "Decline".
// Declining closes the request (Offer declined), so it asks first. Renders nothing when no offer waits.
export default function OfferAnswer({ apt, onChanged, muted }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<'' | 'accept' | 'decline'>('');
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null);
  if (!isOfferOpen(apt)) return null;
  const offeredAt = clock(apt.offer?.time);

  const answer = async (kind: 'accept' | 'decline') => {
    setBusy(kind);
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/appointment/${apt._id}/offer/${kind}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw responseError(res, data.error || 'Could not send your answer. Please try again.');
      toast({
        title: kind === 'accept' ? `Accepted ${offeredAt}` : 'Offer declined',
        description: kind === 'accept' ? 'Your consultation is approved for the new time.' : 'The request is closed. You can choose another slot.',
        status: 'success', position: 'top',
      });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not send your answer', description: friendlyError(e, 'Could not send your answer. Please try again.'), status: 'error', position: 'top', duration: 7000, isClosable: true });
      onChanged(); // the offer may have closed or been withdrawn meanwhile: show the current state
    }
    setBusy('');
  };

  return (
    <VStack align="start" spacing={1} mt={1}>
      <Text fontSize="xs" fontWeight="600" color={muted}>{studentOfferLine(apt)}</Text>
      <HStack spacing={2}>
        <Button size="xs" colorScheme="green" isLoading={busy === 'accept'} isDisabled={!!busy} onClick={() => answer('accept')}>{acceptLabel(apt)}</Button>
        <Button size="xs" variant="outline" colorScheme="red" isLoading={busy === 'decline'} isDisabled={!!busy}
          onClick={() => setConfirm({
            title: 'Decline the offered time?',
            body: `Your request will be closed as "Offer declined". You can choose another slot afterwards.`,
            confirmLabel: 'Decline',
            cancelLabel: 'Back',
            run: () => answer('decline'),
          })}>Decline</Button>
      </HStack>
      <ConfirmAction config={confirm} onClose={() => setConfirm(null)} />
    </VStack>
  );
}
