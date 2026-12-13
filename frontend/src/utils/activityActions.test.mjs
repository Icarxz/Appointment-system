import test from 'node:test';
import assert from 'node:assert/strict';
import { rowAction } from './activityActions.ts';

const faculty = { _id: 'f1', name: 'Prof Reyes', role: 'FACULTY' };
const student = { _id: 's1', name: 'Ana Cruz', role: 'STUDENT' };
const row = (over) => ({ eventType: 'X', group: null, appointmentId: null, subjects: [faculty], detailLines: [], ...over });

test('an appointment event opens its details', () => {
  assert.equal(rowAction(row({ eventType: 'APPOINTMENT_STATUS_CHANGED', group: 'APPOINTMENT', appointmentId: 'a1', subjects: [student, faculty] })), 'details');
});

test('a schedule change opens the faculty calendar; notices and status changes open nothing', () => {
  assert.equal(rowAction(row({ eventType: 'CLASS_SCHEDULE_ADDED', group: 'SCHEDULE' })), 'calendar');
  assert.equal(rowAction(row({ eventType: 'SCHEDULE_TAB_DELETED', group: 'SCHEDULE', subjects: [{ ...faculty, role: 'DEAN' }] })), 'calendar');
  assert.equal(rowAction(row({ eventType: 'NOTICE_POSTED', group: 'SCHEDULE' })), null);
  assert.equal(rowAction(row({ eventType: 'FACULTY_STATUS_SET', group: 'SCHEDULE' })), null);
});

test('no calendar when the person is no longer faculty or Dean, or is unknown', () => {
  assert.equal(rowAction(row({ eventType: 'CLASS_SCHEDULE_ADDED', group: 'SCHEDULE', subjects: [student] })), null);
  assert.equal(rowAction(row({ eventType: 'CLASS_SCHEDULE_ADDED', group: 'SCHEDULE', subjects: [] })), null);
});

test('an account event shows its facts in place, only when it has some', () => {
  assert.equal(rowAction(row({ eventType: 'PROFILE_UPDATED', group: 'ACCOUNT', detailLines: ['Changed: school ID'] })), 'facts');
  assert.equal(rowAction(row({ eventType: 'ACCOUNT_ACTIVATED', group: 'ACCOUNT' })), null);
});

test('a term change shows its facts in place; a log in opens nothing', () => {
  assert.equal(rowAction(row({ eventType: 'TERM_UPDATED', group: 'TERM', subjects: [], detailLines: ['End date: Jul 3, 2026 to Jul 10, 2026'] })), 'facts');
  assert.equal(rowAction(row({ eventType: 'LOG_IN', group: 'LOGIN' })), null);
});
