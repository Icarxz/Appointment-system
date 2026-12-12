import { useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Flex, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter, ModalHeader, ModalOverlay,
  Text, VStack, useColorModeValue,
} from '@chakra-ui/react';
import HistoryToolbar from './HistoryToolbar';
import ConsultationPrintForm from './ConsultationPrintForm';
import type { ConsultationEntry } from './ConsultationPrintForm';
import { newPeriod, periodRange } from '../utils/periods.ts';
import type { Period } from '../utils/periods.ts';
import { useTermCalendar } from '../utils/useTermCalendar.ts';
import { MAX_FORMS, buildWeeklyForms, termLine } from '../utils/consultationForms.ts';
import type { WeeklyForm } from '../utils/consultationForms.ts';

// Choose the weeks, see which forms will be made, then print them: one Students' Consultation Form
// per week (one PDF page each when saved as PDF). The same dialog for the Faculty's own log and the
// Admin's per-faculty print, so both give the same forms.

// body.printing-forms leaves everything but the forms out of the print (index.css).
// An empty page title keeps title text out of the browser's page header.
function printWeeklyForms() {
  const previousTitle = document.title;
  document.title = ' ';
  document.body.classList.add('printing-forms');
  window.addEventListener('afterprint', () => {
    document.title = previousTitle;
    document.body.classList.remove('printing-forms');
  }, { once: true });
  window.print();
}

export default function ConsultationFormsDialog({ isOpen, onClose, facultyName, entries, note = '', startPeriod }: {
  isOpen: boolean;
  onClose: () => void;
  facultyName: string;
  entries: ConsultationEntry[];
  note?: string; // e.g. "Only consultations that match the filters on this page are included."
  startPeriod?: Period; // the period chosen on the page: the dialog opens on it
}) {
  const { calendar, failed: calendarFailed } = useTermCalendar();
  const [period, setPeriod] = useState(() => newPeriod('week'));
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen && startPeriod) setPeriod(startPeriod);
  }
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [printForms, setPrintForms] = useState<WeeklyForm<ConsultationEntry>[]>([]);
  const muted = useColorModeValue('gray.600', 'gray.300');
  const listBorder = useColorModeValue('gray.200', 'whiteAlpha.300');

  const range = periodRange(period, calendar);
  const waitingForSemesters = period.kind === 'semester' && !calendar.length && !calendarFailed;
  const result = useMemo(
    () => buildWeeklyForms(entries, { from: range.from, to: range.to }, calendar, { includeEmpty }),
    [entries, range.from, range.to, calendar, includeEmpty],
  );
  const canPrint = !waitingForSemesters && !result.overCap && result.forms.length > 0;
  const weekCount = new Set(result.forms.map((form) => form.from)).size;

  const print = () => {
    setPrintForms(result.forms);
    onClose();
    window.addEventListener('afterprint', () => setPrintForms([]), { once: true });
    setTimeout(printWeeklyForms, 350); // let the dialog close and the forms render first
  };

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} size="2xl" scrollBehavior="inside">
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Print consultation forms</ModalHeader>
          <ModalCloseButton />
          <ModalBody>
            <VStack align="stretch" spacing={4}>
              <Text fontSize="sm" color={muted}>
                Each week of saved consultations becomes one Students' Consultation Form, with the week and school term filled in.
              </Text>
              <HistoryToolbar period={period} onChange={setPeriod} calendar={calendar} calendarFailed={calendarFailed}
                dateBasis="Consultations are placed in weeks by their scheduled date." />
              <Checkbox isChecked={includeEmpty} onChange={(event) => setIncludeEmpty(event.target.checked)}>
                Include weeks with no consultations
              </Checkbox>
              {note && <Text fontSize="sm">{note}</Text>}
              {calendarFailed && <Text fontSize="sm" color="orange.500">The term calendar could not be loaded, so the School Term line will be left blank.</Text>}

              <Box>
                {waitingForSemesters ? (
                  <Text fontSize="sm" color={muted}>Loading semesters…</Text>
                ) : result.overCap ? (
                  <Text fontSize="sm" color="red.500" role="alert">
                    This range makes {result.total} forms. Up to {MAX_FORMS} can be printed at once, so pick a shorter range.
                  </Text>
                ) : !result.forms.length ? (
                  <Text fontSize="sm" color={muted}>No saved consultations in {range.label}. Pick another period{includeEmpty ? '' : ', or include empty weeks'}.</Text>
                ) : (
                  <>
                    <Text fontWeight="semibold" mb={2} aria-live="polite">
                      {result.forms.length} {result.forms.length === 1 ? 'form' : 'forms'}
                      {result.forms.length !== weekCount ? ` for ${weekCount} ${weekCount === 1 ? 'week' : 'weeks'}` : ''}
                    </Text>
                    <Box maxH="240px" overflowY="auto" borderWidth="1px" borderColor={listBorder} borderRadius="md">
                      {result.forms.map((form) => (
                        <Flex key={form.key} justify="space-between" gap={3} px={3} py={2} fontSize="sm" borderBottomWidth="1px" borderColor={listBorder} _last={{ borderBottomWidth: 0 }}>
                          <Box>
                            <Text fontWeight="medium">{form.scheduleLabel}</Text>
                            <Text fontSize="xs" color={muted}>{termLine(form.term) || 'No school term'}</Text>
                          </Box>
                          <Box textAlign="right" flexShrink={0}>
                            <Text>{form.entries.length} {form.entries.length === 1 ? 'consultation' : 'consultations'}</Text>
                            {form.sheetCount > 1 && <Text fontSize="xs" color={muted}>Sheet {form.sheet} of {form.sheetCount}</Text>}
                          </Box>
                        </Flex>
                      ))}
                    </Box>
                  </>
                )}
              </Box>
              <Text fontSize="xs" color={muted}>
                In the print window, choose Landscape and Save as PDF for one PDF with a page per form. If the date or web address appears at the edge of the page, turn off Headers and footers under More settings.
              </Text>
            </VStack>
          </ModalBody>
          <ModalFooter gap={2}>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button colorScheme="blue" onClick={print} isDisabled={!canPrint}>
              {canPrint ? `Print ${result.forms.length} ${result.forms.length === 1 ? 'form' : 'forms'}` : 'Print'}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
      <ConsultationPrintForm facultyName={facultyName} forms={printForms} />
    </>
  );
}
