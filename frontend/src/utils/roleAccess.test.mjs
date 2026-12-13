import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { accessFor } from './roleAccess.ts';
import { findBanned } from './terms.ts';

// The menu of a dashboard, as written in its file: every nav item has a section and a label. My Profile is the page itself.
const menu = (file) => {
  const text = readFileSync(new URL(`../components/${file}.tsx`, import.meta.url), 'utf8');
  return [...text.matchAll(/section: ['"][^'"]+['"],\s*icon: ['"]\w+['"](?: as const)?,\s*label: (?:'([^']+)'|"([^"]+)"|`([^`]+)`)/g)]
    .map((m) => (m[1] || m[2] || m[3]).replace(/ \(\$.*$/, '')).filter((label) => label !== 'My Profile');
};
const pages = (...args) => accessFor(...args).pages.map((p) => p.page);
const DEAN_ONLY_WHEN_ON = ['Master Schedule', 'Requests', 'My Consultation Log', 'Status & Notices', 'My Analytics'];

test('the list names the same pages, in the same order, as the menu of each role', () => {
  assert.deepEqual(pages('STUDENT'), menu('StudentDashboard'));
  assert.deepEqual(pages('FACULTY'), menu('FacultyDashboard'));
  assert.deepEqual(pages('DEAN', true), menu('DeanDashboard'));
  assert.deepEqual(pages('ADMIN'), menu('AdminDashboard'));
  assert.equal(menu('AdminDashboard').length, 9); // the menus were really found
});

test('a Dean who does not accept requests sees only the pages they have now', () => {
  assert.deepEqual(pages('DEAN', false), menu('DeanDashboard').filter((page) => !DEAN_ONLY_WHEN_ON.includes(page)));
  assert.match(accessFor('DEAN', false).limits.join(' '), /Consultation Settings/);
  assert.doesNotMatch(accessFor('DEAN', true).limits.join(' '), /turn on/i);
});

test('every page says what it is for, every role says what it cannot do, in the words of the system', () => {
  for (const role of ['STUDENT', 'FACULTY', 'DEAN', 'ADMIN']) {
    const { pages: list, limits } = accessFor(role, true);
    assert.ok(limits.length > 0);
    for (const text of [...list.map((p) => p.use), ...limits]) {
      assert.match(text, /^[A-Z].*\.$/, text);
      assert.deepEqual(findBanned(text), [], text);
    }
  }
});

test('an unknown role lists nothing', () => {
  assert.deepEqual(accessFor('OTHER'), { pages: [], limits: [] });
});
