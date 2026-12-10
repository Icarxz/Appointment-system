const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { planBackfill, finalStatusEvent } = require('./historyBackfill');

const id = () => new mongoose.Types.ObjectId();
const student = id();
const faculty = id();
const created = new Date('2026-11-10T01:00:00Z');
const updated = new Date('2026-11-11T02:00:00Z');

function apt(extra = {}) {
  return { _id: id(), studentId: student, facultyId: faculty, date: '2026-11-12', time: '14:00', status: 'PENDING', createdAt: created, updatedAt: updated, ...extra };
}

test('a Pending appointment with no events gets one request event per person', () => {
  const a = apt();
  const { groups, summary } = planBackfill([a], []);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].docs.length, 2);
  for (const doc of groups[0].docs) {
    assert.equal(doc.eventType, 'APPOINTMENT_REQUESTED');
    assert.equal(doc.actorRole, 'STUDENT');
    assert.equal(String(doc.actorId), String(student));
    assert.equal(doc.occurredAt.getTime(), created.getTime());
    assert.equal(doc.details.backfilled, true);
    assert.equal(doc.details.status, 'PENDING');
    assert.equal(String(doc.details.appointmentId), String(a._id));
  }
  assert.deepEqual(groups[0].docs.map(d => d.details.recordRole).sort(), ['FACULTY', 'STUDENT']);
  assert.equal(summary.requestEvents, 1);
  assert.equal(summary.statusEvents, 0);
  assert.equal(summary.eventsToWrite, 2);
});

test('the request event shows the time the student asked for and the Pending status', () => {
  const a = apt({ status: 'APPROVED', time: '15:00', requestedTime: '14:00' });
  const { groups } = planBackfill([a], []);
  const request = groups[0].docs.find(d => d.eventType === 'APPOINTMENT_REQUESTED');
  assert.equal(request.details.time, '14:00');
  assert.equal(request.details.status, 'PENDING');
});

test('an Approved appointment also gets its status event, by an unknown person', () => {
  const { groups, summary } = planBackfill([apt({ status: 'APPROVED' })], []);
  const change = groups[0].docs.filter(d => d.eventType === 'APPOINTMENT_STATUS_CHANGED');
  assert.equal(change.length, 2);
  assert.equal(change[0].actorRole, 'UNKNOWN');
  assert.equal(change[0].actorId, null);
  assert.equal(change[0].details.fromStatus, 'PENDING');
  assert.equal(change[0].details.toStatus, 'APPROVED');
  assert.equal(change[0].occurredAt.getTime(), updated.getTime());
  assert.equal(summary.byStatus.APPROVED, 1);
});

test('the record decides who acted: automatic rejection and a miss marked by the system are SYSTEM', () => {
  assert.equal(finalStatusEvent(apt({ status: 'REJECTED', autoRejected: true })).actorRole, 'SYSTEM');
  assert.equal(finalStatusEvent(apt({ status: 'REJECTED' })).actorRole, 'UNKNOWN');
  const missed = new Date('2026-11-12T08:00:00Z');
  const system = finalStatusEvent(apt({ status: 'MISSED (STUDENT)', missedBy: 'SYSTEM', missedAt: missed }));
  assert.equal(system.actorRole, 'SYSTEM');
  assert.equal(system.at.getTime(), missed.getTime());
  assert.equal(system.source, 'missedAt');
  assert.equal(finalStatusEvent(apt({ status: 'MISSED (FACULTY)', missedBy: 'STUDENT' })).actorRole, 'STUDENT');
  assert.equal(finalStatusEvent(apt({ status: 'CANCELLED BY STUDENT' })).fromStatus, null);
  assert.equal(finalStatusEvent(apt()), null);
});

test('a completed consultation is recorded as completed at completedAt, from its corrected miss if any', () => {
  const completedAt = new Date('2026-11-12T07:00:00Z');
  const done = finalStatusEvent(apt({ status: 'COMPLETED', completedAt }));
  assert.equal(done.eventType, 'CONSULTATION_COMPLETED');
  assert.equal(done.fromStatus, 'APPROVED');
  assert.equal(done.at.getTime(), completedAt.getTime());
  assert.equal(finalStatusEvent(apt({ status: 'COMPLETED', completedAt, correctedFrom: 'MISSED (STUDENT)' })).fromStatus, 'MISSED (STUDENT)');
});

test('appointments History already covers are left alone, so a second run adds nothing', () => {
  const a = apt({ status: 'APPROVED' });
  const first = planBackfill([a], []);
  const written = first.groups.flatMap(g => g.docs);
  const second = planBackfill([a], written);
  assert.equal(second.groups.length, 0);
  assert.equal(second.summary.alreadyComplete, 1);
});

test('only the missing part is added: a request event exists but the latest status was never recorded', () => {
  const a = apt({ status: 'CANCELLED BY STUDENT' });
  const earlier = [
    { eventType: 'APPOINTMENT_REQUESTED', occurredAt: created, details: { appointmentId: a._id } },
    { eventType: 'APPOINTMENT_STATUS_CHANGED', occurredAt: new Date('2026-11-12T03:00:00Z'), details: { appointmentId: a._id, toStatus: 'APPROVED' } },
  ];
  const { groups, summary } = planBackfill([a], earlier);
  assert.equal(groups[0].docs.every(d => d.eventType === 'APPOINTMENT_STATUS_CHANGED'), true);
  assert.equal(groups[0].docs[0].details.fromStatus, 'APPROVED');
  // updatedAt (Nov 11) is before the recorded approval (Nov 12), so the event goes just after it
  assert.equal(groups[0].docs[0].occurredAt.getTime(), new Date('2026-11-12T03:00:01Z').getTime());
  assert.equal(groups[0].docs[0].details.occurredAtSource, 'afterEarlierEvent');
  assert.equal(summary.timeAdjusted, 1);
  assert.equal(summary.requestEvents, 0);
});

test('demo records are skipped unless asked; records without a student id still fill the faculty side', () => {
  const demo = apt({ isDemo: true });
  assert.equal(planBackfill([demo], []).summary.skippedDemo, 1);
  assert.equal(planBackfill([demo], [], { includeDemo: true }).groups.length, 1);

  const older = apt({ studentId: undefined });
  const { groups, summary } = planBackfill([older], []);
  assert.equal(groups[0].docs.length, 1);
  assert.equal(groups[0].docs[0].details.recordRole, 'FACULTY');
  assert.equal(groups[0].docs[0].actorId, null);
  assert.equal(summary.withoutStudentId, 1);
});

test('a record without createdAt uses the time inside its id', () => {
  const a = apt({ createdAt: undefined });
  const doc = planBackfill([a], []).groups[0].docs[0];
  assert.equal(doc.details.occurredAtSource, 'idTimestamp');
  assert.equal(doc.occurredAt.getTime(), a._id.getTimestamp().getTime());
});
