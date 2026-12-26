// CCIS Sync 17: the rules of a new time offered for an approved consultation appointment. Run: node --test utils/reschedule.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./reschedule');

const WED = '2026-12-09'; // a Wednesday
const day = {
  classes: [{ dayOfWeek: 3, startTime: '08:00', endTime: '10:00' }],
  official: [{ dayOfWeek: 3, startTime: '13:00', endTime: '17:00' }],
  added: [],
};
const apt = (over = {}) => ({ _id: 'a1', facultyId: 'f1', date: WED, time: '14:00', duration: 60, status: 'APPROVED', ...over });
const openOffer = (over = {}) => ({ state: R.OPEN, key: 'k1', date: WED, time: '16:00', duration: 60, expiresAt: new Date(Date.now() + 36e5), ...over });

test('the student may answer until 1 hour before the EARLIER of the old and the new start', () => {
  assert.equal(R.offerDeadline({ date: WED, time: '14:30' }, { date: WED, time: '15:30' }).toISOString(), '2026-12-09T05:30:00.000Z'); // 1:30 PM Manila
  assert.equal(R.offerDeadline({ date: WED, time: '14:30' }, { date: '2026-12-08', time: '09:00' }).toISOString(), '2026-12-08T00:00:00.000Z'); // 8:00 AM the day before
});

test('an offer is open only on an approved consultation, before its deadline', () => {
  assert.ok(R.isOfferOpen(apt({ reschedule: openOffer() })));
  assert.ok(!R.isOfferOpen(apt({ reschedule: openOffer({ expiresAt: new Date(Date.now() - 1) }) })));
  assert.ok(R.hasLapsed(apt({ reschedule: openOffer({ expiresAt: new Date(Date.now() - 1) }) })));
  assert.ok(!R.isOfferOpen(apt({ status: 'CANCELLED BY FACULTY', reschedule: openOffer() })));
  assert.ok(!R.isOfferOpen(apt({ reschedule: openOffer({ state: R.DECLINED }) })));
  assert.ok(R.awaitsChoice(apt({ reschedule: openOffer({ state: R.DECLINED }) })));
  assert.ok(!R.isOfferOpen(apt()) && !R.awaitsChoice(apt()) && !R.hasLapsed(apt()));
});

test('an open offer holds its new time once per group; a lapsed or declined one holds nothing', () => {
  const rows = [
    apt({ _id: 'g1', reschedule: openOffer() }), apt({ _id: 'g2', reschedule: openOffer() }), // one group, one offer
    apt({ _id: 'x', reschedule: openOffer({ key: 'k2', time: '13:00', expiresAt: new Date(Date.now() - 1) }) }),
    apt({ _id: 'y', reschedule: openOffer({ key: 'k3', time: '15:00', state: R.DECLINED }) }),
  ];
  const held = R.heldTimes(rows);
  assert.equal(held.length, 1);
  assert.deepEqual({ date: held[0].date, time: held[0].time, status: held[0].status }, { date: WED, time: '16:00', status: 'APPROVED' });
  assert.equal(R.heldTimes(rows, { exceptKey: 'k1' }).length, 0);
  assert.equal(R.withHeld(rows).length, rows.length + 1);
});

test('a time fits when its whole length is free; the student may use only the consultation hours', () => {
  const taken = [apt()];
  assert.ok(R.fitsAt({ date: WED, time: '15:00', duration: 60, day, appointments: taken }));
  assert.ok(!R.fitsAt({ date: WED, time: '13:30', duration: 60, day, appointments: taken }));   // runs into the approved 2:00 PM
  assert.ok(!R.fitsAt({ date: WED, time: '09:00', duration: 60, day, appointments: taken }));   // a class
  assert.ok(R.fitsAt({ date: WED, time: '11:00', duration: 60, day, appointments: taken }));    // vacant time: the faculty member may offer it
  assert.ok(!R.fitsAt({ date: WED, time: '11:00', duration: 60, day, appointments: taken, consultOnly: true }));
  assert.ok(!R.fitsAt({ date: WED, time: '16:30', duration: 60, day, appointments: taken }));   // past the end of the hours
  const held = R.withHeld([apt({ reschedule: openOffer() })]);
  assert.ok(!R.fitsAt({ date: WED, time: '16:00', duration: 60, day, appointments: held }));    // held by an open offer
});

test('the choices leave out the current time, times too short for the consultation and blocked times', () => {
  const slots = ['10:00', '11:00', '13:00', '14:00', '15:00', '16:00'].map(start => ({ date: WED, start, kind: start >= '13:00' ? 'OFFICIAL' : 'VACANT' }));
  const forDate = () => day;
  const a = apt({ duration: 90 });
  const got = R.choicesFor({ apt: a, slots, forDate, appointments: [a] }).map(c => c.time);
  // 14:00 is the current time; its own 14:00-15:30 does not block 13:00 or 15:00; 16:00 runs past 5:00 PM.
  assert.deepEqual(got, ['10:00', '11:00', '13:00', '15:00']);
  assert.deepEqual(R.choicesFor({ apt: a, slots, forDate, appointments: [a], consultOnly: true }).map(c => c.time), ['13:00', '15:00']);
  assert.deepEqual(R.choicesFor({ apt: a, slots, forDate, appointments: [a], blocked: (d, t) => t === '10:00' }).map(c => c.time), ['11:00', '13:00', '15:00']);
  // another student's approved 3:00 PM still blocks 3:00 PM (1:00-2:30 PM stays free)
  assert.deepEqual(R.choicesFor({ apt: a, slots, forDate, appointments: [a, apt({ _id: 'b', time: '15:00' })], consultOnly: true }).map(c => c.time), ['13:00']);
  assert.equal(R.choicesFor({ apt: a, slots, forDate, appointments: [a] })[0].duration, 90);
});

test("the student's own other appointments and requests at the new time are a clash; the moved one is not", () => {
  const me = apt();
  const mine = [me, { _id: 'b', date: WED, time: '15:30', duration: 60, status: 'PENDING' }, { _id: 'c', date: WED, time: '10:00', duration: 60, status: 'CANCELLED BY STUDENT' }];
  assert.equal(R.studentClash(mine, me, { date: WED, time: '16:00', duration: 60 })._id, 'b');
  assert.equal(R.studentClash(mine, me, { date: WED, time: '10:00', duration: 60 }), null);
  assert.equal(R.studentClash(mine, me, { date: WED, time: '14:00', duration: 60 }), null);
});

test('the words people see (owner answer Q6)', () => {
  const original = { date: WED, time: '14:30' };
  const offered = { date: WED, time: '15:30' };
  assert.equal(R.messages.offered({ facultyName: 'Prof Sample', original, offered, reason: 'Family emergency', deadline: R.offerDeadline(original, offered) }),
    'Prof Sample asked to move your consultation appointment on Dec 9, 2026 from 2:30 PM to 3:30 PM. Reason: Family emergency. Please accept or decline by 1:30 PM.');
  assert.equal(R.messages.offered({ facultyName: 'Prof Sample', original, offered: { date: '2026-12-10', time: '09:00' }, reason: 'A meeting.', deadline: R.offerDeadline(original, { date: '2026-12-10', time: '09:00' }) }),
    'Prof Sample asked to move your consultation appointment on Dec 9, 2026 from 2:30 PM to Dec 10, 2026 at 9:00 AM. Reason: A meeting. Please accept or decline by 1:30 PM.');
  assert.equal(R.messages.accepted({ studentName: 'Ana Sample', original, offered }),
    'Ana Sample accepted the new time. The consultation appointment moved from Dec 9, 2026 at 2:30 PM to Dec 9, 2026 at 3:30 PM.');
  assert.match(R.messages.declined({ studentName: 'Ana Sample', original, offered }), /stays on Dec 9, 2026 at 2:30 PM until the student chooses another time or cancels\.$/);
  assert.match(R.messages.lapsedStudent({ facultyName: 'Prof Sample', original, offered }), /was not answered in time\. Your consultation appointment stays on Dec 9, 2026 at 2:30 PM\.$/);
  assert.equal(R.cleanReason('  a\n reason  '), 'a reason');
  assert.equal(R.cleanReason('x'.repeat(400)).length, R.REASON_MAX);
});
