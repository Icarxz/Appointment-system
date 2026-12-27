const test = require('node:test');
const assert = require('node:assert/strict');
const { describeEvent, eventDetailLines } = require('./eventDescription');

test('account detail lines: named facts only, field names but never values', () => {
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_PROVISIONED', details: { source: 'BULK_IMPORT', role: 'STUDENT', email: 'private@example.test' } }),
    ['Created by: Bulk import', 'Role: Student']);
  assert.deepEqual(eventDetailLines({ eventType: 'ACCOUNT_PROVISIONED', details: { source: 'GOOGLE_SIGN_IN', role: 'FACULTY' } }),
    ['Created by: Google log in', 'Role: Faculty']);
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
  // CCIS Sync 17
  assert.equal(describeEvent({ eventType: 'APPOINTMENT_STATUS_CHANGED', actorRole: 'STUDENT', details: { toStatus: 'OFFER DECLINED' } }), 'The student declined the offered time.');
});

test('describes schedule and notice actions', () => {
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_STAGED' }), 'Schedule import confirmed and scheduled.');
  assert.equal(describeEvent({ eventType: 'SCHEDULE_IMPORT_FAILED' }), 'Schedule import could not be applied.');
  assert.equal(describeEvent({ eventType: 'NOTICE_POSTED', details: { reason: 'private text' } }), 'A notice was posted.');
  assert.equal(describeEvent({ eventType: 'ACCOUNT_ONBOARDED' }), 'Account setup completed.');
  assert.equal(describeEvent({ eventType: 'FACULTY_STATUS_CLEARED' }), 'Faculty status cleared.');
  assert.equal(describeEvent({ eventType: 'UNKNOWN_EVENT', details: { token: 'secret' } }), 'Activity recorded.');
});

test('account changes show the old and the new value to the Admin', () => {
  assert.equal(describeEvent({ eventType: 'EMAIL_CHANGED', details: { changes: [{ field: 'email', from: 'a@test.invalid', to: 'b@test.invalid' }] } }), 'Email changed.');
  assert.deepEqual(eventDetailLines({ eventType: 'EMAIL_CHANGED', details: { changes: [{ field: 'email', from: 'a@test.invalid', to: 'b@test.invalid' }] } }),
    ['Email: a@test.invalid to b@test.invalid']);
  assert.deepEqual(eventDetailLines({
    eventType: 'PROFILE_UPDATED',
    details: {
      fields: ['name', 'idValue', 'gender'],
      changes: [{ field: 'name', from: 'Ana Cruz', to: 'Ana Reyes' }, { field: 'schoolId', from: '', to: '2022-S00002' }],
    },
  }), ['Name: Ana Cruz to Ana Reyes', 'School ID: none to 2022-S00002', 'Also changed: gender']);
});

test('log in, log out and term events read plainly', () => {
  assert.equal(describeEvent({ eventType: 'LOG_IN' }), 'Logged in.');
  assert.equal(describeEvent({ eventType: 'LOG_OUT' }), 'Logged out.');
  const term = { term: 'Summer', academicYear: '2025-2026', startDate: '2026-05-04', endDate: '2026-07-10' };
  assert.equal(describeEvent({ eventType: 'TERM_ADDED', details: term }), 'Term added: Summer 2025-2026.');
  assert.equal(describeEvent({ eventType: 'TERM_UPDATED', details: term }), 'Term changed: Summer 2025-2026.');
  assert.equal(describeEvent({ eventType: 'TERM_DELETED', details: term }), 'Term deleted: Summer 2025-2026.');
  assert.deepEqual(eventDetailLines({ eventType: 'TERM_ADDED', details: term }), ['Dates: May 4, 2026 to Jul 10, 2026']);
  assert.deepEqual(eventDetailLines({ eventType: 'TERM_DELETED', details: term }), ['Dates: May 4, 2026 to Jul 10, 2026']);
  assert.deepEqual(eventDetailLines({ eventType: 'TERM_UPDATED', details: { ...term, changes: [{ field: 'endDate', from: '2026-07-03', to: '2026-07-10' }] } }),
    ['End date: Jul 3, 2026 to Jul 10, 2026']);
});

test('CCIS Sync 17: a new time offered for an approved appointment, and each answer, with the old and new time', () => {
  const ev = (action) => describeEvent({ eventType: 'APPOINTMENT_RESCHEDULED', details: { action, fromDate: '2026-12-09', fromTime: '14:30', toDate: '2026-12-10', toTime: '09:00' } });
  assert.equal(ev('OFFERED'), 'New time offered: Dec 10, 2026 at 9:00 AM (the appointment is on Dec 9, 2026 at 2:30 PM).');
  assert.equal(ev('ACCEPTED'), 'The student accepted the new time. Appointment moved from Dec 9, 2026 at 2:30 PM to Dec 10, 2026 at 9:00 AM.');
  assert.equal(ev('DECLINED'), 'The student declined the offered time (Dec 10, 2026 at 9:00 AM). The appointment stays on Dec 9, 2026 at 2:30 PM.');
  assert.equal(ev('CHOSEN'), 'The student chose another time. Appointment moved from Dec 9, 2026 at 2:30 PM to Dec 10, 2026 at 9:00 AM.');
  assert.equal(ev('LAPSED'), 'The new time (Dec 10, 2026 at 9:00 AM) was not answered in time. The appointment stays on Dec 9, 2026 at 2:30 PM.');
});
