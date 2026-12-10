const test = require('node:test');
const assert = require('node:assert/strict');
const { describeEvent } = require('./eventDescription');

test('describes account changes without exposing event details', () => {
  assert.equal(describeEvent({ eventType: 'ACCOUNT_PROVISIONED', details: { email: 'private@example.test' } }), 'Account provisioned.');
  assert.equal(describeEvent({
    eventType: 'POSITION_CHANGED',
    details: { fromPosition: 'Faculty', toPosition: 'Dean', sensitive: 'not shown' },
  }), 'Position changed from Faculty to Dean.');
  assert.equal(describeEvent({ eventType: 'SIGN_IN_BLOCKED', details: { accountStatus: 'ARCHIVED' } }), 'Sign-in blocked for an archived account.');
});

test('distinguishes system appointment outcomes from people actions', () => {
  assert.equal(describeEvent({
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    actorRole: 'SYSTEM',
    details: { toStatus: 'REJECTED' },
  }), 'Appointment request automatically rejected by the system.');
  assert.equal(describeEvent({
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    actorRole: 'STUDENT',
    details: { toStatus: 'CANCELLED BY STUDENT' },
  }), 'Appointment cancelled by the student.');
  assert.equal(describeEvent({
    eventType: 'APPOINTMENT_STATUS_CHANGED',
    actorRole: 'SYSTEM',
    details: { toStatus: 'MISSED (FACULTY)' },
  }), 'Appointment automatically marked as missed by the system.');
  // Doc 5: the two statuses that count against neither side
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'ADMIN', details: { toStatus: 'CANCELLED BY ADMIN' } }), 'Appointment cancelled by the Admin.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'STUDENT', details: { toStatus: 'OFFER DECLINED' } }), 'The student declined the offered time.');
  // Doc 5 PR 4a: offers
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'SYSTEM', details: { toStatus: 'OFFER DECLINED', offerExpired: true } }), 'The offered time expired without an answer from the student.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'STUDENT', details: { toStatus: 'APPROVED', offerAccepted: true } }), 'The student accepted the offered time. Appointment approved.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_TIME_OFFERED', actorRole: 'FACULTY', details: {} }), 'A different time was offered to the student.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_OFFER_WITHDRAWN', actorRole: 'SYSTEM', details: {} }), 'The offered time was withdrawn because it is no longer free.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_OFFER_WITHDRAWN', actorRole: 'FACULTY', details: { cause: 'CLASS' } }), 'The offered time was withdrawn because it now falls in a class.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_OFFER_WITHDRAWN', actorRole: 'FACULTY', details: { cause: 'NOTICE' } }), 'The offered time was withdrawn because it now falls in a posted meeting or leave.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_OFFER_WITHDRAWN', actorRole: 'FACULTY', details: { cause: 'HOURS' } }), 'The offered time was withdrawn because it is no longer in the consultation hours.');
  // Doc 5 F6
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_CLASS_OVER_PENDING', actorRole: 'ADMIN', details: {} }), 'A class was saved over this requested time. The student was told; the request is still waiting.');
  // Doc 5 F3
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', details: { toStatus: 'CANCELLED BY ADMIN', accountDisabled: 'u1' } }),
    'Appointment cancelled by the Admin when an account was disabled.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_NOTICE_KEPT', details: { status: 'APPROVED', notice: { source: 'NOTICE', type: 'ON_LEAVE' } } }),
    'A leave was posted over this time. The consultation appointment stays Approved, and the student was told.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_NOTICE_KEPT', details: { status: 'PENDING', cannotCancel: 'x', notice: { source: 'STATUS', type: 'IN_MEETING' } } }),
    'The status In a Meeting was set over this time. The request stays Pending (it starts in less than 1 hour, so it could not be cancelled), and the student was told.');
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_TIME_TAKEN_NOTICE', actorRole: 'SYSTEM', details: {} }), "The student was told that another student's request for this time was approved. The request is still waiting.");
});

test('describes schedule and notice actions', () => {
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_STAGED' }), 'Schedule import confirmed and scheduled.');
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_FAILED' }), 'Schedule import could not be applied.');
  assert.equal(describeEvent({ eventType: 'NOTICE_POSTED', details: { reason: 'private text' } }), 'A notice was posted.');
  assert.equal(describeEvent({ eventType: 'ACCOUNT_ONBOARDED' }), 'Account onboarding completed.');
  assert.equal(describeEvent({ eventType: 'FACULTY_STATUS_CLEARED' }), 'Faculty status cleared.');
  assert.equal(describeEvent({ eventType: 'UNKNOWN_EVENT', details: { token: 'secret' } }), 'Activity recorded.');
});
