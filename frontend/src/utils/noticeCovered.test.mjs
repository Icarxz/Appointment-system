import assert from 'node:assert/strict';
import test from 'node:test';
import { coveredDialog, itemLine, itemNote, settledToast } from './noticeCovered.ts';

const item = (o) => ({
  _id: 'a', studentName: 'Ana Cruz', date: '2026-12-09', time: '14:30', duration: 60, status: 'APPROVED',
  offered: false, canCancel: true, newStatus: 'CANCELLED BY FACULTY', cannotCancel: '', ...o,
});

test('the dialog says "Post" for a notice and "Set status" for a status (owner decision Q2 A)', () => {
  const two = [item(), item({ _id: 'b', status: 'PENDING', newStatus: 'REJECTED' })];
  assert.deepEqual(coveredDialog('NOTICE', two), {
    title: 'This covers 2 consultation appointments',
    intro: 'Students cannot request new consultation appointments in this time. Choose what happens to these:',
    cancelLabel: 'Post and cancel these 2', keepLabel: 'Post anyway', backLabel: 'Back',
  });
  const one = coveredDialog('STATUS', [item()]);
  assert.equal(one.title, 'This covers 1 consultation appointment');
  assert.equal(one.cancelLabel, 'Set status and cancel this 1');
  assert.equal(one.keepLabel, 'Set status anyway');
});

test('"cancel these N" counts only the ones that can be cancelled; none: no cancel button', () => {
  const soon = item({ _id: 's', canCancel: false, newStatus: null, cannotCancel: 'Less than 1 hour before the start.' });
  assert.equal(coveredDialog('NOTICE', [item(), soon]).cancelLabel, 'Post and cancel this 1');
  assert.equal(coveredDialog('NOTICE', [soon]).cancelLabel, '');
});

test('each line names the student, the time and the Status', () => {
  assert.equal(itemLine(item()), 'Ana Cruz: Wed, Dec 9, 2:30 PM, 1 hour (Approved)');
  assert.equal(itemLine(item({ status: 'PENDING', time: '15:30', duration: 30, offered: true })), 'Ana Cruz: Wed, Dec 9, 3:30 PM, 30 minutes (Pending, offered time)');
});

test('each line says what each choice does to it', () => {
  assert.equal(itemNote(item()), 'Cancel: the consultation appointment is cancelled. Anyway: it stays Approved and the student is told.');
  assert.equal(itemNote(item({ status: 'PENDING', newStatus: 'REJECTED' })), 'Cancel: the request is rejected. Anyway: it stays Pending and the student is told.');
  assert.equal(itemNote(item({ canCancel: false, cannotCancel: 'Less than 1 hour before the start.' })),
    'Less than 1 hour before the start, so it cannot be cancelled. It stays Approved and the student is told.');
  assert.equal(itemNote(item({ status: 'PENDING', offered: true, newStatus: 'REJECTED' })),
    'Cancel: the request is rejected. Anyway: the offered time is withdrawn and both of you are told.');
});

test('the toast after saving (owner decision F4: "Notice posted. Students see it on your status card.")', () => {
  assert.deepEqual(settledToast('NOTICE', null), { title: 'Notice posted. Students see it on your status card.' });
  assert.deepEqual(settledToast('NOTICE', { cancelled: 2, kept: 1, offersLeft: 0, skipped: 0 }), {
    title: 'Notice posted. Students see it on your status card.',
    description: '2 consultation appointments cancelled or rejected; 1 kept. Each student was told.',
  });
  assert.deepEqual(settledToast('STATUS', { cancelled: 0, kept: 0, offersLeft: 1, skipped: 1 }), {
    title: 'Status set!',
    description: '1 offered time withdrawn. Each student was told. 1 changed meanwhile and was left as it is.',
  });
});

test('glossary: no "Announce", "book", "Prof.", "professor" or "decline" in any of it', () => {
  const texts = [
    ...Object.values(coveredDialog('NOTICE', [item()])), ...Object.values(coveredDialog('STATUS', [item()])),
    itemNote(item()), itemNote(item({ status: 'PENDING', newStatus: 'REJECTED' })), itemNote(item({ offered: true })),
    ...Object.values(settledToast('NOTICE', { cancelled: 1, kept: 1, offersLeft: 1, skipped: 1 })),
  ];
  for (const text of texts) assert.doesNotMatch(text, /announc|\bbook|professor|prof\.|declin/i, text);
});
