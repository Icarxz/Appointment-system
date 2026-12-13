const test = require('node:test');
const assert = require('node:assert/strict');
const { statusTimeline } = require('./statusTimeline');

const now = new Date('2026-12-09T04:00:00.000Z'); // Dec 9, 12:00 PM Manila
const at = (iso) => new Date(iso);

test('each status and notice is one row, newest start first, with how it stands now', () => {
  const entries = [
    { _id: 'e1', type: 'ON_BREAK', startAt: at('2026-12-01T01:00:00Z'), endAt: at('2026-12-01T01:30:00Z'), createdAt: at('2026-12-01T01:00:00Z') },
    { _id: 'e2', type: 'IN_MEETING', isNotice: true, reason: 'Other', reasonOther: 'Accreditation visit', makeUpInfo: 'Thursday 3 PM', startAt: at('2026-12-09T03:00:00Z'), endAt: at('2026-12-09T05:00:00Z'), createdAt: at('2026-12-05T00:00:00Z') },
    { _id: 'e3', type: 'ON_LEAVE', isNotice: true, reason: 'Sick leave', startAt: at('2026-12-15T00:00:00Z'), endAt: at('2026-12-16T15:59:59Z'), createdAt: at('2026-12-08T00:00:00Z') },
  ];
  const rows = statusTimeline({ entries, events: [], legacy: [], now });
  assert.deepEqual(rows.map((r) => [r.id, r.kind, r.label, r.state]), [
    ['e3', 'NOTICE', 'On Leave', 'UPCOMING'],
    ['e2', 'NOTICE', 'In a Meeting', 'NOW'],
    ['e1', 'STATUS', 'On Break', 'ENDED'],
  ]);
  assert.equal(rows[1].reason, 'Accreditation visit'); // "Other" shows what they typed
  assert.equal(rows[1].makeUpInfo, 'Thursday 3 PM');
  assert.equal(rows[0].reason, 'Sick leave');
  assert.equal(rows[2].endedAt, null);
});

test('a status cleared early keeps its planned end and says when it really ended', () => {
  const entries = [{ _id: 'e1', type: 'OUT_OF_OFFICE', startAt: at('2026-12-02T01:00:00Z'), endAt: at('2026-12-02T01:20:00Z'), createdAt: at('2026-12-02T01:00:00Z') }];
  const events = [{ eventType: 'FACULTY_STATUS_CLEARED', occurredAt: at('2026-12-02T01:20:00Z'), details: { type: 'OUT_OF_OFFICE', isNotice: false, startAt: at('2026-12-02T01:00:00Z'), endAt: at('2026-12-02T03:00:00Z'), cancelledBeforeStart: false } }];
  const [row] = statusTimeline({ entries, events, legacy: [], now });
  assert.equal(row.state, 'ENDED_EARLY');
  assert.equal(row.endAt.toISOString(), '2026-12-02T03:00:00.000Z');
  assert.equal(row.endedAt.toISOString(), '2026-12-02T01:20:00.000Z');
});

test('a notice cancelled before it started (its entry is deleted) comes back from the events, with its reason', () => {
  const window = { type: 'ON_LEAVE', startAt: at('2026-12-20T00:00:00Z'), endAt: at('2026-12-21T15:59:59Z') };
  const events = [
    { eventType: 'NOTICE_POSTED', occurredAt: at('2026-12-03T00:00:00Z'), details: { ...window, reason: 'Vacation leave' } },
    { eventType: 'NOTICE_CANCELLED', occurredAt: at('2026-12-04T00:00:00Z'), details: { ...window, isNotice: true, cancelledBeforeStart: true } },
  ];
  const rows = statusTimeline({ entries: [], events, legacy: [], now });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].kind, rows[0].state, rows[0].reason, rows[0].label], ['NOTICE', 'CANCELLED', 'Vacation leave', 'On Leave']);
  assert.equal(rows[0].endedAt.toISOString(), '2026-12-04T00:00:00.000Z');
});

test('older status records (before the first entry) are listed as they were written', () => {
  const entries = [{ _id: 'e1', type: 'ON_BREAK', startAt: at('2026-12-01T01:00:00Z'), endAt: at('2026-12-01T01:30:00Z'), createdAt: at('2026-12-01T01:00:00Z') }];
  const legacy = [
    { _id: 'h1', status: 'ABSENT', note: 'Family matter', timestamp: at('2026-10-01T00:00:00Z') },
    { _id: 'h2', status: 'ON_BREAK', note: '', timestamp: at('2026-12-01T01:00:01Z') }, // written with e1: not twice
  ];
  const rows = statusTimeline({ entries, events: [], legacy, now });
  assert.deepEqual(rows.map((r) => [r.id, r.kind]), [['e1', 'STATUS'], ['h1', 'OLD']]);
  assert.deepEqual([rows[1].label, rows[1].reason, rows[1].state, rows[1].endAt], ['ABSENT', 'Family matter', 'ENDED', null]);
});

test('nothing recorded gives an empty list', () => {
  assert.deepEqual(statusTimeline({ now }), []);
});
