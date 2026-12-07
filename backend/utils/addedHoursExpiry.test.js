const test = require('node:test');
const assert = require('node:assert/strict');
const { hasEnded } = require('./addedHoursExpiry');

const once = { repeat: false, date: '2026-12-12', startTime: '09:00', endTime: '10:00' };

test('a one-time entry ends at its end time on its date (Manila)', () => {
  assert.equal(hasEnded(once, { dateStr: '2026-12-11', hhmm: '23:59' }), false);
  assert.equal(hasEnded(once, { dateStr: '2026-12-12', hhmm: '09:59' }), false);
  assert.equal(hasEnded(once, { dateStr: '2026-12-12', hhmm: '10:00' }), true);
  assert.equal(hasEnded(once, { dateStr: '2026-12-13', hhmm: '00:00' }), true);
});

test('every-week entries, and older rows without a repeat field, never end', () => {
  assert.equal(hasEnded({ ...once, repeat: true }, { dateStr: '2027-01-01', hhmm: '12:00' }), false);
  assert.equal(hasEnded({ dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }, { dateStr: '2027-01-01', hhmm: '12:00' }), false);
});
