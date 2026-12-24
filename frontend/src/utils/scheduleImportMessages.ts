import type { ImportIssue, ImportParsed, ImportRow } from '../context/ImportSessionContext';
import { DAY_SHORT } from './daySettings.ts';

/** The one yellow line of an import review (owner decision, Dec 15, 2026). Anything that is not about words or times has its
 *  own short message below, and what blocks the import stays red. */
export const IMPORT_CHECK_LINE = 'Please double-check the subject names and times before saving.';
export const IMPORT_BLOCKING_ACTION = 'Fix this before you can continue.';

/** CCIS Sync 11: a PDF already imported for another account is refused by the server (code FILE_ALREADY_IMPORTED). The server
 *  writes the text, because only the Admin may be told whose file it is; this is the faculty / Dean wording if none came. */
export const FILE_USED_ELSEWHERE = 'This file was already imported for another account. If it is your schedule, contact the System Administrator.';
export function fileRefusal(data: { code?: unknown; error?: unknown } | null | undefined): string {
  if (!data || data.code !== 'FILE_ALREADY_IMPORTED') return '';
  return typeof data.error === 'string' && data.error.trim() ? data.error : FILE_USED_ELSEWHERE;
}
/** The same file imported again for the same account: a note only (owner, Dec 19, 2026). */
export const sameFileNote = (effectivityDate: string): string =>
  `This exact PDF was already imported for this account${effectivityDate ? ` (schedule effective ${effectivityDate})` : ''}. You can still continue.`;
/** Several PDFs at once: the same file twice in the list. The later one is blocked. */
export const DUPLICATE_IN_BATCH = 'This is the same file as another PDF in this list. Remove one of them.';
export function duplicateInBatch(items: { id: string; fileHash: string }[], item: { id: string; fileHash: string }): boolean {
  if (!item.fileHash) return false;
  const first = items.find(i => i.fileHash === item.fileHash);
  return !!first && first.id !== item.id;
}

/** Why a chosen file cannot be uploaded, or '' when it can. Same size limit as backend/utils/pdfUpload.js. */
export function pdfFileProblem(file: Pick<File, 'name' | 'type' | 'size'>): string {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return 'Choose a PDF file.';
  return file.size > 4500000 ? 'That PDF is larger than 4.5 MB.' : '';
}

function rowTime(row?: ImportRow): string {
  if (!row) return 'this time';
  return `${DAY_SHORT[row.dayOfWeek] || 'Unknown day'} ${row.startTime} to ${row.endTime}`;
}

/** Doc 11: the printed name could not be read, so it was not checked (a notice, not a block). name '' = the person's own schedule. */
export function unreadableNameNote(name: string): string {
  return `The printed name could not be read, so it was not checked. Make sure this is ${name ? `${name}'s` : 'your'} schedule.`;
}

export function blockingIssueMessage(issue: ImportIssue, row?: ImportRow): string {
  const message = issue.message.toLowerCase();
  switch (issue.code) {
    case 'IDENTITY_MISMATCH':
      return 'This document does not match the selected faculty account. Choose the correct account or a different PDF.';
    case 'IDENTITY_NOT_CONFIRMED':
      return 'Confirm that this document belongs to the selected faculty member.';
    case 'CLASS_INVALID':
      if (message.includes('overlap') || message.includes('approved consultation')) {
        return `Move or remove the class at ${rowTime(row)}; it overlaps another class or an approved consultation.`;
      }
      if (message.includes('subject is required')) return `Add a subject to the class at ${rowTime(row)}.`;
      if (message.includes('room is required')) return `Add a room to the class at ${rowTime(row)}.`;
      if (message.includes('day must')) return 'Choose a valid day for this class.';
      if (message.includes('start and end must') || message.includes('times must')) return 'Choose valid start and end times on 30-minute steps.';
      if (message.includes('fall between')) return 'Keep this class between 7:00 AM and 7:00 PM.';
      if (message.includes('end time must')) return 'Set the end time after the start time.';
      return `Update the class at ${rowTime(row)} and check it again.`;
    case 'CONSULT_DAY':
      return 'Move consultation hours to Monday through Friday.';
    case 'CONSULT_TIME':
      return 'Choose valid start and end times on 30-minute steps.';
    case 'CONSULT_RANGE':
      return 'Keep consultation hours between 7:00 AM and 7:00 PM.';
    case 'CONSULT_ORDER':
      return 'Set the end time after the start time.';
    case 'CONSULT_OVERLAP':
      return `Move or remove the consultation block at ${rowTime(row)}; it overlaps another consultation block.`;
    case 'CONSULT_CLASS_OVERLAP':
      return `Move or remove the consultation block at ${rowTime(row)}; it overlaps a class.`;
    case 'NEW_SCHEDULE_NAME':
    case 'NEW_SCHEDULE_LIMIT':
    case 'CLASS_IN_OTHER_SCHEDULE': // Doc 11: the server's words already leave out another account's name for a faculty member or Dean
    case 'ROOM_IN_USE':
      return issue.message;
    case 'CONSULT_TOTAL':
      return 'Adjust consultation hours to total exactly 4 hours per week.';
    default:
      return 'Update this schedule detail and check it again.';
  }
}

const clock = (time: string): string => {
  const [h, m] = time.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const minutesOf = (time: string): number => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };

/** What a block on the calendar says when it needs a look: the doubt itself, without the reader's reasons. */
export function rowCheckMessages(type: 'class' | 'consult', row: ImportRow, warnings: ImportIssue[]): string[] {
  const doubtful = row.needsReview || warnings.some(w => w.code === 'REVIEW_ROW');
  return [
    ...(doubtful ? [`Double-check this ${type === 'class' ? 'class' : 'consultation block'}.`] : []),
    ...(warnings.some(w => w.code === 'PENDING_OVERLAP') ? ['A pending student request is in this class time. The import does not change it.'] : []),
    ...(warnings.some(w => w.code === 'SECTION_BUSY') ? ['This section already has another class at this time in another faculty member\'s schedule. Check the section and time.'] : []),
  ];
}

/** Doc 11: classes that clash with another account's schedule. Blocked ones (same class, same room) and the ones that only
 *  need a look (same section), each in the server's words. */
export const CLASH_CODES = ['CLASS_IN_OTHER_SCHEDULE', 'ROOM_IN_USE'];
export function scheduleClashes(report: { errors: ImportIssue[]; warnings: ImportIssue[] } | null | undefined): { blocked: string[]; check: string[] } {
  return {
    blocked: (report?.errors || []).filter(e => CLASH_CODES.includes(e.code)).map(e => e.message),
    check: (report?.warnings || []).filter(w => w.code === 'SECTION_BUSY').map(w => w.message),
  };
}

/** "5 entries were skipped.", or '' when nothing was. */
export const skippedText = (count: number): string => (count ? `${count} ${count === 1 ? 'entry was' : 'entries were'} skipped.` : '');

/** Only the first page of a PDF is read. */
export function pagesNote(warnings: ImportIssue[]): string {
  const issue = warnings.find(w => w.code === 'extra-pages');
  if (!issue) return '';
  const pages = issue.message.match(/^\d+/)?.[0];
  return `Only page 1${pages ? ` of ${pages}` : ''} was read. Add anything on the other pages yourself.`;
}

/** Imported classes that sit on top of a student's pending request. */
export function pendingRequestsNote(warnings: ImportIssue[], classes: ImportRow[]): string {
  const ids = new Set(warnings.filter(w => w.code === 'PENDING_OVERLAP').map(w => w.ref?.id));
  const hit = classes.filter(c => ids.has(c.id));
  if (!hit.length) return '';
  const times = hit.map(c => `${DAY_SHORT[c.dayOfWeek]} ${clock(c.startTime)} to ${clock(c.endTime)}`).join(', ');
  return `There are pending student requests during ${hit.length === 1 ? 'this class' : 'these classes'}: ${times}. The import does not change them.`;
}

/** The hours of the classes next to the total printed on the form, or null when the form's total was not read. */
export function classHoursLabel(workload: { lectureHours: number | null; laboratoryHours: number | null; totalHours?: number | null }, classes: ImportRow[]): { text: string; matches: boolean } | null {
  const { lectureHours, laboratoryHours, totalHours } = workload;
  const printed = lectureHours != null && laboratoryHours != null ? lectureHours + laboratoryHours : totalHours;
  if (printed == null) return null;
  const hours = classes.reduce((sum, c) => sum + Math.max(0, minutesOf(c.endTime) - minutesOf(c.startTime) || 0), 0) / 60;
  return { text: `${hours} of ${printed} class hours`, matches: Math.abs(hours - printed) < 0.01 };
}

/** Beside the effectivity date: what was not read from the form, or a date that could be read in two ways. */
export function detailsNote(metadata: { term: string; academicYear: string; effectivityDate: string }, warnings: ImportIssue[]): string {
  const missing = [!metadata.term && 'term', !metadata.academicYear && 'academic year', !metadata.effectivityDate && 'effectivity date'].filter(Boolean);
  return [
    missing.length ? `Not read from the PDF: ${missing.join(', ')}.` : '',
    metadata.effectivityDate ? '' : 'Enter the date before you confirm.',
    warnings.some(w => w.code === 'date-format-assumed') ? 'The PDF shows this date in numbers only, so check the month and the day.' : '',
  ].filter(Boolean).join(' ');
}

/** One file in the list of several PDFs, which can be submitted without opening Review: all of the above that applies. */
export function fileNotes(data: Pick<ImportParsed, 'metadata' | 'workload' | 'classes' | 'warnings' | 'skipped'>, checkWarnings: ImportIssue[]): string[] {
  const skipped = data.skipped?.length || 0;
  const hours = classHoursLabel(data.workload, data.classes);
  return [
    pagesNote(data.warnings),
    skipped ? `${skippedText(skipped)} Select Review to see ${skipped === 1 ? 'it' : 'them'}.` : '',
    hours && !hours.matches ? `${hours.text} were found, so a class may be missing or a time may be wrong.` : '',
    data.warnings.some(w => w.code === 'date-format-assumed') ? 'The PDF shows the effectivity date in numbers only, so check it in Review.' : '',
    pendingRequestsNote(checkWarnings, data.classes),
    ...scheduleClashes({ errors: [], warnings: checkWarnings }).check,
  ].filter(Boolean);
}
