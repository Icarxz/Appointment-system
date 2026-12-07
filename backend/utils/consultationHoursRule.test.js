const test = require('node:test');
const assert = require('node:assert/strict');
const { hoursTotalError } = require('./consultationHoursRule');

test('faculty must total exactly 240 minutes', () => {
  assert.equal(hoursTotalError('FACULTY', 240), null);
  for (const m of [0, 210, 239, 241, 300]) assert.match(hoursTotalError('FACULTY', m), /exactly 4 hours/);
});
test('the Dean has the same rule: exactly 4 hours (Doc 3 Q1)', () => {
  assert.equal(hoursTotalError('DEAN', 240), null);
  for (const m of [0, 30, 120, 239, 241, 480]) assert.match(hoursTotalError('DEAN', m), /exactly 4 hours/);
});
