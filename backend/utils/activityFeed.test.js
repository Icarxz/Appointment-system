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

test('a schedule snapshot never leaves the database: it is dropped right after the match, leaving hasSnapshot', () => {
  const pipeline = activityPipeline({}, null);
  assert.deepEqual(pipeline[1], { $addFields: { hasSnapshot: { $ne: [{ $type: '$details.snapshot' }, 'missing'] } } });
  assert.deepEqual(pipeline[2], { $project: { 'details.snapshot': 0 } });
});

test('a collapsed appointment row names both people, student first, and says what it opens', () => {
  const names = new Map([['s1', { name: 'Ana Cruz', role: 'STUDENT' }], ['f1', { name: 'Prof. Reyes', role: 'FACULTY' }]]);
  const row = activityRow({
    occurredAt: '2026-11-02T01:00:00.000Z',
    actorId: { _id: 'f1', name: 'Prof. Reyes' },
    actorRole: 'FACULTY',
    userId: 's1',
    people: ['s1', 'f1'],
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    details: { toStatus: 'APPROVED', appointmentId: 'apt1' },
  }, names);
  assert.deepEqual(row, {
    time: '2026-11-02T01:00:00.000Z',
    actorName: 'Prof. Reyes',
    actorRole: 'FACULTY',
    subjectName: 'Ana Cruz, Prof. Reyes',
    subjects: [{ _id: 's1', name: 'Ana Cruz', role: 'STUDENT' }, { _id: 'f1', name: 'Prof. Reyes', role: 'FACULTY' }],
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    description: 'Appointment approved.',
    group: 'APPOINTMENT',
    appointmentId: 'apt1',
    hasSnapshot: false,
    detailLines: [],
  });
});

test('schedule rows carry hasSnapshot; account rows carry their detail lines', () => {
  const names = new Map([['f1', { name: 'Prof. Reyes', role: 'FACULTY' }]]);
  const schedule = activityRow({ occurredAt: 't', actorRole: 'FACULTY', people: ['f1'], eventType: 'CLASS_SCHEDULE_ADDED', details: {}, hasSnapshot: true }, names);
  assert.equal(schedule.group, 'SCHEDULE');
  assert.equal(schedule.hasSnapshot, true);
  assert.equal(schedule.appointmentId, null);
  assert.deepEqual(schedule.detailLines, []);
  const account = activityRow({ occurredAt: 't', actorRole: 'ADMIN', people: ['f1'], eventType: 'ACCOUNT_DISABLED', details: { fromStatus: 'ACTIVE', toStatus: 'RESTRICTED' } }, names);
  assert.equal(account.group, 'ACCOUNT');
  assert.deepEqual(account.detailLines, ['Account status: Active to Restricted']);
});

test('other rows keep one subject; system and missing people read plainly', () => {
  const names = new Map([['u1', { name: 'Ben Lim', role: 'FACULTY' }]]);
  const base = { occurredAt: 't', eventType: 'ROLE_CHANGED', details: { fromRole: 'STUDENT', toRole: 'FACULTY' } };
  assert.equal(activityRow({ ...base, actorRole: 'SYSTEM', people: ['u1'] }, names).actorName, 'System');
  assert.equal(activityRow({ ...base, actorRole: 'SYSTEM', people: ['u1'] }, names).subjectName, 'Ben Lim');
  assert.equal(activityRow({ ...base, actorRole: 'ADMIN', people: ['gone'] }, names).actorName, 'Unknown');
  assert.equal(activityRow({ ...base, actorRole: 'ADMIN', people: ['gone'] }, names).subjectName, 'Unknown');
});

test('a term change is about the term calendar, not about the Admin who made it, and shows its facts', () => {
  const names = new Map([['a1', { name: 'Admin One', role: 'ADMIN' }]]);
  const row = activityRow({
    occurredAt: 't', actorId: { _id: 'a1', name: 'Admin One' }, actorRole: 'ADMIN', people: ['a1'], eventType: 'TERM_DELETED',
    details: { term: 'Summer', academicYear: '2025-2026', startDate: '2026-05-04', endDate: '2026-07-10' },
  }, names);
  assert.equal(row.group, 'TERM');
  assert.equal(row.subjectName, 'Term calendar');
  assert.deepEqual(row.subjects, []);
  assert.deepEqual(row.detailLines, ['Dates: May 4, 2026 to Jul 10, 2026']);
});
