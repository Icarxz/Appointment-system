import assert from 'node:assert/strict';
import test from 'node:test';
import { canChange, lockedHoursText, editorIntro } from './scheduleAdmin.ts';

test('the Admin changes classes only; the owner changes everything (option A)', () => {
  assert.equal(canChange('class', true), true);
  assert.equal(canChange('consultation', true), false);
  assert.equal(canChange('added', true), false);
  for (const kind of ['class', 'consultation', 'added']) assert.equal(canChange(kind, false), true);
});

test('the wording names the owner', () => {
  assert.equal(lockedHoursText('Ana Cruz'), 'Only Ana Cruz can change consultation hours.');
  assert.equal(lockedHoursText(''), 'Only the faculty member can change consultation hours.');
  assert.equal(editorIntro('Ana Cruz', true), "Add, edit, or remove Ana Cruz's class schedules. Consultation hours are shown, but only Ana Cruz can change them. Their weekly view updates after you save.");
  assert.match(editorIntro('Ana Cruz', false), /^Add, edit, or remove class schedules and consultation hours\./);
});
