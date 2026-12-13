const test = require('node:test');
const assert = require('node:assert/strict');
const { filterPersonalHistory } = require('./personalHistory');

// Date basis (docs/history-nav-plan.md 3.2): events by when they happened (Manila day),
// consultations by their scheduled date, imports by effective date, statuses by their timestamp.
const history = {
  activatedAt: '2025-06-01T00:00:00.000Z',
  events: [
    { _id: 'e1', occurredAt: '2026-10-31T16:30:00.000Z' }, // Nov 1, 00:30 in Manila
    { _id: 'e2', occurredAt: '2026-11-30T16:00:00.000Z' }, // Dec 1, 00:00 in Manila
  ],
  appointments: [
    { _id: 'a1', date: '2026-11-15', createdAt: '2026-10-01T00:00:00.000Z' },
    { _id: 'a2', date: '2026-12-02', createdAt: '2026-11-10T00:00:00.000Z' },
  ],
  statuses: [{ _id: 's1', timestamp: '2026-11-20T00:00:00.000Z' }, { _id: 's2', timestamp: '2026-10-20T00:00:00.000Z' }],
  // Status & Notices (utils/statusTimeline.js): by the Manila day each one starts
  statusLog: [{ id: 'n1', startAt: new Date('2026-11-30T16:00:00.000Z') }, { id: 'n2', startAt: new Date('2026-11-30T15:59:00.000Z') }],
  schedule: {
    classes: [{ subject: 'CS1' }],
    consultationHours: [],
    addedHours: [],
    imports: [{ _id: 'i1', effectivityDate: '2026-11-03' }, { _id: 'i2', effectivityDate: '2026-08-01' }],
  },
};

test('a November range keeps only November records, by each record type\'s own date', () => {
  const out = filterPersonalHistory(history, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(out.events.map((e) => e._id), ['e1']);
  assert.deepEqual(out.appointments.map((a) => a._id), ['a1']);
  assert.deepEqual(out.statuses.map((s) => s._id), ['s1']);
  assert.deepEqual(out.statusLog.map((s) => s.id), ['n2']); // n1 starts Dec 1 in Manila
  assert.deepEqual(out.schedule.imports.map((i) => i._id), ['i1']);
  // the current schedule is "now", not a dated record: it is kept as is
  assert.deepEqual(out.schedule.classes, [{ subject: 'CS1' }]);
  assert.equal(out.activatedAt, history.activatedAt);
});

test('open ends and no range keep everything on that side', () => {
  assert.deepEqual(filterPersonalHistory(history, { from: '2026-12-01', to: '' }).events.map((e) => e._id), ['e2']);
  assert.deepEqual(filterPersonalHistory(history, { from: '', to: '2026-11-30' }).appointments.map((a) => a._id), ['a1']);
  assert.equal(filterPersonalHistory(history, {}).events.length, 2);
});
