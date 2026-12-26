import assert from 'node:assert/strict';
import test from 'node:test';
import { rescheduleView, rescheduleNote, shortWhen, deadlineText, byDate, timeLabel } from './rescheduleView.ts';

const NOW = new Date('2026-12-07T00:00:00+08:00').getTime(); // Monday, midnight in Manila
const FAC = 'f1'; const STU = 's1';
const apt = (over = {}) => ({ _id: 'a1', status: 'APPROVED', date: '2026-12-09', time: '14:30', duration: 60, facultyId: { _id: FAC }, studentId: STU, ...over });
const open = { state: 'OPEN', date: '2026-12-09', time: '15:30', duration: 60, reason: 'Family emergency', expiresAt: '2026-12-09T05:30:00.000Z' };
const faculty = { id: FAC, role: 'FACULTY' }; const dean = { id: FAC, role: 'DEAN' }; const student = { id: STU, role: 'STUDENT' };

test('the owner (Faculty or Dean) may reschedule an approved consultation; nobody else', () => {
  assert.deepEqual(rescheduleView(apt(), faculty, NOW), { kind: 'canOffer', declined: false });
  assert.deepEqual(rescheduleView(apt(), dean, NOW), { kind: 'canOffer', declined: false });
  assert.deepEqual(rescheduleView(apt(), { id: 'other', role: 'FACULTY' }, NOW), { kind: 'none' });
  assert.deepEqual(rescheduleView(apt(), { id: FAC, role: 'ADMIN' }, NOW), { kind: 'none' });
  assert.deepEqual(rescheduleView(apt({ status: 'PENDING' }), faculty, NOW), { kind: 'none' });
  assert.deepEqual(rescheduleView(apt(), student, NOW), { kind: 'none' }); // the student cannot offer
});

test('too close to the start: no Reschedule button (the student would have under 30 minutes)', () => {
  const start = new Date('2026-12-09T14:30:00+08:00').getTime();
  assert.equal(rescheduleView(apt(), faculty, start - 91 * 6e4).kind, 'canOffer');
  assert.equal(rescheduleView(apt(), faculty, start - 89 * 6e4).kind, 'none');
  assert.equal(rescheduleView(apt(), faculty, start + 1).kind, 'none');
});

test('an open offer: the student answers it, the faculty member waits', () => {
  assert.deepEqual(rescheduleView(apt({ reschedule: open }), student, NOW), { kind: 'answer', offered: 'Dec 9, 3:30 PM', by: '1:30 PM', reason: 'Family emergency' });
  assert.deepEqual(rescheduleView(apt({ reschedule: open }), faculty, NOW), { kind: 'waiting', offered: 'Dec 9, 3:30 PM', by: '1:30 PM' });
  // past its deadline it is no longer answered; the faculty member may offer again
  const late = new Date('2026-12-09T13:31:00+08:00').getTime();
  assert.equal(rescheduleView(apt({ reschedule: open }), student, late).kind, 'none');
});

test('after declining, the student chooses another time or cancels, until 1 hour before the start', () => {
  const declined = { ...open, state: 'DECLINED' };
  assert.deepEqual(rescheduleView(apt({ reschedule: declined }), student, NOW), { kind: 'choose' });
  assert.deepEqual(rescheduleView(apt({ reschedule: declined }), faculty, NOW), { kind: 'canOffer', declined: true });
  assert.equal(rescheduleView(apt({ reschedule: declined }), student, new Date('2026-12-09T13:45:00+08:00').getTime()).kind, 'none');
});

test('the words: "New time offered: Dec 9, 3:30 PM", the deadline, and the list line', () => {
  assert.equal(shortWhen('2026-12-09', '15:30'), 'Dec 9, 3:30 PM');
  assert.equal(deadlineText('2026-12-09T05:30:00.000Z', '2026-12-09'), '1:30 PM');
  assert.equal(deadlineText('2026-12-08T00:00:00.000Z', '2026-12-09'), 'Dec 8, 8:00 AM');
  assert.equal(rescheduleNote(rescheduleView(apt({ reschedule: open }), student, NOW)), 'New time offered: Dec 9, 3:30 PM. Open View Details to accept or decline by 1:30 PM.');
  assert.equal(rescheduleNote(rescheduleView(apt({ reschedule: open }), faculty, NOW)), 'New time offered: Dec 9, 3:30 PM. Waiting for the student to accept or decline by 1:30 PM.');
  assert.equal(rescheduleNote(rescheduleView(apt(), faculty, NOW)), '');
});

test('the times are grouped by date and say which hours they are in', () => {
  const times = [{ date: '2026-12-09', time: '10:00', duration: 60, kind: 'VACANT' }, { date: '2026-12-09', time: '15:30', duration: 90, kind: 'OFFICIAL' }, { date: '2026-12-10', time: '09:00', duration: 60, kind: 'ADDED' }];
  assert.deepEqual(byDate(times).map(g => [g.date, g.times.length]), [['2026-12-09', 2], ['2026-12-10', 1]]);
  assert.equal(timeLabel(times[1]), '3:30 PM to 5:00 PM (consultation hours)');
  assert.equal(timeLabel(times[0]), '10:00 AM to 11:00 AM (vacant time)');
});

test("a group: while another student's offer is open, the faculty member waits (no second Reschedule)", () => {
  const declined = { ...open, state: 'DECLINED' };
  const groupOffer = { date: '2026-12-09', time: '15:30', expiresAt: '2026-12-09T05:30:00.000Z' };
  assert.deepEqual(rescheduleView(apt({ reschedule: declined, groupOffer }), faculty, NOW), { kind: 'waiting', offered: 'Dec 9, 3:30 PM', by: '1:30 PM' });
  assert.deepEqual(rescheduleView(apt({ reschedule: declined, groupOffer: { ...groupOffer, expiresAt: '2026-12-06T00:00:00.000Z' } }), faculty, NOW), { kind: 'canOffer', declined: true });
  assert.equal(rescheduleView(apt({ reschedule: declined, groupOffer }), student, NOW).kind, 'choose'); // the student still chooses
});
