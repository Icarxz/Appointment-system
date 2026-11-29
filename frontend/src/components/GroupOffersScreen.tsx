import { useCallback, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Box,
  Button,
  Container,
  Flex,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Input,
  Spinner,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Text,
  useToast,
  useColorModeValue,
} from '@chakra-ui/react';
import { SearchIcon } from '@chakra-ui/icons';
import { authFetch } from './authFetch';
import { formatTime } from './dateUtils';

const API = import.meta.env.VITE_API_URL;

interface GroupOffer {
  groupId: string;
  time: string;
  duration: number;
  seatsLeft: number;
}

// Faculty-facing screen for browsing open group consultation offers and joining one.
// GET  /api/faculty/group-offers?facultyId=&date=&time=&reason=  -> { offers: [{ groupId, time, duration, seatsLeft }] }
// POST /api/faculty/appointment                                  -> body { joinGroupId } copies date/time/duration/reason
export default function GroupOffersScreen() {
  const toast = useToast();
  const [facultyId, setFacultyId] = useState(localStorage.getItem('userId') || '');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [offers, setOffers] = useState<GroupOffer[]>([]);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState<string | null>(null); // groupId currently being joined

  const fetchOffers = useCallback(async () => {
    const params = new URLSearchParams();
    if (facultyId) params.set('facultyId', facultyId);
    if (date) params.set('date', date);
    if (time) params.set('time', time);
    if (reason) params.set('reason', reason);

    setLoading(true);
    try {
      const res = await authFetch(`${API}/api/faculty/group-offers?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Failed to load offers');
      setOffers(Array.isArray(data.offers) ? data.offers : []);
    } catch (err: any) {
      toast({
        title: 'Could not load offers',
        description: err instanceof Error ? err.message : String(err),
        status: 'error',
        duration: 6000,
        isClosable: true,
      });
      setOffers([]);
    } finally {
      setLoading(false);
    }
  }, [facultyId, date, time, reason, toast]);

  const joinGroup = async (groupId: string) => {
    setJoining(groupId);
    try {
      const res = await authFetch(`${API}/api/faculty/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinGroupId: groupId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Failed to join group');
      toast({
        title: 'Group joined',
        description: 'Appointment created from the approved session.',
        status: 'success',
        duration: 4000,
      });
      setJoining(null);
      fetchOffers();
    } catch (err: any) {
      toast({
        title: 'Could not join group',
        description: err instanceof Error ? err.message : String(err),
        status: 'error',
        duration: 6000,
        isClosable: true,
      });
      setJoining(null);
    }
  };

  const muted = useColorModeValue('#64748b', '#8fa6c4');
  const empty = offers.length === 0 && !loading;

  return (
    <Container maxW="6xl">
      <Box as="header" mb={8}>
        <HStack align="center" justify="space-between" mb={4}>
          <Box>
            <Heading fontSize="2xl" fontWeight="800" letterSpacing="-0.02em">
              Group Consultation Offers
            </Heading>
            <Text fontSize="sm" color={muted}>
              Browse open group sessions and join one to create an appointment. Date, time, duration
              and reason are copied from the approved session when you join.
            </Text>
          </Box>
          <Button leftIcon={<SearchIcon />} onClick={fetchOffers} isLoading={loading} isDisabled={loading}>
            Search offers
          </Button>
        </HStack>

        <Flex gap={3} flexWrap="wrap" align="end">
          <FormControl isDisabled={loading}>
            <FormLabel>Faculty ID</FormLabel>
            <Input
              value={facultyId}
              onChange={(e) => setFacultyId(e.target.value)}
              placeholder="e.g. FAC-001"
              isDisabled={loading}
            />
          </FormControl>
          <FormControl isDisabled={loading}>
            <FormLabel>Date</FormLabel>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} isDisabled={loading} />
          </FormControl>
          <FormControl isDisabled={loading}>
            <FormLabel>Time</FormLabel>
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} isDisabled={loading} />
          </FormControl>
          <FormControl isDisabled={loading}>
            <FormLabel>Reason contains</FormLabel>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. thesis"
              isDisabled={loading}
            />
          </FormControl>
        </Flex>
      </Box>

      {loading ? (
        <Box textAlign="center" py={12}>
          <Spinner />
        </Box>
      ) : empty ? (
        <Alert status="info" borderRadius="lg" my={2}>
          <AlertTitle>No matching offers</AlertTitle>
          <AlertDescription>
            Try adjusting the faculty ID, date, time or reason filter.
          </AlertDescription>
        </Alert>
      ) : (
        <TableContainer>
          <Table variant="striped" colorScheme="blue">
            <Thead>
              <Tr>
                <Th>Group ID</Th>
                <Th>Time</Th>
                <Th>Duration</Th>
                <Th>Seats left</Th>
                <Th>Action</Th>
              </Tr>
            </Thead>
            <Tbody>
              {offers.map((offer) => (
                <Tr key={offer.groupId}>
                  <Td>{offer.groupId}</Td>
                  <Td>{formatTime(offer.time)}</Td>
                  <Td>{offer.duration} min</Td>
                  <Td>{offer.seatsLeft}</Td>
                  <Td>
                    <Button
                      onClick={() => joinGroup(offer.groupId)}
                      isLoading={joining === offer.groupId}
                      isDisabled={joining === offer.groupId || offer.seatsLeft <= 0}
                    >
                      Join group
                    </Button>
                    {offer.seatsLeft <= 0 && <Text fontSize="xs" color={muted}>Full</Text>}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableContainer>
      )}
    </Container>
  );
}

