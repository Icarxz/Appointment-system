import assert from 'node:assert/strict';
import test from 'node:test';
import { ROLE_LABELS, rolePeriodText, roleTimeline } from './roleTimeline.ts';

const change = (fromRole, toRole, occurredAt) => ({ occurredAt, details: { fromRole, toRole } });
const AUG = '2026-08-03T01:00:00.000Z', OCT = '2026-10-05T01:00:00.000Z', DEC = '2026-12-01T01:00:00.000Z';

test('a person whose role never changed has one role, from the day the account became active', () => {
  assert.deepEqual(roleTimeline('FACULTY', AUG, []), [{ role: 'Faculty', since: AUG, until: null }]);
});

test('each role change closes the role before it, oldest first, whatever order the server sends', () => {
  assert.deepEqual(roleTimeline('DEAN', AUG, [change('FACULTY', 'DEAN', DEC), change('STUDENT', 'FACULTY', OCT)]), [
    { role: 'Student', since: AUG, until: OCT }, { role: 'Faculty', since: OCT, until: DEC }, { role: 'Dean', since: DEC, until: null },
  ]);
});

test('an unknown first day is left empty, never shown as the day of the change', () => {
  assert.deepEqual(roleTimeline('FACULTY', null, [change('STUDENT', 'FACULTY', OCT)])[0], { role: 'Student', since: null, until: OCT });
  // the role changed before the account became active
  assert.deepEqual(roleTimeline('FACULTY', DEC, [change('STUDENT', 'FACULTY', OCT)]), [
    { role: 'Student', since: null, until: OCT }, { role: 'Faculty', since: OCT, until: null },
  ]);
});

test('each role is written with the days that are known', () => {
  const text = (since, until) => rolePeriodText({ role: 'Student', since, until }, (iso) => iso.slice(0, 10));
  assert.equal(text(AUG, OCT), 'Student from 2026-08-03 to 2026-10-05');
  assert.equal(text(AUG, null), 'Student since 2026-08-03');
  assert.equal(text(null, OCT), 'Student until 2026-10-05');
  assert.equal(text(null, null), 'Student');
});

test('a change without a new role is skipped', () => {
  assert.deepEqual(roleTimeline('STUDENT', AUG, [{ occurredAt: OCT, details: {} }]), [{ role: 'Student', since: AUG, until: null }]);
  assert.equal(ROLE_LABELS.ADMIN, 'Admin');
});
