const test = require('node:test');
const assert = require('node:assert');
const { classCovers, coveredRequests, newlyCovered, resultLine, studentNotice, facultyNotice, listed } = require('./classOverPending');

const DAY = '2026-12-09'; // a Wednesday (dayOfWeek 3)
const MORNING = Date.parse(`${DAY}T08:00:00+08:00`);
const req = (o) => ({ _id: o._id, status: 'PENDING', date: DAY, time: '14:30', duration: 60, studentName: 'Christian', ...o });
const cls = (startTime, endTime, dayOfWeek = 3) => ({ dayOfWeek, startTime, endTime });

test('a class covers a request on the same weekday when the times overlap; back-to-back does not', () => {
  assert.strictEqual(classCovers(cls('14:00', '15:30'), req({ _id: 'a' })), true);
  assert.strictEqual(classCovers(cls('15:00', '16:00'), req({ _id: 'a' })), true);   // overlaps the last half hour
  assert.strictEqual(classCovers(cls('13:00', '14:30'), req({ _id: 'a' })), false);  // ends as the request starts
  assert.strictEqual(classCovers(cls('15:30', '17:00'), req({ _id: 'a' })), false);  // starts as the request ends
  assert.strictEqual(classCovers(cls('14:00', '15:30', 4), req({ _id: 'a' })), false); // another weekday
});

test('only Pending, not started, without an open offer, and only classes in use on that date', () => {
  const rows = [
    req({ _id: 'p' }),
    req({ _id: 'ap', status: 'APPROVED' }),
    req({ _id: 'of', offer: { time: '16:30', duration: 60, expiresAt: new Date(`${DAY}T15:30:00+08:00`) } }),
    req({ _id: 'other', date: '2026-12-16' }), // a week later: that week uses another schedule tab here
  ];
  const classesOn = (date) => (date === DAY ? [cls('14:00', '15:30')] : []);
  assert.deepStrictEqual(coveredRequests(rows, classesOn, MORNING).map(a => a._id), ['p']);
  const late = Date.parse(`${DAY}T14:40:00+08:00`);
  assert.deepStrictEqual(coveredRequests(rows, classesOn, late), []);
});

test('only requests newly covered by the save are told', () => {
  const a = req({ _id: 'a' }), b = req({ _id: 'b', time: '16:00' });
  assert.deepStrictEqual(newlyCovered([a], [a, b]).map(x => x._id), ['b']);
  assert.deepStrictEqual(newlyCovered([a, b], [a]), []);
});

test('the wording: result line, student notice, faculty notice', () => {
  assert.strictEqual(resultLine(0), '');
  assert.strictEqual(resultLine(1), 'This class covers 1 Pending request. Offer another time or reject it.');
  assert.strictEqual(resultLine(3), 'This class covers 3 Pending requests. Offer another time or reject them.');
  assert.strictEqual(resultLine(2, true), 'These classes cover 2 Pending requests. Offer another time or reject them.');
  assert.deepStrictEqual(studentNotice({ facultyName: 'Silva', apt: req({ _id: 'a' }) }), {
    title: 'Your requested time is now in a class',
    message: 'Your request for 2:30 PM on Dec 9 now falls in a class of Silva. The faculty member may offer you another time or reject the request.',
  });
  assert.strictEqual(facultyNotice(1).message, 'This class covers 1 Pending request. Offer another time or reject it. Open Requests to answer it.');
  assert.deepStrictEqual(listed(req({ _id: 'a' })), { _id: 'a', date: DAY, time: '14:30', studentName: 'Christian' });
});

test('glossary: "faculty member", "reject" and "Pending"; never "professor", "Prof." or "decline"', () => {
  const texts = [
    resultLine(1), resultLine(4, true),
    ...Object.values(studentNotice({ facultyName: 'Silva', apt: req({ _id: 'a' }) })),
    ...Object.values(studentNotice({ facultyName: '', apt: req({ _id: 'b' }) })),
    ...Object.values(facultyNotice(2)),
  ];
  for (const text of texts) {
    assert.doesNotMatch(text, /professor|prof\.|declin/i, text);
    assert.doesNotMatch(text, /\bpending\b/, text); // the Status is written Pending
  }
  assert.match(studentNotice({ facultyName: '', apt: req({ _id: 'b' }) }).message, /class of the faculty member\. The faculty member may offer you another time or reject the request\.$/);
});
