import assert from 'node:assert/strict';
import test from 'node:test';
import { formatLength, formatTimeRange } from '../components/dateUtils.ts';

test('a consultation shows its start and its end', () => {
  assert.equal(formatTimeRange('10:00', 60), '10:00 AM – 11:00 AM');
  assert.equal(formatTimeRange('11:30', 45), '11:30 AM – 12:15 PM');
  assert.equal(formatTimeRange('9:05', 120), '9:05 AM – 11:05 AM');
});

test('an old appointment without a length counts as 60 minutes, as the server does', () => {
  for (const none of [undefined, null, 0]) {
    assert.equal(formatTimeRange('13:00', none), '1:00 PM – 2:00 PM');
    assert.equal(formatLength(none), '60 minutes');
  }
  assert.equal(formatLength(30), '30 minutes');
});

test('an end after midnight is marked', () => {
  assert.equal(formatTimeRange('23:30', 60), '11:30 PM – 12:30 AM (next day)');
});

test('a missing or unreadable time never shows an invented end', () => {
  assert.equal(formatTimeRange('', 60), '');
  assert.equal(formatTimeRange(undefined, 60), '');
  assert.equal(formatTimeRange('noon', 60), 'noon');
});
