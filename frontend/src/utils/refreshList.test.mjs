import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshList } from './refreshList.ts';

const reply = (status, body) => Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

// Runs one refresh of a page that already shows ['old'] and returns what it shows afterwards.
async function shownAfter(request) {
  let shown = ['old'];
  await refreshList(request, (rows) => { shown = rows; });
  return shown;
}

test('a good reply replaces the list, also when it is empty', async () => {
  assert.deepEqual(await shownAfter(reply(200, ['new'])), ['new']);
  assert.deepEqual(await shownAfter(reply(200, [])), []);
});

test('a failed reply keeps the list that is already on the page', async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    assert.deepEqual(await shownAfter(reply(status, { error: 'Server error' })), ['old'], `status ${status}`);
  }
});

test('a dropped connection or a reply that is not a list keeps it too', async () => {
  assert.deepEqual(await shownAfter(Promise.reject(new TypeError('Failed to fetch'))), ['old']);
  assert.deepEqual(await shownAfter(reply(200, { error: 'odd' })), ['old']);
  assert.deepEqual(await shownAfter(reply(200, '<html>Bad gateway</html>')), ['old']);
});
