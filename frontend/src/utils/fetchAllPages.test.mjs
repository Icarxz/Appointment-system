import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchAllPages } from './fetchAllPages.ts';

const fakeServer = (total, perPage) => {
  const asked = [];
  const load = async (page) => {
    asked.push(page);
    const items = Array.from({ length: total }, (_, i) => i + 1).slice((page - 1) * perPage, page * perPage);
    return { items, pages: Math.ceil(total / perPage) };
  };
  return { load, asked };
};

test('loads every page in order', async () => {
  const { load, asked } = fakeServer(250, 100);
  const result = await fetchAllPages(load, 20);
  assert.equal(result.items.length, 250);
  assert.equal(result.items[249], 250);
  assert.equal(result.truncated, false);
  assert.deepEqual(asked, [1, 2, 3]);
});

test('stops at the page cap and says so', async () => {
  const { load, asked } = fakeServer(5000, 100);
  const result = await fetchAllPages(load, 20);
  assert.equal(result.items.length, 2000);
  assert.equal(result.truncated, true);
  assert.equal(asked.length, 20);
});

test('an empty list is one request', async () => {
  const { load, asked } = fakeServer(0, 100);
  assert.deepEqual(await fetchAllPages(load, 20), { items: [], truncated: false });
  assert.deepEqual(asked, [1]);
});
