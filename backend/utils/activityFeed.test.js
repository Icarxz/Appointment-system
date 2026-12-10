const test = require('node:test');
const assert = require('node:assert/strict');
const { activityPipeline, activityRow } = require('./activityFeed');

const stage = (pipeline, name) => pipeline.find((s) => Object.keys(s)[0] === name);

test('appointment events written once per person collapse into one row', () => {
  const pipeline = activityPipeline({ eventType: 'APPOINTMENT_STATUS_CHANGED' }, { skip: 0, limit: 50 });
  assert.deepEqual(pipeline[0], { $match: { eventType: 'APPOINTMENT_STATUS_CHANGED' } });
  const group = stage(pipeline, '$group').$group;
  // Same appointment + same event + same moment = one row; anything else keeps its own _id.
  assert.deepEqual(group._id, {
    $cond: [
      { $ifNull: ['$details.appointmentId', false] },
      { appointmentId: '$details.appointmentId', eventType: '$eventType', occurredAt: '$occurredAt' },
      '$_id',
    ],
  });
  assert.deepEqual(group.people, { $push: '$userId' });
});

test('the student copy is kept, so the row reads from the student side first', () => {
  const pipeline = activityPipeline({}, null);
  const sortIndex = pipeline.findIndex((s) => s.$sort && 'details.recordRole' in s.$sort);
  const groupIndex = pipeline.findIndex((s) => s.$group);
  assert.ok(sortIndex > 0 && sortIndex < groupIndex);
  assert.equal(pipeline[sortIndex].$sort['details.recordRole'], -1); // STUDENT sorts after FACULTY
});

test('the count and the page are taken after collapsing, newest first', () => {
  const pipeline = activityPipeline({}, { skip: 50, limit: 50 });
  const facet = pipeline[pipeline.length - 1].$facet;
  assert.deepEqual(facet.total, [{ $count: 'count' }]);
  assert.deepEqual(facet.rows, [{ $sort: { occurredAt: -1, _id: -1 } }, { $skip: 50 }, { $limit: 50 }]);
});

test('the CSV export (no page) returns plain rows, not one large facet document', () => {
  const pipeline = activityPipeline({}, null);
  assert.equal(pipeline.some((s) => s.$facet), false);
  assert.deepEqual(pipeline[pipeline.length - 1], { $sort: { occurredAt: -1, _id: -1 } });
});

test('a collapsed appointment row names both people, student first', () => {
  const names = new Map([['s1', 'Ana Cruz'], ['f1', 'Prof. Reyes'], ['a1', 'Admin One']]);
  const row = activityRow({
    occurredAt: '2026-11-02T01:00:00.000Z',
    actorId: { _id: 'f1', name: 'Prof. Reyes' },
    actorRole: 'FACULTY',
    userId: 's1',
    people: ['s1', 'f1'],
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    details: { toStatus: 'APPROVED' },
  }, names);
  assert.deepEqual(row, {
    time: '2026-11-02T01:00:00.000Z',
    actorName: 'Prof. Reyes',
    actorRole: 'FACULTY',
    subjectName: 'Ana Cruz, Prof. Reyes',
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    description: 'Appointment approved.',
  });
});

test('other rows keep one subject; system and missing people read plainly', () => {
  const names = new Map([['u1', 'Ben Lim']]);
  const base = { occurredAt: 't', eventType: 'ROLE_CHANGED', details: { fromRole: 'STUDENT', toRole: 'FACULTY' } };
  assert.equal(activityRow({ ...base, actorRole: 'SYSTEM', people: ['u1'] }, names).actorName, 'System');
  assert.equal(activityRow({ ...base, actorRole: 'SYSTEM', people: ['u1'] }, names).subjectName, 'Ben Lim');
  assert.equal(activityRow({ ...base, actorRole: 'ADMIN', people: ['gone'] }, names).actorName, 'Unknown');
  assert.equal(activityRow({ ...base, actorRole: 'ADMIN', people: ['gone'] }, names).subjectName, 'Unknown');
});
