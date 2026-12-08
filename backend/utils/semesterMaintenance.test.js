const test = require('node:test');
const assert = require('node:assert/strict');
const { planCarryOver, planMigration, scheduleFingerprints, fingerprintDiff } = require('./semesterMaintenance');

test('carry-over: only people with an earlier semester and nothing prepared, from their latest semester', () => {
  const plan = planCarryOver('2026-2027-S2', ['a', 'b', 'c', 'd'], [
    { facultyId: 'a', semesterKey: '2025-2026-S2' },
    { facultyId: 'a', semesterKey: '2026-2027-S1', alternation: true },
    { facultyId: 'b', semesterKey: '2026-2027-S1' },
    { facultyId: 'b', semesterKey: '2026-2027-S2' },            // prepared ahead: left alone
    { facultyId: 'c', semesterKey: '2027-2028-S1' },            // only a later semester: nothing to carry
  ]);
  assert.deepEqual(plan, [{ facultyId: 'a', fromKey: '2026-2027-S1', alternation: true, keepSet: null }]);
  assert.deepEqual(planCarryOver(null, ['a'], [{ facultyId: 'a', semesterKey: '2026-2027-S1' }]), []); // on a break nothing activates
});

test('migration plan counts rows and is safe to run again', () => {
  const rows = {
    classes: [{ facultyId: 'f1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }, { facultyId: 'f2', semesterKey: '2026-2027-S1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }],
    official: [{ facultyId: 'f1', dayOfWeek: 2, startTime: '13:00', endTime: '17:00' }],
    added: [],
  };
  const first = planMigration(rows, '2026-2027-S1');
  assert.deepEqual(first.counts.classes, { total: 2, toMigrate: 1, alreadyMigrated: 1 });
  assert.deepEqual(first.facultyIds, ['f1', 'f2']);
  const migrated = { classes: rows.classes.map(r => ({ ...r, semesterKey: '2026-2027-S1' })), official: rows.official.map(r => ({ ...r, semesterKey: '2026-2027-S1' })), added: [] };
  assert.equal(planMigration(migrated, '2026-2027-S1').counts.classes.toMigrate, 0);
  assert.deepEqual(fingerprintDiff(scheduleFingerprints(rows), scheduleFingerprints(migrated)), []);
  migrated.official[0].endTime = '16:00';
  assert.deepEqual(fingerprintDiff(scheduleFingerprints(rows), scheduleFingerprints(migrated)), ['f1']);
});

test('carry-over keeps the chosen set of a semester with Set A / Set B off (Doc 3 Q6)', () => {
  const plan = planCarryOver('2026-2027-S2', ['a'], [{ facultyId: 'a', semesterKey: '2026-2027-S1', alternation: false, keepSet: 'B' }]);
  assert.equal(plan[0].keepSet, 'B');
});
