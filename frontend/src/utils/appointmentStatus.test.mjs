import assert from 'node:assert/strict';
import test from 'node:test';
import { statusLabel, statusColor, reasonLine } from '../components/appointmentStatus.ts';

test('Doc 5: the two new statuses have their own labels', () => {
  assert.equal(statusLabel('OFFER DECLINED'), 'Offer declined');
  assert.equal(statusLabel('CANCELLED BY ADMIN'), 'Cancelled by Admin');
  assert.equal(statusColor('OFFER DECLINED'), 'gray');
  assert.equal(statusColor('CANCELLED BY ADMIN'), 'gray');
});

test('Doc 5: both sides see why an appointment was cancelled by the Admin or an offer was declined', () => {
  const admin = { status: 'CANCELLED BY ADMIN', cancelReason: 'Account disabled' };
  assert.equal(reasonLine(admin, 'STUDENT'), 'Reason from the Admin: Account disabled');
  assert.equal(reasonLine(admin, 'FACULTY'), 'Reason from the Admin: Account disabled');
  const declined = { status: 'OFFER DECLINED', cancelReason: 'The student declined the offered time (3:30 PM).' };
  assert.equal(reasonLine(declined, 'STUDENT'), 'Reason: The student declined the offered time (3:30 PM).');
  assert.equal(reasonLine(declined, 'FACULTY'), 'Reason: The student declined the offered time (3:30 PM).');
  assert.equal(reasonLine({ status: 'OFFER DECLINED' }, 'FACULTY'), '');
});
