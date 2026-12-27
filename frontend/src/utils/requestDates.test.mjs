import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONSULTATION_DATE, REQUESTED_ON, consultationDay, clockTime, consultationWhen, requestedOnText, requestedOnHeading,
} from './requestDates.ts';

test('the two labels are the owner\'s words (Dec 27, 2026)', () => {
  assert.equal(CONSULTATION_DATE, 'Consultation date');
  assert.equal(REQUESTED_ON, 'Requested on');
});

test('consultation date: the day as written, never shifted by the time zone', () => {
  assert.equal(consultationDay('2027-01-12'), 'Tue, Jan 12, 2027');
  assert.equal(consultationDay('2027-01-12T00:00:00.000Z'), 'Tue, Jan 12, 2027');
  assert.equal(consultationDay(''), '');
  assert.equal(consultationDay(undefined), '');
  assert.equal(consultationWhen('2027-01-12', '09:00'), 'Tue, Jan 12, 2027, 9:00 AM');
  assert.equal(consultationWhen('2027-01-12', '13:05'), 'Tue, Jan 12, 2027, 1:05 PM');
  assert.equal(consultationWhen('2027-01-12', ''), 'Tue, Jan 12, 2027');
  assert.equal(clockTime('00:30'), '12:30 AM');
  assert.equal(clockTime('12:00'), '12:00 PM');
});

test('requested on: Manila time with the hour, even late at night UTC', () => {
  assert.equal(requestedOnText('2027-01-08T06:15:00.000Z'), 'Jan 8, 2027, 2:15 PM');
  assert.equal(requestedOnText('2027-01-08T17:30:00.000Z'), 'Jan 9, 2027, 1:30 AM'); // already the next day in Manila
  assert.equal(requestedOnText(null), '');
  assert.equal(requestedOnText('not a date'), '');
  assert.equal(requestedOnHeading('2027-01-08'), 'Requested on Jan 8, 2027');
  assert.equal(requestedOnHeading(''), '');
});
