import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { canCorrectMissNow, CORRECTION_HOURS } from '../components/appointmentStatus.ts';

const server = createRequire(import.meta.url)('../../../backend/utils/appointmentTime.js');

test('the screen offers a correction exactly when the server accepts one', () => {
  assert.equal(CORRECTION_HOURS, server.CORRECTION_HOURS);
  for (const status of ['APPROVED', 'COMPLETED', 'MISSED (STUDENT)', 'MISSED (FACULTY)']) {
    for (const missedBy of ['FACULTY', 'STUDENT', 'SYSTEM', undefined]) {
      for (const hours of [1, 23, 25]) {
        const apt = { status, missedBy, missedAt: new Date(Date.now() - hours * 3600000).toISOString() };
        const expected = status.startsWith('MISSED') && missedBy !== 'STUDENT' && hours < 24;
        assert.equal(canCorrectMissNow(apt), expected, JSON.stringify(apt));
        assert.equal(server.canCorrectMiss(apt), expected, JSON.stringify(apt));
      }
    }
  }
});
