import assert from 'node:assert/strict';
import test from 'node:test';
import { roleChangeText } from './roleChange.ts';
import { findBanned } from './terms.ts';

const ask = (fromRole, toRole, pending = 0, approved = 0) => roleChangeText({ name: 'Maria Santos', fromRole, toRole, open: { pending, approved } });

test('the question names the person, both roles and the number of open appointments', () => {
  const { title, count, confirmLabel } = ask('FACULTY', 'STUDENT', 2, 1);
  assert.equal(title, 'Change Maria Santos from Faculty to Student?');
  assert.equal(count, 'Maria Santos has 3 open consultation appointments: 2 pending requests and 1 approved.');
  assert.equal(confirmLabel, 'Change role');
});

test('the number is written correctly for one, for one kind only, and for none', () => {
  assert.equal(ask('FACULTY', 'DEAN', 1, 0).count, 'Maria Santos has 1 open consultation appointment: 1 pending request.');
  assert.equal(ask('FACULTY', 'DEAN', 0, 1).count, 'Maria Santos has 1 open consultation appointment: 1 approved.');
  assert.equal(ask('FACULTY', 'DEAN').count, 'Maria Santos has no open consultation appointments.');
});

test('it says what happens to the open appointments in each change', () => {
  assert.match(ask('FACULTY', 'STUDENT', 1).effect, /can no longer approve, reject, cancel or complete them/);
  assert.match(ask('DEAN', 'STUDENT', 1).effect, /can no longer approve, reject, cancel or complete them/);
  assert.match(ask('STUDENT', 'FACULTY', 1).effect, /can no longer cancel them/);
  assert.match(ask('STUDENT', 'DEAN', 1).effect, /can no longer cancel them/);
  assert.match(ask('FACULTY', 'DEAN', 1).effect, /Consultation Settings/);
  assert.match(ask('DEAN', 'FACULTY', 1).effect, /stay in the Requests page/);
  assert.equal(ask('FACULTY', 'STUDENT').effect, ''); // nothing is open
});

test('every text uses the words of the system', () => {
  for (const from of ['STUDENT', 'FACULTY', 'DEAN']) for (const to of ['STUDENT', 'FACULTY', 'DEAN']) {
    for (const text of Object.values(ask(from, to, 1, 2))) assert.deepEqual(findBanned(text), [], text);
  }
});
