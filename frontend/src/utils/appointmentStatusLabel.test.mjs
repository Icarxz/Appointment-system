import assert from 'node:assert/strict';
import test from 'node:test';
import { appointmentStatusLabel, statusFilterLabel, REASON_TIME_TAKEN } from '../components/appointmentStatus.ts';

test('a request the system closed because nobody answered reads "Expired", not "Rejected"', () => {
  assert.equal(appointmentStatusLabel({ status: 'REJECTED', autoRejected: true, cancelReason: 'No response from the faculty member before the requested time.' }), 'Expired');
});

test('a request the faculty member rejected still reads "Rejected"', () => {
  assert.equal(appointmentStatusLabel({ status: 'REJECTED' }), 'Rejected');
  assert.equal(appointmentStatusLabel({ status: 'REJECTED', autoRejected: false }), 'Rejected');
});

test('a request closed because the time went to another student reads "Rejected", as in the details panel', () => {
  assert.equal(appointmentStatusLabel({ status: 'REJECTED', autoRejected: true, cancelReason: REASON_TIME_TAKEN }), 'Rejected');
});

test('other statuses keep their usual names', () => {
  assert.equal(appointmentStatusLabel({ status: 'PENDING' }), 'Waiting for Faculty Approval');
  assert.equal(appointmentStatusLabel({ status: 'MISSED (STUDENT)', autoRejected: true }), 'Missed by Student');
});

test('the Status filter says that Rejected also holds the expired requests', () => {
  assert.equal(statusFilterLabel('REJECTED'), 'Rejected or expired');
  assert.equal(statusFilterLabel('COMPLETED'), 'Completed');
});

test('CCIS Sync 17: "Offer declined", with its reason shown to both sides', async () => {
  const { reasonLine } = await import('../components/appointmentStatus.ts');
  assert.equal(appointmentStatusLabel({ status: 'OFFER DECLINED' }), 'Offer declined');
  const apt = { status: 'OFFER DECLINED', cancelReason: 'The student declined the new time and cancelled.' };
  assert.equal(reasonLine(apt, 'STUDENT'), 'Reason: The student declined the new time and cancelled.');
  assert.equal(reasonLine(apt, 'FACULTY'), 'Reason: The student declined the new time and cancelled.');
  assert.equal(reasonLine({ status: 'OFFER DECLINED' }, 'FACULTY'), '');
});
