const test = require('node:test');
const assert = require('node:assert/strict');
const { describeEvent, eventDetailLines } = require('./eventDescription');

test('account detail lines: named facts only, field names but never values', () => {
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_PROVISIONED', details: { source: 'BULK_IMPORT', role: 'STUDENT', email: 'private@example.test' } }),
    ['Created by: Bulk import', 'Role: Student']);
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_PROVISIONED', details: { source: 'GOOGLE_SIGN_IN', role: 'FACULTY' } }),
    ['Created by: Google sign-in', 'Role: Faculty']);
  assert.deepEqual(eventDetailLines({ eventType: 'PROFILE_UPDATED', details: { fields: ['schoolId', 'avatar', 'someNewField'] } }),
    ['Changed: school ID, profile picture, some new field']);
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_ONBOARDED', details: { profileFields: ['gender', 'privacyAcceptedAt'] } }),
    ['Filled in: gender, privacy notice accepted']);
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_ENABLED', details: { fromStatus: 'RESTRICTED', toStatus: 'ACTIVE' } }),
    ['Account status: Restricted to Active']);
  assert.deepEqual(eventDetailLines({ eventType: 'ROLE_CHANGED', details: { fromRole: 'STUDENT', toRole: 'FACULTY', previousRoleDetails: { schoolId: '2020-1' } } }),
    ['Role: Student to Faculty']);
  assert.deepEqual(eventDetailLines({ eventType: 'POSITION_CHANGED', details: { fromPosition: '', toPosition: 'Program Head' } }),
    ['Position: none to Program Head']);
  assert.deepEqual(eventDetailLines({ eventType: 'SIGN_IN_BLOCKED', details: { accountStatus: 'ARCHIVED' } }), ['Account status: Archived']);
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_ACTIVATED', details: { activatedAt: '2026-01-01T00:00:00.000Z' } }), []);
  assert.deepEqual(eventDetailLines({ eventType: 'PROFILE_UPDATED' }), []);
  assert.deepEqual(eventDetailLines({ eventType: 'NOTICE_POSTED', details: { reason: 'private text' } }), []);
});

test('describes account changes without exposing event details', () => {
  assert.equal(describeEvent({ eventType: 'ACCOUNT_PROVISIONED', details: { email: 'private@example.test' } }), 'Account created.');
  assert.equal(describeEvent({
    eventType: 'POSITION_CHANGED',
    details: { fromPosition: 'Faculty', toPosition: 'Dean', sensitive: 'not shown' },
  }), 'Position changed from Faculty to Dean.');
  assert.equal(describeEvent({ eventType: 'SIGN_IN_BLOCKED', details: { accountStatus: 'ARCHIVED' } }), 'Log in blocked because the account is archived.');
});

test('a faculty decision is "rejected", and a disabled account is never called restricted', () => {
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'FACULTY', details: { toStatus: 'REJECTED' } }), 'Appointment request rejected.');
  assert.equal(describeEvent({ eventType: 'SIGN_IN_BLOCKED', details: { accountStatus: 'RESTRICTED' } }), 'Log in blocked because the account is disabled.');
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
});

test('describes schedule and notice actions', () => {
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_STAGED' }), 'Schedule import confirmed and scheduled.');
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_FAILED' }), 'Schedule import could not be applied.');
  assert.equal(describeEvent({ eventType: 'NOTICE_POSTED', details: { reason: 'private text' } }), 'A notice was posted.');
  assert.equal(describeEvent({ eventType: 'ACCOUNT_ONBOARDED' }), 'Account setup completed.');
  assert.equal(describeEvent({ eventType: 'FACULTY_STATUS_CLEARED' }), 'Faculty status cleared.');
  assert.equal(describeEvent({ eventType: 'UNKNOWN_EVENT', details: { token: 'secret' } }), 'Activity recorded.');
});
