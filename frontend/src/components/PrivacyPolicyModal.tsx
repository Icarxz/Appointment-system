import {
  Modal, ModalOverlay, ModalContent, ModalHeader, ModalCloseButton, ModalBody,
  VStack, Text, Button, Box, useColorModeValue,
} from '@chakra-ui/react';

// The Privacy Policy dialog, shared by the landing page and the dashboards' profile form.
export default function PrivacyPolicyModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const headingColor = useColorModeValue('#08305a', 'white');
  const bodyColor = useColorModeValue('#3c5a78', 'gray.300');
  const modalBg = useColorModeValue('white', 'gray.800');
  return (
      <Modal isOpen={isOpen} onClose={onClose} size="xl" isCentered scrollBehavior="inside">
        <ModalOverlay backdropFilter="blur(4px)" />
        <ModalContent borderRadius="2xl" bg={modalBg}>
          <ModalHeader color={headingColor}>Privacy Policy</ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={6}>
            <VStack align="stretch" spacing={4} fontSize="sm" color={bodyColor}>
              <Text>
                CCIS Sync is the consultation appointment system of the College of Computing and Information
                Sciences, University of Antique. This policy explains what personal information we collect,
                why, and who can see it, in line with the Data Privacy Act of 2012 (Republic Act No. 10173).
              </Text>

              <Box>
                <Text fontWeight="700" mb={1}>1. Information we collect</Text>
                <VStack align="stretch" spacing={1} pl={3}>
                  <Text>• Account details: full name, gender, University of Antique email address, role, your Google account ID, and a profile photo if you add one. Some of these may be entered by the System Administrator before you first log in.</Text>
                  <Text>• School details: School ID, program, year and section (students); Faculty ID, position, program and employment type (faculty).</Text>
                  <Text>• Consultation records: your requests (date, time and Purpose), the answer to each request, any reason given when a consultation is rejected, cancelled or missed, and, for completed consultations, the case presented, the action taken and any remarks.</Text>
                  <Text>• Faculty availability: class schedules, consultation hours, status, location, leave and meeting notices with their reasons, and personal calendar notes.</Text>
                  <Text>• Notifications, and a history of activity on your account, such as changes to your details, schedule and consultations.</Text>
                  <Text>• The times you log in and log out. A log out is recorded only when you choose Log out, not when you close the browser.</Text>
                </VStack>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>2. Why we collect it</Text>
                <Text>
                  To confirm who you are, let students request consultation appointments with faculty members, record
                  consultations that took place, show faculty availability, send reminders and notices, and produce
                  the consultation reports the college requires. Gender is shown beside names in some lists and on the
                  consultation form, can be used to filter those lists, and is counted in reports.
                </Text>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>3. Who can see your information</Text>
                <VStack align="stretch" spacing={1} pl={3}>
                  <Text>• Students see their own requests and consultation records. They also see each faculty member's name, gender, position, program, status, notices and their reasons, consultation hours, and the times that are taken by classes or other consultations. Student pages do not show class subjects, rooms, a faculty member's location, personal calendar notes, or the names of other students.</Text>
                  <Text>• Faculty members see the requests made to them, with the student's name, section, gender and Purpose, and the records of those consultations. Personal calendar notes are shown only to the faculty member who wrote them.</Text>
                  <Text>• The System Administrator creates and manages accounts and can see accounts, schedules, consultation records, reports and the activity history. The Dean can see accounts, schedules, consultation records and reports for the college. Both can see a faculty member's location. Only the System Administrator can see the times you log in and log out.</Text>
                  <Text>• We do not sell your information. We use outside services to run CCIS Sync, and they handle your information for that purpose: Google (log in), MongoDB Atlas (database), Render and Vercel (hosting), and Brevo or Gmail (sending email).</Text>
                </VStack>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>4. How we protect it</Text>
                <Text>
                  You log in with your University of Antique Google account. CCIS Sync does not ask for a password of
                  its own. What each person can see depends on their role, and you are logged out after 8 hours. Until
                  you log out, your browser keeps your name, role and log in details, so please log out on shared
                  computers. No system is perfectly secure.
                </Text>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>5. How long we keep it</Text>
                <Text>
                  We keep your information while your account is active and for as long as the college needs
                  consultation records for its reports and school records. Nothing is deleted automatically. If your
                  account is disabled, you can no longer log in, but your records are kept.
                </Text>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>6. Your rights</Text>
                <Text>
                  Under the Data Privacy Act you may ask to access your personal information, correct
                  inaccurate information, object to its processing, and request its removal or blocking
                  where the law allows. You may also file a complaint with the National Privacy Commission.
                </Text>
              </Box>

              <Box>
                <Text fontWeight="700" mb={1}>7. Contact</Text>
                <Text>
                  For privacy questions or requests, contact the CCIS office or the University's Data
                  Protection Officer. [Contact details to be provided by the college.]
                </Text>
              </Box>

              <Text fontSize="xs" color="gray.500">
                By checking the Privacy Policy box when you complete your profile or confirm your account details,
                you confirm that you have read this policy and consent to the collection and use of your
                information as described.
              </Text>
            </VStack>
            <Button mt={6} w="100%" colorScheme="blue" onClick={() => { onClose(); }}>
              Close
            </Button>
          </ModalBody>
        </ModalContent>
      </Modal>
  );
}
