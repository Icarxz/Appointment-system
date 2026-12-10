const test = require('node:test');
const assert = require('node:assert');
const { involves, upcomingFor, sameIds, otherPersonNotice } = require('./disableAppointments');

const DAY = '2026-12-09';
const NOW = new Date('2026-12-09T10:00:00+08:00').getTime();
const student = { _id: 'S1', role: 'STUDENT', name: 'Ana Cruz' };
const faculty = { _id: 'F1', role: 'FACULTY', name: 'Ben Reyes' };
const apt = (o) => ({ facultyId: 'F1', studentId: 'S1', studentName: 'Ana Cruz', date: DAY, time: '14:30', status: 'APPROVED', ...o });

test('whose appointments: faculty by facultyId, students by studentId, older records by name', () => {
  assert.strictEqual(involves(faculty, apt()), true);
  assert.strictEqual(involves(faculty, apt({ facultyId: 'F2' })), false);
  assert.strictEqual(involves(student, apt()), true);
  assert.strictEqual(involves(student, apt({ studentId: 'S2' })), false);
  assert.strictEqual(involves(student, apt({ studentId: undefined })), true);
  assert.strictEqual(involves(student, apt({ studentId: undefined, studentName: 'Someone Else' })), false);
});

test('upcoming = Pending and Approved that have not started, soonest first', () => {
  const list = upcomingFor(faculty, [
    apt({ _id: 'late', time: '16:00' }),
    apt({ _id: 'p', status: 'PENDING', time: '11:00' }),
    apt({ _id: 'started', time: '09:30' }),
    apt({ _id: 'done', status: 'COMPLETED', time: '15:00' }),
    apt({ _id: 'rej', status: 'REJECTED', time: '15:00' }),
    apt({ _id: 'tomorrow', date: '2026-12-10', time: '08:00' }),
  ], NOW);
  assert.deepStrictEqual(list.map(x => x._id), ['p', 'late', 'tomorrow']);
});

test('an open offer counts at its offered time', () => {
  const offered = apt({ _id: 'o', status: 'PENDING', time: '09:00', offer: { time: '13:00', duration: 60, expiresAt: new Date('2026-12-09T12:00:00+08:00') } });
  const [item] = upcomingFor(faculty, [offered], NOW);
  assert.strictEqual(item.time, '13:00');
  assert.strictEqual(item.offered, true);
});

test('the list the Admin saw must still be the list now', () => {
  assert.strictEqual(sameIds(['b', 'a'], ['a', 'b']), true);
  assert.strictEqual(sameIds(['a'], ['a', 'b']), false);
  assert.strictEqual(sameIds(undefined, ['a']), false);
});

test('the other person is told, with the reason', () => {
  const item = { date: DAY, time: '14:30', status: 'APPROVED', studentName: 'Ana Cruz', facultyName: 'Ben Reyes' };
  assert.deepStrictEqual(otherPersonNotice({ disabledRole: 'FACULTY', item, reason: 'Resigned' }), {
    title: 'Consultation appointment cancelled by the Admin',
    message: 'The Admin cancelled your consultation appointment with Ben Reyes on Dec 9 at 2:30 PM. Reason: Resigned. You can request another faculty member.',
  });
  assert.strictEqual(otherPersonNotice({ disabledRole: 'DEAN', item: { ...item, status: 'PENDING' }, reason: 'On sabbatical.' }).message,
    'The Admin cancelled your request to Ben Reyes for Dec 9 at 2:30 PM. Reason: On sabbatical. You can request another faculty member.');
  assert.deepStrictEqual(otherPersonNotice({ disabledRole: 'STUDENT', item, reason: 'Transferred' }), {
    title: 'Consultation appointment cancelled by the Admin',
    message: 'The Admin cancelled your consultation appointment with Ana Cruz on Dec 9 at 2:30 PM. Reason: Transferred.',
  });
  const pending = otherPersonNotice({ disabledRole: 'STUDENT', item: { ...item, status: 'PENDING' }, reason: 'Transferred' });
  assert.strictEqual(pending.title, 'Request cancelled by the Admin');
  assert.strictEqual(pending.message, 'The Admin cancelled the request from Ana Cruz for Dec 9 at 2:30 PM. Reason: Transferred.');
});

test('glossary: no "Prof.", "professor", "decline" or "book" in the notices', () => {
  for (const disabledRole of ['STUDENT', 'FACULTY']) {
    for (const status of ['PENDING', 'APPROVED']) {
      const n = otherPersonNotice({ disabledRole, item: { date: DAY, time: '14:30', status, studentName: '', facultyName: '' }, reason: 'r' });
      assert.doesNotMatch(`${n.title} ${n.message}`, /professor|prof\.|declin|\bbook/i);
    }
  }
});
