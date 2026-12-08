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
