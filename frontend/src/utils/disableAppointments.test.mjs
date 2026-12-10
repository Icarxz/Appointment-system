import assert from 'node:assert/strict';
import test from 'node:test';
import { disableDialog, upcomingLine, statusDialogText } from './disableAppointments.ts';

const item = (o) => ({ _id: 'a', date: '2026-12-09', time: '14:30', status: 'APPROVED', offered: false, studentName: 'Ana Cruz', facultyName: 'Ben Reyes', ...o });

test('the dialog for a faculty account with 2 upcoming (owner decision F7 A: no "disable anyway")', () => {
  assert.deepEqual(disableDialog('Ben Reyes', 'FACULTY', [item(), item({ _id: 'b' })]), {
    intro: 'Ben Reyes has 2 upcoming consultation appointments. They are cancelled when the account is disabled (Status: Cancelled by Admin), and the student in each is told, with your reason.',
    reasonLabel: 'Reason (the student sees it)',
    confirmLabel: 'Disable and cancel these 2',
    backLabel: 'Back',
  });
  const one = disableDialog('Ana Cruz', 'STUDENT', [item()]);
  assert.equal(one.confirmLabel, 'Disable and cancel this 1');
  assert.equal(one.reasonLabel, 'Reason (the faculty member sees it)');
  assert.match(one.intro, /^Ana Cruz has 1 upcoming consultation appointment\. It is cancelled/);
});

test('each line names the other person', () => {
  assert.equal(upcomingLine(item(), 'FACULTY'), 'Ana Cruz: Wed, Dec 9, 2:30 PM (Approved)');
  assert.equal(upcomingLine(item({ status: 'PENDING', offered: true, time: '15:30' }), 'STUDENT'), 'Ben Reyes: Wed, Dec 9, 3:30 PM (Pending, offered time)');
});

test('glossary: "Log in", no "book", "sign in", "Prof.", "professor" or "decline"', () => {
  const texts = [
    ...Object.values(disableDialog('X', 'FACULTY', [item()])), ...Object.values(disableDialog('X', 'STUDENT', [item()])),
    statusDialogText('STUDENT', true), statusDialogText('STUDENT', false), statusDialogText('FACULTY', true), statusDialogText('DEAN', false),
  ];
  for (const text of texts) assert.doesNotMatch(text, /\bbook|sign in|professor|prof\.|declin/i, text);
  assert.match(statusDialogText('FACULTY', false), /log in/);
});
