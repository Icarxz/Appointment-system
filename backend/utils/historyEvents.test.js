const test = require('node:test');
const assert = require('node:assert/strict');
const { personalAppointmentFilter, personalHistoryFilter, personalHistoryCsv, historyForStaff } = require('./personalHistory');
const { appointmentHistoryEvents } = require('./historyEvents');

test('personal history query scopes can target only the authenticated user', () => {
  assert.deepEqual(personalAppointmentFilter('u1'), {
    $or: [{ studentId: 'u1' }, { facultyId: 'u1' }],
  });
  assert.deepEqual(personalHistoryFilter('u1'), { userId: 'u1', eventType: { $nin: ['LOG_IN', 'LOG_OUT'] } });
});

test('appointment changes append separate owner records with role and status snapshots', () => {
  const events = appointmentHistoryEvents({
    _id: 'apt1', studentId: 'student1', facultyId: 'faculty1', date: '2026-03-01', time: '10:00', status: 'COMPLETED',
  }, 'APPOINTMENT_STATUS_CHANGED', {
    actorId: 'faculty1', actorRole: 'FACULTY', details: { fromStatus: 'APPROVED', toStatus: 'COMPLETED' },
    occurredAt: new Date('2026-03-01T02:00:00.000Z'),
  });

  assert.equal(events.length, 2);
  assert.deepEqual(events.map(event => [event.userId, event.details.recordRole]), [
    ['student1', 'STUDENT'],
    ['faculty1', 'FACULTY'],
  ]);
  assert.equal(events[0].details.fromStatus, 'APPROVED');
  assert.equal(events[0].details.status, 'COMPLETED');
});

test('a staff view of someone else history leaves out their consultation hours (Doc 3), classes stay', () => {
  const block = { dayOfWeek: 1, startTime: '09:00', endTime: '10:00' };
  const history = {
    activatedAt: null,
    events: [
      { eventType: 'ADDED_CONSULTATION_HOURS', details: { ...block, repeat: 'WEEKLY' } },
      { eventType: 'CONSULTATION_HOURS_REPLACED', details: { previous: [block], next: [block] } },
      { eventType: 'CLASS_SCHEDULE_ADDED', details: { subject: 'CS1' } },
    ],
    schedule: {
      classes: [{ ...block, subject: 'CS1' }],
      consultationHours: [block],
      addedHours: [block],
      imports: [{ _id: 'i1', classes: [{ ...block, subject: 'CS2' }], consultationHours: [block] }],
    },
  };
  const staff = historyForStaff(history);
  assert.deepEqual(staff.schedule.consultationHours, []);
  assert.deepEqual(staff.schedule.addedHours, []);
  assert.deepEqual(staff.schedule.imports[0].consultationHours, []);
  assert.equal(staff.schedule.classes[0].subject, 'CS1');
  assert.equal(staff.schedule.imports[0].classes[0].subject, 'CS2');
  assert.deepEqual(staff.events.map((event) => event.details), [{}, {}, { subject: 'CS1' }]); // hour times dropped, the event stays
  assert.equal(history.schedule.consultationHours.length, 1); // the original is not changed
  const csv = personalHistoryCsv(staff, { own: false });
  assert.doesNotMatch(csv, /My /);
  assert.match(csv, /Account and schedule events/);
  assert.match(personalHistoryCsv(history), /My account and schedule events/);
});

test('the CSV status section is the Status & Notices timeline', () => {
  const csv = personalHistoryCsv({
    events: [], appointments: [], schedule: {},
    statusLog: [{
      kind: 'NOTICE', label: 'On Leave', state: 'CANCELLED', reason: 'Sick leave', makeUpInfo: '',
      startAt: new Date('2026-12-15T00:00:00.000Z'), endAt: new Date('2026-12-16T15:59:59.000Z'), endedAt: new Date('2026-12-10T00:00:00.000Z'),
    }],
  });
  assert.match(csv, /My status and notices/);
  assert.match(csv, /2026-12-15 08:00:00,2026-12-16 23:59:59,Notice,On Leave,Cancelled,2026-12-10 08:00:00,Sick leave/);
});

test('personal history CSV includes schedule and appointment history and guards formula cells', () => {
  const csv = personalHistoryCsv({
    events: [{ occurredAt: '2026-01-01T00:00:00.000Z', eventType: 'ROLE_CHANGED', actorRole: 'ADMIN', details: {} }],
    appointments: [{ createdAt: '2026-01-02T00:00:00.000Z', date: '2026-01-03', time: '10:00', status: 'COMPLETED', reason: '=2+2' }],
    activatedAt: '2026-01-01T00:00:00.000Z',
    schedule: {
      classes: [{ dayOfWeek: 1, startTime: '09:00', endTime: '10:00', subject: 'CS1', room: 'A1' }],
      consultationHours: [],
      addedHours: [],
      imports: [{ createdAt: '2026-01-04T00:00:00.000Z', status: 'ACTIVE', effectivityDate: '2026-01-05', classes: [{ subject: 'CS2', dayOfWeek: 2 }], consultationHours: [] }],
    },
  });

  assert.match(csv, /ROLE_CHANGED/);
  assert.match(csv, /2026-01-01 08:00:00/);
  assert.match(csv, /2026-01-02 08:00:00/);
  assert.match(csv, /First activated/);
  assert.match(csv, /Current class/);
  assert.match(csv, /Import record/);
  assert.match(csv, /CS2/);
  assert.match(csv, /'=2\+2/);
});

test('the personal history CSV gives the start, end and length of each consultation', () => {
  const csv = personalHistoryCsv({ appointments: [{ date: '2026-12-17', time: '10:30', duration: 45, status: 'COMPLETED' }, { date: '2026-12-18', time: '09:00', status: 'COMPLETED' }] });
  assert.match(csv, /Start time.*End time.*Length \(minutes\)/);
  assert.match(csv, /2026-12-17.*10:30.*11:15.*45/);
  assert.match(csv, /2026-12-18.*09:00.*10:00.*60/); // an old record without a length
});
