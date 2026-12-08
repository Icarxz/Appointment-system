import assert from 'node:assert/strict';
import test from 'node:test';
import { coveredToast } from './classOverPending.ts';

test('no toast when the save covered no Pending request', () => {
  assert.equal(coveredToast({}), null);
  assert.equal(coveredToast({ pendingCovered: [], pendingMessage: '' }), null);
  assert.equal(coveredToast(null), null);
});

test('the toast lists who was covered and says they were told', () => {
  const one = coveredToast({
    pendingMessage: 'This class covers 1 pending request. Offer another time or reject it.',
    pendingCovered: [{ _id: 'a', date: '2026-12-09', time: '14:30', studentName: 'Christian' }],
  });
  assert.deepEqual(one, {
    title: 'This class covers 1 pending request. Offer another time or reject it.',
    description: 'Christian (Dec 9, 2:30 PM). Each student was told; the request stays Pending.',
  });
  const many = coveredToast({
    pendingMessage: 'These classes cover 7 pending requests. Offer another time or reject them.',
    pendingCovered: Array.from({ length: 7 }, (_, i) => ({ _id: String(i), date: '2026-12-09', time: '09:00', studentName: `S${i}` })),
  });
  assert.match(many.description, /^S0 \(Dec 9, 9:00 AM\), .*S4 \(Dec 9, 9:00 AM\), and 2 more\. Each student was told; the requests stay Pending\.$/);
});
