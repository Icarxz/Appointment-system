import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  blockingIssueMessage,
  classHoursLabel,
  detailsNote,
  fileNotes,
  IMPORT_BLOCKING_ACTION,
  IMPORT_CHECK_LINE,
  pagesNote,
  pendingRequestsNote,
  rowCheckMessages,
  skippedText,
} from './scheduleImportMessages.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const row = (over = {}) => ({ id: 'c1', dayOfWeek: 1, startTime: '10:00', endTime: '11:30', needsReview: false, reviewReasons: [], ...over });

// Owner decision, Dec 15, 2026: yellow only says to double-check the words and the times.
test('the yellow line is the sentence the owner chose, and each import screen shows it once', () => {
  assert.equal(IMPORT_CHECK_LINE, 'Please double-check the subject names and times before saving.');
  for (const file of ['SchedulePdfImporter.tsx', 'BulkSchedulePdfImporter.tsx']) {
    assert.equal(read(`../components/${file}`).split('{IMPORT_CHECK_LINE}').length - 1, 1, file);
  }
  assert.doesNotMatch(read('../components/ScheduleDraftCalendar.tsx'), /IMPORT_CHECK_LINE/);
});

test('skipped entries are counted', () => {
  assert.equal(skippedText(0), '');
  assert.equal(skippedText(1), '1 entry was skipped.');
  assert.equal(skippedText(5), '5 entries were skipped.');
});

test('pages that were not read have their own message', () => {
  assert.equal(pagesNote([{ code: 'extra-pages', message: '3 pages; only page 1 was read', ref: null }]), 'Only page 1 of 3 was read. Add anything on the other pages yourself.');
  assert.equal(pagesNote([{ code: 'time-labels-unverified', message: '2 of 21', ref: null }]), '');
});

test('classes on top of a pending request are named, each once', () => {
  const classes = [row(), row({ id: 'c2', dayOfWeek: 3, startTime: '13:00', endTime: '14:00' })];
  const at = (id) => ({ code: 'PENDING_OVERLAP', message: '2 pending request(s) fall in this class time.', ref: { type: 'class', id } });
  assert.equal(pendingRequestsNote([at('c1')], classes), 'There are pending student requests during this class: Mon 10:00 AM to 11:30 AM. The import does not change them.');
  assert.equal(pendingRequestsNote([at('c1'), at('c2'), at('c1')], classes), 'There are pending student requests during these classes: Mon 10:00 AM to 11:30 AM, Wed 1:00 PM to 2:00 PM. The import does not change them.');
  assert.equal(pendingRequestsNote([{ code: 'REVIEW_ROW', message: '', ref: { type: 'class', id: 'c1' } }], classes), '');
});

test('class hours are compared with the total printed on the form', () => {
  const classes = [row(), row({ id: 'c2', dayOfWeek: 2 })]; // 1.5 hours each
  assert.deepEqual(classHoursLabel({ lectureHours: 2, laboratoryHours: 1 }, classes), { text: '3 of 3 class hours', matches: true });
  assert.deepEqual(classHoursLabel({ lectureHours: 3, laboratoryHours: 1.5 }, classes), { text: '3 of 4.5 class hours', matches: false });
  assert.deepEqual(classHoursLabel({ lectureHours: null, laboratoryHours: 1, totalHours: 4 }, classes), { text: '3 of 4 class hours', matches: false });
  assert.equal(classHoursLabel({ lectureHours: null, laboratoryHours: null }, classes), null);
});

test('details that were not read, or were guessed, are noted beside the effectivity date', () => {
  const all = { term: 'Second Semester', academicYear: '2025-2026', effectivityDate: '2026-02-03' };
  assert.equal(detailsNote(all, []), '');
  assert.equal(detailsNote({ ...all, term: '' }, []), 'Not read from the PDF: term.');
  assert.equal(detailsNote({ term: '', academicYear: '', effectivityDate: '' }, []), 'Not read from the PDF: term, academic year, effectivity date. Enter the date before you confirm.');
  assert.equal(detailsNote(all, [{ code: 'date-format-assumed', message: '', ref: null }]), 'The PDF shows this date in numbers only, so check the month and the day.');
});

test('in the list of several PDFs, a file tells what is not about words or times', () => {
  const data = {
    metadata: { term: 'Second Semester', academicYear: '2025-2026', effectivityDate: '2026-03-02' },
    workload: { lectureHours: 1, laboratoryHours: 2 }, classes: [row()], skipped: ['Monday 5:00 PM to 5:30 PM: L'],
    warnings: [{ code: 'extra-pages', message: '2 pages; only page 1 was read', ref: null }, { code: 'date-format-assumed', message: '', ref: null }, { code: 'low-confidence', message: '', ref: null }],
  };
  const pending = [{ code: 'PENDING_OVERLAP', message: '', ref: { type: 'class', id: 'c1' } }];
  assert.deepEqual(fileNotes(data, pending), [
    'Only page 1 of 2 was read. Add anything on the other pages yourself.',
    '1 entry was skipped. Select Review to see it.',
    '1.5 of 3 class hours were found, so a class may be missing or a time may be wrong.',
    'The PDF shows the effectivity date in numbers only, so check it in Review.',
    'There are pending student requests during this class: Mon 10:00 AM to 11:30 AM. The import does not change them.',
  ]);
  assert.deepEqual(fileNotes({ ...data, workload: { lectureHours: 1.5, laboratoryHours: 0 }, skipped: undefined, warnings: [] }, []), []);
});

test('a doubtful block says only to double-check it, with no internal reader words', () => {
  const doubtful = row({ needsReview: true, reviewReasons: ['uncertain-characters'] });
  const review = { code: 'REVIEW_ROW', message: 'Monday 10:00 AM: uncertain-characters', ref: { type: 'class', id: 'c1' } };
  assert.deepEqual(rowCheckMessages('class', doubtful, [review]), ['Double-check this class.']);
  assert.deepEqual(rowCheckMessages('consult', doubtful, []), ['Double-check this consultation block.']);
  assert.deepEqual(rowCheckMessages('class', row(), [{ code: 'PENDING_OVERLAP', message: '', ref: { type: 'class', id: 'c1' } }]),
    ['A pending student request is in this class time. The import does not change it.']);
  assert.deepEqual(rowCheckMessages('class', row(), []), []);
});

test('blocking ownership and overlap messages do not expose OCR names', () => {
  const mismatch = blockingIssueMessage({
    code: 'IDENTITY_MISMATCH',
    message: 'The printed name "OCR PERSON" does not match the account.',
    ref: null,
  });
  const overlap = blockingIssueMessage({
    code: 'CLASS_INVALID',
    message: 'An approved consultation overlaps the class.',
    ref: { type: 'class', id: 'c1' },
  }, { id: 'c1', dayOfWeek: 2, startTime: '10:00', endTime: '11:30', needsReview: false, reviewReasons: [] });
  assert.equal(IMPORT_BLOCKING_ACTION, 'Fix this before you can continue.');
  assert.doesNotMatch(mismatch, /OCR PERSON/);
  assert.match(overlap, /Move or remove the class at Tue 10:00 to 11:30/);
});

import { unreadableNameNote } from './scheduleImportMessages.ts';

test('Doc 11: an unreadable printed name is a notice for the person or for the chosen faculty member', () => {
  assert.equal(unreadableNameNote(''), 'The printed name could not be read, so it was not checked. Make sure this is your schedule.');
  assert.equal(unreadableNameNote('Pat Example'), "The printed name could not be read, so it was not checked. Make sure this is Pat Example's schedule.");
});

import { scheduleClashes, blockingIssueMessage as clashMessage, rowCheckMessages as clashRowMessages } from './scheduleImportMessages.ts';

test('Doc 11: clashes with another schedule keep the server words, blocked apart from the ones to check', () => {
  const report = {
    errors: [
      { code: 'CLASS_IN_OTHER_SCHEDULE', message: 'Monday 8:00 AM: TEST 101 (BLIS 1-A) is already in another faculty member\'s schedule at this time.', ref: { type: 'class', id: 'c1' } },
      { code: 'ROOM_IN_USE', message: 'Monday 10:00 AM: room RM 301 is already used at this time in another faculty member\'s schedule.', ref: { type: 'class', id: 'c2' } },
      { code: 'CONSULT_TOTAL', message: 'x', ref: null },
    ],
    warnings: [{ code: 'SECTION_BUSY', message: 'Wednesday 10:00 AM: section BLIS 2-B already has another class at this time.', ref: { type: 'class', id: 'c3' } }],
  };
  const out = scheduleClashes(report);
  assert.equal(out.blocked.length, 2);
  assert.deepEqual(out.check, ['Wednesday 10:00 AM: section BLIS 2-B already has another class at this time.']);
  assert.equal(clashMessage(report.errors[0]), report.errors[0].message);
  assert.deepEqual(scheduleClashes(null), { blocked: [], check: [] });
  const row = { id: 'c3', dayOfWeek: 3, startTime: '10:00', endTime: '11:30', needsReview: false, reviewReasons: [] };
  assert.match(clashRowMessages('class', row, report.warnings).join(' '), /another faculty member's schedule/);
});

// CCIS Sync 11
import { fileRefusal, FILE_USED_ELSEWHERE, sameFileNote, duplicateInBatch } from './scheduleImportMessages.ts';

test('a file refused because another account imported it shows the server text, else the wording without a name', () => {
  assert.equal(fileRefusal({ code: 'FILE_ALREADY_IMPORTED', error: 'This file was already imported for Test Faculty Two (schedule from Aug 10, 2026).' }), 'This file was already imported for Test Faculty Two (schedule from Aug 10, 2026).');
  assert.equal(fileRefusal({ code: 'FILE_ALREADY_IMPORTED' }), FILE_USED_ELSEWHERE);
  assert.equal(fileRefusal({ code: 'OCR_BUSY', error: 'busy' }), '');
  assert.equal(fileRefusal(null), '');
});

test('the same file for the same account is a note, and the later copy in one list is the one blocked', () => {
  assert.equal(sameFileNote('2026-06-01'), 'This exact PDF was already imported for this account (schedule effective 2026-06-01). You can still continue.');
  const items = [{ id: 'a', fileHash: 'h1' }, { id: 'b', fileHash: 'h2' }, { id: 'c', fileHash: 'h1' }, { id: 'd', fileHash: '' }, { id: 'e', fileHash: '' }];
  assert.deepEqual(items.map((i) => duplicateInBatch(items, i)), [false, false, true, false, false]);
});
