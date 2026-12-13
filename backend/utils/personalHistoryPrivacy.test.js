// What the activity log keeps for the Admin only: log ins, log outs, and the old and new values of a change.
const test = require('node:test');
const assert = require('node:assert/strict');
const { personalHistoryFilter, historyForSelf, historyForStaff, personalHistoryCsv } = require('./personalHistory');

const history = {
  activatedAt: '2025-06-01T00:00:00.000Z',
  events: [
    { eventType: 'EMAIL_CHANGED', actorRole: 'ADMIN', occurredAt: '2026-12-01T00:00:00.000Z', details: { changes: [{ field: 'email', from: 'old@test.invalid', to: 'new@test.invalid' }] } },
    { eventType: 'PROFILE_UPDATED', actorRole: 'ADMIN', occurredAt: '2026-12-01T00:00:00.000Z', details: { fields: ['name'], changes: [{ field: 'name', from: 'Old Name', to: 'New Name' }] } },
    { eventType: 'ROLE_CHANGED', actorRole: 'ADMIN', occurredAt: '2026-12-01T00:00:00.000Z', details: { fromRole: 'STUDENT', toRole: 'FACULTY' } },
  ],
};

test('log ins and log outs are never part of a personal history', () => {
  assert.deepEqual(personalHistoryFilter('u1'), { userId: 'u1', eventType: { $nin: ['LOG_IN', 'LOG_OUT'] } });
});

test('a person sees that something changed, not the old and new values, on screen and in the CSV', () => {
  const own = historyForSelf(history);
  assert.equal(own.events.length, 3);
  assert.deepEqual(own.events[0].details, {});
  assert.deepEqual(own.events[1].details, { fields: ['name'] });
  assert.deepEqual(own.events[2].details, { fromRole: 'STUDENT', toRole: 'FACULTY' });
  assert.doesNotMatch(personalHistoryCsv(own), /old@test|new@test|Old Name/);
  assert.ok(history.events[0].details.changes, 'the loaded history is not changed');
});

test('the Admin keeps the values', () => {
  assert.match(personalHistoryCsv(historyForStaff(history), { own: false }), /old@test\.invalid/);
});
