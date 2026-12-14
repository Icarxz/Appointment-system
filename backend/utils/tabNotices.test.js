const test = require('node:test');
const assert = require('node:assert');
const { tabAddedNotice, tabRenamedNotice, tabDeletedNotice } = require('./tabNotices');

test('added: plain and as a copy', () => {
  assert.deepStrictEqual(tabAddedNotice('Schedule 3'), {
    type: 'SCHEDULE_CHANGED', title: 'A schedule was added for you', message: 'The Admin added the schedule Schedule 3.', page: 'schedule',
  });
  assert.strictEqual(tabAddedNotice('Set B', 'Set A').message, 'The Admin added the schedule Set B, a copy of Set A.');
  assert.strictEqual(tabAddedNotice('Set B', null, true).message, 'The Admin added the schedule Set B from a schedule PDF.');
});

test('renamed says both names', () => {
  const n = tabRenamedNotice('Schedule 2', 'Set B');
  assert.strictEqual(n.title, 'Your schedule was renamed');
  assert.strictEqual(n.message, 'The Admin renamed your schedule Schedule 2 to Set B.');
});

test('deleted mentions cancelled imports only when there were some', () => {
  assert.strictEqual(tabDeletedNotice('Set B').message, 'The Admin deleted your schedule Set B.');
  assert.strictEqual(tabDeletedNotice('Set B', 1).message, 'The Admin deleted your schedule Set B. Its scheduled import was cancelled.');
  assert.strictEqual(tabDeletedNotice('Set B', 2).message, 'The Admin deleted your schedule Set B. Its 2 scheduled imports were cancelled.');
  assert.strictEqual(tabDeletedNotice('Set B').title, 'Your schedule was deleted');
});

test('wording follows the glossary', () => {
  const all = [tabAddedNotice('A', 'B'), tabRenamedNotice('A', 'B'), tabDeletedNotice('A', 2)].map(n => `${n.title} ${n.message}`).join(' ');
  assert.doesNotMatch(all, /professor|prof\.|book/i);
});
