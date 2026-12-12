const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ACTIVITY_GROUPS, eventGroup, presentEvent } = require('./eventGroups');
const { describeEvent } = require('./eventDescription');

// Every event type the backend writes, read from the source so a new type
// cannot be added without a group and a sentence.
function writtenEventTypes() {
  const roots = ['routes', 'jobs', 'utils'].map((dir) => path.join(__dirname, '..', dir));
  const types = new Set();
  for (const root of roots) {
    for (const name of fs.readdirSync(root)) {
      if (!name.endsWith('.js') || name.endsWith('.test.js')) continue;
      for (const line of fs.readFileSync(path.join(root, name), 'utf8').split('\n')) {
        if (!/eventType|appendAppointmentHistory|\bevent:/.test(line)) continue;
        for (const match of line.matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)) types.add(match[1]);
      }
    }
  }
  return [...types].sort();
}

test('the source scan finds the event types it should', () => {
  const types = writtenEventTypes();
  for (const known of ['SCHEDULE_BATCH_SAVED', 'SCHEDULE_TAB_ACTIVATED', 'SCHEDULE_ALTERNATE_ON', 'NOTICE_CANCELLED', 'APPOINTMENT_REQUESTED']) {
    assert.ok(types.includes(known), `${known} missing from scan`);
  }
});

test('every event type the backend writes has a filter group and its own sentence', () => {
  for (const type of writtenEventTypes()) {
    assert.ok(eventGroup(type), `${type} has no group, so the Admin filter chips hide it`);
    assert.notEqual(describeEvent({ eventType: type }), 'Activity recorded.', `${type} has no description`);
  }
});

test('newer schedule events are in the Schedule group', () => {
  for (const type of [
    'SCHEDULE_BATCH_SAVED', 'SCHEDULE_TAB_ADDED', 'SCHEDULE_TAB_RENAMED', 'SCHEDULE_TAB_DELETED',
    'SCHEDULE_TAB_ACTIVATED', 'SCHEDULE_ALTERNATE_ON', 'SCHEDULE_ALTERNATE_CHANGED',
    'SCHEDULE_ALTERNATE_OFF', 'SCHEDULE_CARRIED_OVER',
  ]) {
    assert.ok(ACTIVITY_GROUPS.SCHEDULE.includes(type), type);
    assert.equal(eventGroup(type), 'SCHEDULE');
  }
  assert.equal(eventGroup('ROLE_CHANGED'), 'ACCOUNT');
  assert.equal(eventGroup('CONSULTATION_COMPLETED'), 'APPOINTMENT');
  assert.equal(eventGroup('SOMETHING_ELSE'), null);
});

test('a type belongs to one group only', () => {
  const all = Object.values(ACTIVITY_GROUPS).flat();
  assert.equal(new Set(all).size, all.length);
});

test('personal events carry the backend sentence and group, so the screen needs no second copy of the wording', () => {
  const event = { _id: 'e1', eventType: 'SCHEDULE_BATCH_SAVED', occurredAt: '2026-11-02T00:00:00.000Z', details: {} };
  assert.deepEqual(presentEvent(event), { ...event, description: 'Schedule changes saved.', group: 'SCHEDULE', hasSnapshot: false });
});

test('a schedule snapshot is not sent with the list (it can be large); hasSnapshot says one exists', () => {
  const event = { _id: 'e2', eventType: 'SCHEDULE_TAB_ADDED', occurredAt: '2026-11-02T00:00:00.000Z', details: { scheduleName: 'Exam week', snapshot: { v: 1, classes: [] } } };
  const shown = presentEvent(event);
  assert.deepEqual(shown.details, { scheduleName: 'Exam week' });
  assert.equal(shown.hasSnapshot, true);
  assert.equal(shown.description, 'Schedule added.');
  assert.ok(event.details.snapshot, 'the stored event is not changed');
});

test('role changes read with friendly role names', () => {
  assert.equal(
    describeEvent({ eventType: 'ROLE_CHANGED', details: { fromRole: 'STUDENT', toRole: 'FACULTY' } }),
    'Role changed from Student to Faculty.',
  );
  assert.equal(describeEvent({ eventType: 'ROLE_CHANGED', details: {} }), 'Role changed from unspecified to unspecified.');
});

test('log ins and term changes have their own groups', () => {
  assert.deepEqual(ACTIVITY_GROUPS.LOGIN, ['LOG_IN', 'LOG_OUT']);
  assert.equal(eventGroup('TERM_UPDATED'), 'TERM');
  assert.equal(eventGroup('EMAIL_CHANGED'), 'ACCOUNT');
});
