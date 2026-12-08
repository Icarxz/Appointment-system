import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isOfferOpen, currentStart, offeredText, answerBy, offerBadge, studentOfferLine, acceptLabel, facultyWaitingLine,
  takenLine, answerButton, requestedText, differsFromRequest, waitingForStudent, waitingForFaculty,
} from './offers.ts';

// The screenshot case (Doc 5 Q5): asked for Dec 9, 2:30 PM for 1 hour; offered 3:30 PM; answer by 2:30 PM Manila.
const NOW = Date.parse('2026-12-08T10:00:00+08:00');
const offered = {
  status: 'PENDING', date: '2026-12-09', time: '14:30', duration: 60,
  offer: { time: '15:30', duration: 60, expiresAt: '2026-12-09T06:30:00.000Z' }, // 2:30 PM Manila
};

test('an offer is open until its deadline, and only on a Pending request', () => {
  assert.equal(isOfferOpen(offered, NOW), true);
  assert.equal(isOfferOpen(offered, Date.parse('2026-12-09T14:30:00+08:00')), false);
  assert.equal(isOfferOpen({ ...offered, status: 'APPROVED' }, NOW), false);
  assert.equal(isOfferOpen({ ...offered, offer: null }, NOW), false);
  assert.equal(currentStart(offered), '15:30');
  assert.equal(currentStart({ ...offered, offer: null }), '14:30');
});

test('the student sees the offered time, the deadline and an Accept button with the time', () => {
  assert.equal(offerBadge(offered, 'STUDENT', NOW), 'New time offered');
  assert.equal(offerBadge(offered, 'FACULTY', NOW), "Waiting for the student's answer");
  assert.equal(offerBadge({ ...offered, offer: null }, 'STUDENT', NOW), '');
  assert.equal(answerBy(offered), '2:30 PM');
  assert.equal(studentOfferLine(offered), 'New time offered: 3:30 PM. Please answer by 2:30 PM.');
  assert.equal(acceptLabel(offered), 'Accept 3:30 PM');
  const shorter = { ...offered, offer: { ...offered.offer, time: '14:30', duration: 30, expiresAt: '2026-12-09T05:30:00.000Z' } };
  assert.equal(offeredText(shorter), '2:30 PM, 30 minutes');
  assert.equal(studentOfferLine(shorter), 'New time offered: 2:30 PM, 30 minutes. Please answer by 1:30 PM.');
});

test('the professor sees who still has to answer', () => {
  assert.equal(facultyWaitingLine(offered), "Offered 3:30 PM (1 hour). Waiting for the student's answer until 2:30 PM.");
});

test('F1 row: the taken line appears only when the free time starts later than asked', () => {
  assert.equal(takenLine(offered, '15:30'), 'Student asked for 2:30 PM. That time is taken; the next free time is 3:30 PM.');
  assert.equal(takenLine(offered, '14:30'), '');
  assert.equal(takenLine(offered, undefined), '');
});

test('F1/F2 button: Approve only for exactly what was asked, otherwise an offer', () => {
  assert.deepEqual(answerButton(offered, '14:30', 60), { label: 'Approve', offer: false });
  assert.deepEqual(answerButton(offered, '15:30', 60), { label: 'Offer 3:30 PM', offer: true });
  assert.deepEqual(answerButton(offered, '14:30', 30), { label: 'Offer 2:30 PM, 30 minutes', offer: true });
  assert.deepEqual(answerButton({ ...offered, duration: undefined }, '14:30', 60), { label: 'Approve', offer: false });
});

test('after an accept the drawer shows what was first asked for', () => {
  const accepted = { status: 'APPROVED', date: '2026-12-09', time: '15:30', duration: 60, requestedTime: '14:30', requestedDuration: 60 };
  assert.equal(requestedText(accepted), '2:30 PM, 1 hour');
  assert.equal(differsFromRequest(accepted), true);
  assert.equal(differsFromRequest({ ...accepted, time: '14:30' }), false);
  assert.equal(differsFromRequest({ ...accepted, time: '14:30', duration: 30 }), true);
  assert.equal(requestedText({ ...accepted, requestedTime: undefined }), '');
});

test('badges: the student counts offers to answer, the professor counts requests without an open offer', () => {
  const plain = { status: 'PENDING', date: '2026-12-09', time: '10:00' };
  const approved = { status: 'APPROVED', date: '2026-12-09', time: '11:00' };
  assert.equal(waitingForStudent([offered, plain, approved], NOW), 1);
  assert.equal(waitingForFaculty([offered, plain, approved], NOW), 1);
});
