const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeOutcomes } = require('./consultationInsights');

test('CCIS Sync 17: Offer declined has its own bucket, never a cancellation or "other"', () => {
  const o = summarizeOutcomes([
    { _id: 'CANCELLED BY STUDENT', count: 1 }, { _id: 'CANCELLED BY FACULTY', count: 2 },
    { _id: 'CANCELLED (FACULTY ON LEAVE)', count: 3 }, { _id: 'OFFER DECLINED', count: 4 },
  ]);
  assert.deepEqual(o.cancelled, { total: 6, byStudent: 1, byFaculty: 2, onLeave: 3 });
  assert.equal(o.offerDeclined, 4);
  assert.equal(o.other, 0);
  assert.equal(o.total, 10);
});
