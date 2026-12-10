const test = require('node:test');
const assert = require('node:assert');
const { openWindow, buildSlots } = require('./slots');
const {
  planOffer, needsOffer, isOfferOpen, isOfferExpired, offerDeadline, currentStart, heldOffers, withHeldOffers,
  offerNotice, acceptedNotice, declinedNotice, expiredNotices, declineReason, expiredReason,
} = require('./offers');

// The screenshot case (Doc 5 section 1): two students ask for 2:30 PM, the first is approved for 1 hour.
const DAY = '2026-12-09'; // a Wednesday
const none = { official: [], added: [], classes: [], appointments: [] };
const genesis = { _id: 'g', date: DAY, time: '14:30', duration: 60, status: 'APPROVED' };
const christian = { _id: 'c', date: DAY, time: '14:30', duration: 60, status: 'PENDING', studentName: 'Christian' };
const MORNING = Date.parse(`${DAY}T08:00:00+08:00`);
const windowFor = (apt, appointments) => openWindow({ ...none, date: apt.date, time: apt.time, appointments, excludeId: apt._id });

test('offer deadline is 1 hour before the offered start (Manila time)', () => {
  assert.strictEqual(offerDeadline(DAY, '15:30').toISOString(), '2026-12-09T06:30:00.000Z'); // 2:30 PM Manila
});

test('the screenshot case: 2:30 is taken, so 3:30 PM is offered, not approved', () => {
  const window = windowFor(christian, [genesis]);
  assert.strictEqual(window.start, '15:30');
  const p = planOffer({ window, apt: christian, body: { time: '15:30', duration: 60 }, nowMs: MORNING });
  assert.deepStrictEqual([p.ok, p.time, p.duration, p.expiresAt.toISOString()], [true, '15:30', 60, '2026-12-09T06:30:00.000Z']);
});

test('the requested time and length are approved, not offered; a different length alone is an offer', () => {
  const window = windowFor(christian, []);
  const same = planOffer({ window, apt: christian, body: { time: '14:30', duration: 60 }, nowMs: MORNING });
  assert.deepStrictEqual([same.ok, same.error], [false, 'This is the time the student asked for. Approve it instead.']);
  const shorter = planOffer({ window, apt: christian, body: { duration: 30 }, nowMs: MORNING });
  assert.deepStrictEqual([shorter.ok, shorter.time, shorter.duration], [true, '14:30', 30]);
  assert.strictEqual(needsOffer({ moved: false, lengthChanged: true }), true);
  assert.strictEqual(needsOffer({ moved: false, lengthChanged: false }), false);
});

test('an offer that starts in less than 1 hour cannot be answered in time, so it is refused', () => {
  const window = windowFor(christian, [genesis]);
  const late = Date.parse(`${DAY}T14:45:00+08:00`);
  const p = planOffer({ window, apt: christian, body: { time: '15:30' }, nowMs: late });
  assert.strictEqual(p.ok, false);
  assert.match(p.error, /less than 1 hour/);
});

test('planOffer keeps the approval rules: inside the free time only', () => {
  const window = windowFor(christian, [genesis]);
  const p = planOffer({ window, apt: christian, body: { time: '15:00' }, nowMs: MORNING });
  assert.strictEqual(p.ok, false); // 3:00 PM is inside Genesis's hour
});

const offered = (over = {}) => ({ ...christian, offer: { time: '15:30', duration: 60, expiresAt: offerDeadline(DAY, '15:30') }, ...over });

test('an offer is open until its deadline, then expired; only while PENDING', () => {
  const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+08:00`);
  assert.strictEqual(isOfferOpen(offered(), at('14:29')), true);
  assert.strictEqual(isOfferOpen(offered(), at('14:30')), false);
  assert.strictEqual(isOfferExpired(offered(), at('14:30')), true);
  assert.strictEqual(isOfferOpen(offered({ status: 'APPROVED' }), at('09:00')), false);
  assert.strictEqual(isOfferExpired(offered({ status: 'OFFER DECLINED' }), at('15:00')), false);
  assert.strictEqual(isOfferOpen(christian, at('09:00')), false);
  assert.strictEqual(currentStart(offered()), '15:30');
  assert.strictEqual(currentStart(christian), '14:30');
});

test('an open offer holds its time: no new request, approval or other offer can take it', () => {
  const others = [genesis, offered()];
  assert.deepStrictEqual(heldOffers(others, MORNING).map(h => [h.time, h.duration, h.status, h.reason]), [['15:30', 60, 'APPROVED', '']]);
  // Another student asking for 2:30 now gets 4:30 at the earliest (2:30-3:30 approved, 3:30-4:30 held).
  const third = { _id: 't', date: DAY, time: '14:30', duration: 60, status: 'PENDING' };
  assert.strictEqual(windowFor(third, withHeldOffers(others, MORNING)).start, '16:30');
  // The 3:30 slot is not offered to students while the offer waits; an expired offer holds nothing.
  const slots = buildSlots({ ...none, appointments: withHeldOffers(others, MORNING), today: DAY, nowMs: MORNING, weeks: 1 });
  assert.ok(!slots.some(s => s.date === DAY && s.start === '15:00'));
  assert.strictEqual(heldOffers(others, Date.parse(`${DAY}T14:30:00+08:00`)).length, 0);
});

test('notice wording (owner decisions Q4, expiry A)', () => {
  const apt = offered();
  assert.deepStrictEqual(offerNotice({ facultyName: 'Prof. Reyes', apt: christian, offer: apt.offer }), {
    title: 'New time offered',
    message: 'Prof. Reyes offered 3:30 PM instead of 2:30 PM on Dec 9, 2026. Please accept or decline by 2:30 PM.',
  });
  const shorter = { time: '14:30', duration: 30, expiresAt: offerDeadline(DAY, '14:30') };
  assert.strictEqual(offerNotice({ facultyName: 'Prof. Reyes', apt: christian, offer: shorter }).message,
    'Prof. Reyes offered 2:30 PM for 30 minutes instead of 2:30 PM for 1 hour on Dec 9, 2026. Please accept or decline by 1:30 PM.');
  assert.strictEqual(acceptedNotice(apt).message, 'Christian accepted the time you offered: 3:30 PM on Dec 9, 2026 (1 hour).');
  assert.strictEqual(declinedNotice(apt).message, 'Christian declined the time you offered (3:30 PM on Dec 9, 2026). The request is closed.');
  const [toStudent, toFaculty] = expiredNotices(apt);
  assert.strictEqual(toStudent.message, 'You did not answer the new time offered (3:30 PM on Dec 9, 2026), so the request was closed. Please choose another slot.');
  assert.strictEqual(toFaculty.message, 'Christian did not answer the time you offered (3:30 PM on Dec 9, 2026), so the request was closed.');
  assert.strictEqual(declineReason(apt), 'The student declined the offered time (3:30 PM).');
  assert.strictEqual(expiredReason(apt), 'The student did not answer the offered time (3:30 PM) in time.');
});

// ---- Withdrawing an offer that is no longer free (owner decision Dec 10 2026) ----------------------------------------
const { offerProblem, withdrawnNotices, withdrawnReason } = require('./offers');
const open = { _id: 'c', date: DAY, time: '14:30', duration: 60, status: 'PENDING', studentName: 'Christian',
  offer: { time: '15:30', duration: 60, offeredAt: new Date(MORNING), expiresAt: new Date(`${DAY}T14:30:00+08:00`) } };
const WED = 3;

test('an offer inside the weekday vacant window with nothing in the way is still free', () => {
  assert.strictEqual(offerProblem(open, {}), null);
  // its own held time (withHeldOffers) is not a clash with itself
  assert.strictEqual(offerProblem(open, { taken: heldOffers([open], MORNING) }), null);
});

test('a class saved over the offered time: CLASS (only on that weekday; back-to-back is fine)', () => {
  assert.strictEqual(offerProblem(open, { classes: [{ dayOfWeek: WED, startTime: '16:00', endTime: '17:00' }] }), 'CLASS');
  assert.strictEqual(offerProblem(open, { classes: [{ dayOfWeek: WED, startTime: '16:30', endTime: '18:00' }] }), null);
  assert.strictEqual(offerProblem(open, { classes: [{ dayOfWeek: 4, startTime: '15:30', endTime: '16:30' }] }), null);
});

test('a posted meeting or leave over the offered time: NOTICE (other statuses do not count)', () => {
  const meeting = { type: 'IN_MEETING', startAt: new Date(`${DAY}T16:00:00+08:00`), endAt: new Date(`${DAY}T17:00:00+08:00`) };
  assert.strictEqual(offerProblem(open, { notices: [meeting] }), 'NOTICE');
  const leave = { type: 'ON_LEAVE', startAt: new Date(`${DAY}T00:00:00+08:00`), endAt: new Date('2026-12-10T00:00:00+08:00') };
  assert.strictEqual(offerProblem(open, { notices: [leave] }), 'NOTICE');
  assert.strictEqual(offerProblem(open, { notices: [{ ...meeting, type: 'ON_BREAK' }] }), null);
  assert.strictEqual(offerProblem(open, { notices: [{ ...meeting, startAt: new Date(`${DAY}T16:30:00+08:00`) }] }), null); // starts as it ends
});

test('another approved appointment over the offered time: TAKEN', () => {
  assert.strictEqual(offerProblem(open, { taken: [{ _id: 'x', date: DAY, time: '16:00', duration: 60, status: 'APPROVED' }] }), 'TAKEN');
  assert.strictEqual(offerProblem(open, { taken: [{ _id: 'x', date: '2026-12-10', time: '16:00', duration: 60, status: 'APPROVED' }] }), null);
});

test('consultation hours changed or removed: HOURS outside the vacant window and on weekends', () => {
  const evening = { ...open, offer: { ...open.offer, time: '17:00' } };            // after 5:00 PM: only consultation hours count
  const hours = [{ dayOfWeek: WED, startTime: '17:00', endTime: '19:00' }];
  assert.strictEqual(offerProblem(evening, { official: hours }), null);
  assert.strictEqual(offerProblem(evening, { official: [] }), 'HOURS');             // hours replaced without Wednesday evening
  assert.strictEqual(offerProblem(evening, { added: hours }), null);
  const sat = { ...open, date: '2026-12-12', offer: { ...open.offer, time: '10:00', duration: 30 } }; // Saturday: added hours only
  assert.strictEqual(offerProblem(sat, { added: [{ dayOfWeek: 6, startTime: '09:00', endTime: '11:00' }] }), null);
  assert.strictEqual(offerProblem(sat, { added: [] }), 'HOURS');                    // added hours removed
});

test('the withdrawal notices use the owner\'s words ("faculty member"), for both sides', () => {
  const [toStudent, toFaculty] = withdrawnNotices(open, 'Sarah Mae Silva', 'CLASS');
  assert.deepStrictEqual(toStudent, {
    title: 'Offered time withdrawn',
    message: 'The time Sarah Mae Silva offered (3:30 PM on Dec 9) now falls in a class, so the offer was withdrawn. The faculty member may offer you another time or reject the request.',
  });
  assert.strictEqual(toFaculty.message, 'The time you offered Christian (3:30 PM on Dec 9) now falls in a class, so the offer was withdrawn. You may offer another time or reject the request.');
  assert.match(withdrawnNotices(open, 'X', 'NOTICE')[0].message, /\(3:30 PM on Dec 9\) now falls in a posted meeting or leave, so/);
  assert.match(withdrawnNotices(open, 'X', 'HOURS')[0].message, /is no longer in the consultation hours, so/);
  assert.strictEqual(withdrawnReason('CLASS'), 'The offered time now falls in a class.');
  for (const n of [toStudent, toFaculty]) assert.doesNotMatch(n.message, /Prof\.|professor/i);
});
