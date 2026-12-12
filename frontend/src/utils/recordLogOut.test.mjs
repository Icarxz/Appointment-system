import assert from 'node:assert/strict';
import test from 'node:test';
import { recordLogOut } from './recordLogOut.ts';

const store = (token) => { globalThis.localStorage = { getItem: (key) => (key === 'token' ? token : null) }; };

test('logging out tells the server who is leaving, before the browser forgets the log in', () => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init]); };
  store('abc');
  recordLogOut('http://api');
  assert.deepEqual(calls, [['http://api/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer abc' }, keepalive: true }]]);
});

test('no connection never stops the log out, and nothing is sent without a log in', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('offline'); };
  store('abc');
  recordLogOut('http://api');
  await new Promise((r) => setTimeout(r, 5));
  store(null);
  recordLogOut('http://api');
  assert.equal(calls, 1);
});
