import { Box, Heading, ListItem, SimpleGrid, Text, UnorderedList, useColorModeValue } from '@chakra-ui/react';
import { accessFor } from '../utils/roleAccess.ts';
import { ROLE_LABELS, rolePeriodText, roleTimeline } from '../utils/roleTimeline.ts';
import type { RoleChange } from '../utils/roleTimeline.ts';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' });

interface Props { role: string; acceptsConsultations?: boolean; activatedAt?: string | null; roleChanges?: RoleChange[] }

// My Profile: what this person's role can open and cannot do, and the roles the account has had.
export default function RoleAccessCard({ role, acceptsConsultations, activatedAt, roleChanges }: Props) {
  const cardBg = useColorModeValue('#ffffff', '#111d30');
  const border = useColorModeValue('#dde3ec', '#1e3048');
  const text = useColorModeValue('#0f2240', '#e8f0fe');
  const muted = useColorModeValue('#5b6f8f', '#8fa6c4');
  const { pages, limits } = accessFor(role, acceptsConsultations);
  const roles = roleTimeline(role, activatedAt, roleChanges || []);

  return (
    <Box bg={cardBg} p={6} mt={5} borderRadius="lg" borderWidth="1px" borderColor={border} shadow="sm" maxW="720px" color={text}>
      <Heading as="h3" size="sm" mb={1}>What you can access</Heading>
      <Text fontSize="sm" color={muted} mb={4}>Your role is {ROLE_LABELS[role] || role}. These are the pages in your menu.</Text>
      <SimpleGrid as="ul" listStyleType="none" columns={{ base: 1, sm: 2 }} spacingX={6} spacingY={3} m={0}>
        {pages.map(({ page, use }) => (
          <Box as="li" key={page}>
            <Text fontSize="sm" fontWeight="semibold">{page}</Text>
            <Text fontSize="sm" color={muted}>{use}</Text>
          </Box>
        ))}
      </SimpleGrid>

      <Heading as="h4" size="xs" mt={5} mb={2}>Limits of your role</Heading>
      <UnorderedList fontSize="sm" spacing={1}>
        {limits.map((limit) => <ListItem key={limit}>{limit}</ListItem>)}
      </UnorderedList>

      <Heading as="h4" size="xs" mt={5} mb={2}>Your roles</Heading>
      <UnorderedList fontSize="sm" spacing={1}>
        {[...roles].reverse().map((period, index) => <ListItem key={index}>{rolePeriodText(period, day)}</ListItem>)}
      </UnorderedList>
      {roles.length > 1 && <Text fontSize="sm" color={muted} mt={2}>Your consultations from earlier roles are still in History.</Text>}
    </Box>
  );
}
