const test = require('node:test');
const assert = require('node:assert');
const {
  coveredAppointments, idsOf, sameIds, whatText, keptNotice, cancelledNotice, defaultReason,
} = require('./noticeCoverage');

const F = 'F1';
const DAY = '2026-12-09';
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`);
const NOW = at('2026-12-08', '09:00').getTime();
const apt = (o) => ({ facultyId: F, date: DAY, time: '14:30', duration: 60, status: 'APPROVED', studentName: 'Ana', ...o });
const leaveDec9 = { startAt: at(DAY, '00:00'), endAt: at('2026-12-10', '00:00') };

test('a leave covers every Pending and Approved appointment of that faculty member on its days', () => {
  const list = coveredAppointments([
    apt({ _id: 'a' }),
    apt({ _id: 'p', status: 'PENDING', time: '09:00' }),
    apt({ _id: 'done', status: 'COMPLETED' }),
    apt({ _id: 'rej', status: 'REJECTED' }),
    apt({ _id: 'other', facultyId: 'F2' }),
    apt({ _id: 'next', date: '2026-12-10' }),
  ], leaveDec9, F, NOW);
  assert.deepStrictEqual(list.map(x => x._id), ['p', 'a']); // soonest first
  assert.deepStrictEqual(list.map(x => x.newStatus), ['REJECTED', 'CANCELLED BY FACULTY']);
  assert.ok(list.every(x => x.canCancel));
});

test('a meeting covers only overlapping times; back-to-back is not covered', () => {
  const meeting = { startAt: at(DAY, '13:00'), endAt: at(DAY, '15:00') };
  const list = coveredAppointments([
    apt({ _id: 'in', time: '14:30' }),          // 2:30-3:30 overlaps
    apt({ _id: 'before', time: '12:00' }),      // ends 1:00
    apt({ _id: 'after', time: '15:00' }),       // starts 3:00
    apt({ _id: 'long', time: '12:30', duration: 60 }), // 12:30-1:30 overlaps
  ], meeting, F, NOW);
  assert.deepStrictEqual(list.map(x => x._id), ['long', 'in']);
});

test('an open offer counts at its offered time; started appointments are not listed', () => {
  const meeting = { startAt: at(DAY, '15:00'), endAt: at(DAY, '17:00') };
  const offered = apt({ _id: 'o', status: 'PENDING', time: '10:00', offer: { time: '15:30', duration: 30, expiresAt: at(DAY, '14:30') } });
  const list = coveredAppointments([offered], meeting, F, NOW);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].time, '15:30');
  assert.strictEqual(list[0].duration, 30);
  assert.strictEqual(list[0].offered, true);

  const startedNow = at(DAY, '15:10').getTime();
  assert.deepStrictEqual(coveredAppointments([apt({ _id: 's', time: '15:00' })], meeting, F, startedNow), []);
});

test('less than 1 hour before the start, an Approved appointment cannot be cancelled; a Pending one still can', () => {
  const status = { startAt: at(DAY, '14:00'), endAt: at(DAY, '17:00') };
  const now = at(DAY, '14:00').getTime();
  const list = coveredAppointments([
    apt({ _id: 'soon', time: '14:30' }),
    apt({ _id: 'p', status: 'PENDING', time: '14:30', studentName: 'Ben' }),
    apt({ _id: 'later', time: '16:00' }),
  ], status, F, now);
  const byId = Object.fromEntries(list.map(x => [x._id, x]));
  assert.strictEqual(byId.soon.canCancel, false);
  assert.strictEqual(byId.soon.cannotCancel, 'Less than 1 hour before the start.');
  assert.strictEqual(byId.p.canCancel, true);
  assert.strictEqual(byId.later.canCancel, true);
});

test('the list the faculty member saw must still be the list now', () => {
  const list = [{ _id: 'b' }, { _id: 'a' }];
  assert.deepStrictEqual(idsOf(list), ['a', 'b']);
  assert.strictEqual(sameIds(['b', 'a'], idsOf(list)), true);
  assert.strictEqual(sameIds(['a'], idsOf(list)), false);
  assert.strictEqual(sameIds(undefined, idsOf(list)), false);
});

test('what the notice is, in the student message', () => {
  assert.strictEqual(whatText({ source: 'NOTICE', type: 'ON_LEAVE', ...leaveDec9 }), 'posted a leave for Dec 9');
  assert.strictEqual(whatText({ source: 'NOTICE', type: 'ON_LEAVE', startAt: at(DAY, '00:00'), endAt: at('2026-12-12', '00:00') }), 'posted a leave for Dec 9 to Dec 11');
  assert.strictEqual(whatText({ source: 'NOTICE', type: 'IN_MEETING', startAt: at(DAY, '13:00'), endAt: at(DAY, '15:00') }), 'posted a meeting on Dec 9, 1:00 PM to 3:00 PM');
  assert.strictEqual(whatText({ source: 'STATUS', type: 'IN_MEETING', startAt: at(DAY, '13:00'), endAt: at(DAY, '15:00') }), 'is In a Meeting until 3:00 PM today');
  assert.strictEqual(whatText({ source: 'STATUS', type: 'ON_LEAVE', startAt: at(DAY, '13:00'), endAt: at('2026-12-10', '00:00') }), 'is On Leave for the rest of today');
});

test('the owner\'s wording (Q3 A): kept Approved, kept Pending, cancelled, rejected', () => {
  const what = 'posted a leave for Dec 9';
  assert.deepStrictEqual(keptNotice({ facultyName: 'Ana Cruz', what, item: { status: 'APPROVED', time: '14:30' } }), {
    title: 'Your consultation appointment is still Approved',
    message: 'Ana Cruz posted a leave for Dec 9. Your consultation appointment at 2:30 PM is still Approved; please check with the faculty member.',
  });
  assert.strictEqual(keptNotice({ facultyName: 'Ana Cruz', what, item: { status: 'PENDING', time: '14:30' } }).message,
    'Ana Cruz posted a leave for Dec 9. Your request for 2:30 PM is still Pending. The faculty member may approve it, offer you another time or reject the request.');
  assert.strictEqual(keptNotice({ facultyName: 'Ana Cruz', what: 'is In a Meeting until 3:00 PM today', item: { status: 'APPROVED', time: '14:30' } }).message,
    'Ana Cruz is In a Meeting until 3:00 PM today. Your consultation appointment at 2:30 PM is still Approved; please check with the faculty member.');
  assert.strictEqual(cancelledNotice({ facultyName: 'Ana Cruz', reason: 'Sick leave', item: { date: DAY, time: '14:30', newStatus: 'CANCELLED BY FACULTY' } }).message,
    'Ana Cruz cancelled your consultation appointment on Dec 9 at 2:30 PM. Reason: Sick leave.');
  assert.strictEqual(cancelledNotice({ facultyName: 'Ana Cruz', reason: 'Sick leave', item: { date: DAY, time: '14:30', newStatus: 'REJECTED' } }).message,
    'Ana Cruz rejected your request for Dec 9 at 2:30 PM. Reason: Sick leave.');
});

test('glossary: no "Prof.", "professor", "decline", "book" in any student message', () => {
  const what = 'posted a meeting on Dec 9, 1:00 PM to 3:00 PM';
  const texts = [
    ...Object.values(keptNotice({ facultyName: '', what, item: { status: 'APPROVED', time: '14:30' } })),
    ...Object.values(keptNotice({ facultyName: '', what, item: { status: 'PENDING', time: '14:30' } })),
    ...Object.values(cancelledNotice({ facultyName: '', reason: 'r', item: { date: DAY, time: '14:30', newStatus: 'REJECTED' } })),
    ...Object.values(cancelledNotice({ facultyName: '', reason: 'r', item: { date: DAY, time: '14:30', newStatus: 'CANCELLED BY FACULTY' } })),
  ];
  for (const text of texts) assert.doesNotMatch(text, /professor|prof\.|declin|\bbook/i, text);
});

test('the reason filled in for cancelling: the notice reason, or the status name', () => {
  assert.strictEqual(defaultReason({ source: 'NOTICE', reason: 'Sick leave' }), 'Sick leave');
  assert.strictEqual(defaultReason({ source: 'NOTICE', reason: 'Other', reasonOther: 'Board exam duty' }), 'Board exam duty');
  assert.strictEqual(defaultReason({ source: 'STATUS', type: 'IN_MEETING' }), 'In a Meeting');
  assert.strictEqual(defaultReason({ source: 'STATUS', type: 'ON_LEAVE' }), 'On Leave');
});
