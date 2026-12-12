import { createPortal } from 'react-dom';
import { Heading, HStack, Table, Tbody, Td, Text, Th, Thead, Tr, VStack } from '@chakra-ui/react';
import { formatDate } from './dateUtils';
import { ROWS_PER_SHEET, termLine } from '../utils/consultationForms.ts';
import type { WeeklyForm } from '../utils/consultationForms.ts';

// The "STUDENTS' CONSULTATION FORM" (VAA-FM-035) that is printed or saved as PDF: one sheet per week
// (see utils/consultationForms.ts). ONE component for the Faculty and the Admin, so both print exactly
// the same pages. The layout rules are in index.css under #printable-log. It is invisible on screen.

export interface ConsultationEntry {
  _id?: string;
  date?: string;
  time?: string;
  studentName?: string;
  studentSection?: string;
  studentId?: { gender?: string } | string | null;
  casePresented?: string;
  interventionTaken?: string;
  [key: string]: unknown;
}

const gender = (entry?: ConsultationEntry) =>
  entry && entry.studentId && typeof entry.studentId === 'object' ? entry.studentId.gender || '' : '';

function ConsultationSheet({ facultyName, form }: { facultyName: string; form: WeeklyForm<ConsultationEntry> }) {
  const term = termLine(form.term);
  return (
    <div className="consultation-print-form" style={{ background: 'white', color: 'black' }}>
      <VStack spacing={0} mb={2} className="consultation-print-heading">
        <Text fontSize="xs">Republic of the Philippines</Text>
        <Text fontSize="xs" fontWeight="bold">UNIVERSITY OF ANTIQUE</Text>
        <Text fontSize="xs">Sibalom, Antique</Text>
        {/* black: a title without a colour turns almost white on a computer with a dark Windows theme */}
        <Heading size="sm" mt={1} letterSpacing="wide" color="black">STUDENTS' CONSULTATION FORM</Heading>
      </VStack>

      <HStack justifyContent="space-between" align="start" mb={2} fontSize="xs" className="consultation-print-meta">
        <VStack align="start" spacing={0}>
          <Text>Name of Faculty: <b>{facultyName}</b></Text>
          <Text>School Term: {term ? <b>{term}</b> : '__________ Sem, AY __________'}</Text>
        </VStack>
        <Text>Consultation Schedule: <b>{form.scheduleLabel}</b></Text>
      </HStack>

      <Table className="consultation-print-table" size="sm" variant="simple" border="1px solid black">
        <Thead>
          <Tr>
            <Th color="black" border="1px solid black">Name of Student/Advisee</Th>
            <Th color="black" border="1px solid black">Gender</Th>
            <Th color="black" border="1px solid black">Course and Year</Th>
            <Th color="black" border="1px solid black">Date</Th>
            <Th color="black" border="1px solid black">Case Presented</Th>
            <Th color="black" border="1px solid black">Intervention/Action Taken</Th>
          </Tr>
        </Thead>
        <Tbody>
          {Array.from({ length: ROWS_PER_SHEET }).map((_, i) => {
            const entry = form.entries[i];
            const row = form.firstRow + i;
            return (
              <Tr key={i} height="21px">
                <Td border="1px solid black" p={1} fontSize="xs">{entry ? `${row}. ${entry.studentName || ''}` : `${row}.`}</Td>
                <Td border="1px solid black" p={1} fontSize="xs">{gender(entry)}</Td>
                <Td border="1px solid black" p={1} fontSize="xs">{entry?.studentSection || ''}</Td>
                <Td border="1px solid black" p={1} fontSize="xs">{entry?.date ? formatDate(entry.date) : ''}</Td>
                <Td border="1px solid black" p={1} fontSize="xs" whiteSpace="pre-wrap">{entry?.casePresented || ''}</Td>
                <Td border="1px solid black" p={1} fontSize="xs" whiteSpace="pre-wrap">{entry?.interventionTaken || ''}</Td>
              </Tr>
            );
          })}
        </Tbody>
      </Table>

      <HStack justifyContent="space-between" mt={4} fontSize="xs">
        <Text>VAA-FM-035</Text>
        {form.sheetCount > 1 && <Text>Sheet {form.sheet} of {form.sheetCount}</Text>}
        <Text>Rev.1/01-15-20</Text>
      </HStack>
    </div>
  );
}

// Every weekly sheet, one per printed page. It is placed directly in <body> so that, while
// body.printing-forms is set, everything else can be left out of the print and the sheets
// flow page after page (index.css).
export default function ConsultationPrintForm({ facultyName, forms }: { facultyName: string; forms: WeeklyForm<ConsultationEntry>[] }) {
  if (!forms.length) return null;
  return createPortal(
    <div id="printable-log" className="print-only">
      {forms.map((form) => <ConsultationSheet key={form.key} facultyName={facultyName} form={form} />)}
    </div>,
    document.body,
  );
}
