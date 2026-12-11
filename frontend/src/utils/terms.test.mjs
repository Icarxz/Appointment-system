import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BANNED, TERMS, findBanned } from './terms.ts';
import { LANDING } from './landingCopy.ts';

// Every string inside a value, however deeply nested.
const strings = (v) => (typeof v === 'string' ? [v] : Object.values(v).flatMap(strings));

// Page source with comments removed: comments may explain an old word ("was How it Works") without showing it.
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const withoutComments = (src) => src.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('the check catches each banned word and passes the agreed words', () => {
  for (const bad of ['Appoint a consultation', 'Set an appointment', 'Book now', 'Prof. Cruz', 'approves or declines',
    '2 seats left', 'live status', 'state the purpose of your meeting', 'Sign in', 'Sign-in failed', 'Login Successful',
    'talk to a consultant', 'Schedule your consultation today', 'office hours']) {
    assert.ok(findBanned(bad).length > 0, `not caught: ${bad}`);
  }
  for (const good of ['Request a consultation appointment', 'consultation appointments', 'approves or rejects', '2 spots left',
    'Log in', 'Logged in', 'write your Purpose', 'their consultation hours', "the faculty member's answer"]) {
    assert.deepEqual(findBanned(good), [], `wrongly caught: ${good}`);
  }
  assert.ok(BANNED.length > 0);
});

test('every sentence on the landing page uses the glossary words only', () => {
  const bad = strings(LANDING).flatMap((s) => findBanned(s).map((f) => `"${f.word}" in "${s}" (use ${f.use})`));
  assert.deepEqual(bad, []);
});

test('the landing page and index.html type no banned word outside the copy file', () => {
  for (const file of ['../components/LandingPage.tsx', '../../index.html']) {
    const found = findBanned(withoutComments(read(file)));
    assert.deepEqual(found, [], `${file}: ${JSON.stringify(found)}`);
  }
});

test('owner decisions of Dec 10 are on the page', () => {
  assert.equal(LANDING.howToTitle, 'How to Request a Consultation Appointment');
  assert.equal(LANDING.nav.howTo, 'How to Request');
  assert.equal(LANDING.cta, 'Request a consultation appointment');
  assert.equal(LANDING.logIn, 'Log in');
  assert.equal(LANDING.steps.length, 3);
  // No promise about a changed time until the doc 5 offers are on main.
  assert.ok(!strings(LANDING).some((s) => /differ|another time|new time/i.test(s)));
  assert.ok(LANDING.faqs.some((f) => f.q === `Can I join another student's ${TERMS.appointment}?`));
});
