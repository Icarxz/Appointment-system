const test = require('node:test');
const assert = require('node:assert');
const { requestsToTell, sameTimeNotice, overlapsTime } = require('./sameTimeNotice');

// The screenshot case (Doc 5 Q5): two students ask faculty member F for Dec 9, 2:30 PM; the first is approved.
const DAY = '2026-12-09';
const MORNING = Date.parse(`${DAY}T08:00:00+08:00`);
const base = { facultyId: 'F', date: DAY, duration: 60 };
const approved = { ...base, _id: 'g', studentId: 'S1', time: '14:30', status: 'APPROVED' };
const pending = (o) => ({ ...base, status: 'PENDING', ...o });

test('the screenshot case: the second 2:30 PM request is told, with the owner\'s wording', () => {
  const christian = pending({ _id: 'c', studentId: 'S2', time: '14:30' });
  assert.deepStrictEqual(requestsToTell(approved, [approved, christian], MORNING).map(a => a._id), ['c']);
  assert.deepStrictEqual(sameTimeNotice(approved), {
    title: 'Requested time taken',
    message: "Another student's request for 2:30 PM on Dec 9 was approved. Your request is still Pending. The faculty member may offer you another time or reject the request.",
  });
});

test('only overlapping times are told; back-to-back is not an overlap', () => {
  const overlap = pending({ _id: 'o', studentId: 'S2', time: '15:00' });      // 3:00-4:00 overlaps 2:30-3:30
  const before = pending({ _id: 'b', studentId: 'S3', time: '13:30' });       // ends 2:30
  const after = pending({ _id: 'a', studentId: 'S4', time: '15:30' });        // starts 3:30
  const long = pending({ _id: 'l', studentId: 'S5', time: '13:00', duration: 120 }); // 1:00-3:00
  assert.deepStrictEqual(requestsToTell(approved, [overlap, before, after, long], MORNING).map(a => a._id), ['o', 'l']);
  assert.strictEqual(overlapsTime({ time: '13:30', duration: 60 }, approved), false);
});

test('not told: other statuses, another faculty member or day, the same student, a started request', () => {
  const rows = [
    pending({ _id: 'r', studentId: 'S2', time: '14:30', status: 'REJECTED' }),
    pending({ _id: 'p', studentId: 'S2', time: '14:30', facultyId: 'OTHER' }),
    pending({ _id: 'd', studentId: 'S2', time: '14:30', date: '2026-12-10' }),
    pending({ _id: 's', studentId: 'S1', time: '14:30' }),
  ];
  assert.deepStrictEqual(requestsToTell(approved, rows, MORNING), []);
  const late = Date.parse(`${DAY}T14:45:00+08:00`);
  assert.deepStrictEqual(requestsToTell(approved, [pending({ _id: 'x', studentId: 'S2', time: '14:30' })], late), []);
});

test('not told: a request whose offered time still waits for the student', () => {
  const offered = pending({ _id: 'c', studentId: 'S2', time: '14:30', offer: { time: '16:30', duration: 60, expiresAt: new Date(`${DAY}T15:30:00+08:00`) } });
  assert.deepStrictEqual(requestsToTell(approved, [offered], MORNING), []);
});

test('not told: students joining the same group consultation', () => {
  const joiner = pending({ _id: 'j', studentId: 'S2', time: '14:30', groupId: 'g' });
  const stranger = pending({ _id: 'k', studentId: 'S3', time: '14:30' });
  assert.deepStrictEqual(requestsToTell(approved, [joiner, stranger], MORNING).map(a => a._id), ['k']);
  // A joiner approved: the starter and other joiners of that group are not told.
  const approvedJoiner = { ...approved, _id: 'j2', studentId: 'S6', groupId: 'g' };
  const starterPending = pending({ _id: 'g', studentId: 'S1', time: '14:30' });
  assert.deepStrictEqual(requestsToTell(approvedJoiner, [starterPending, joiner, stranger], MORNING).map(a => a._id), ['k']);
});

test('glossary: the notice says "faculty member" and "reject", never "professor", "Prof." or "decline"', () => {
  const { title, message } = sameTimeNotice(approved);
  assert.doesNotMatch(`${title} ${message}`, /professor|prof\.|declin/i);
  assert.match(message, /faculty member/);
  assert.match(message, /still Pending/);
});
