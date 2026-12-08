const test = require('node:test');
const assert = require('node:assert');
const { summarizeOutcomes } = require('./consultationInsights');

test('Doc 5: Cancelled by Admin and Offer declined get their own buckets (never "on leave" or "other")', () => {
  const o = summarizeOutcomes([
    { _id: 'CANCELLED BY STUDENT', count: 1 }, { _id: 'CANCELLED BY FACULTY', count: 2 },
    { _id: 'CANCELLED (FACULTY ON LEAVE)', count: 3 }, { _id: 'CANCELLED BY ADMIN', count: 4 },
    { _id: 'OFFER DECLINED', count: 5 },
  ]);
  assert.deepStrictEqual(o.cancelled, { total: 10, byStudent: 1, byFaculty: 2, byAdmin: 4, onLeave: 3 });
  assert.strictEqual(o.offerDeclined, 5);
  assert.strictEqual(o.other, 0);
  assert.strictEqual(o.total, 15);
});
