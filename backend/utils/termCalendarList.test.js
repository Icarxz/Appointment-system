const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTermCalendar, termForDate } = require('./termCalendar');

const summer = { academicYear: '2025-2026', name: 'Summer', startDate: '2026-05-04', endDate: '2026-07-10' };
const lateFirst = { academicYear: '2026-2027', name: 'First Semester', startDate: '2026-08-10', endDate: '2026-12-18' };

test('the calendar lists the default semesters of every academic year in the range, oldest first', () => {
  const list = buildTermCalendar([], { fromYear: 2025, toYear: 2026 });
  assert.deepEqual(list.map((t) => [t.name, t.academicYear, t.startDate, t.endDate, t.source, t.overridden]), [
    ['First Semester', '2025-2026', '2025-08-01', '2025-12-31', 'default', false],
    ['Second Semester', '2025-2026', '2026-01-01', '2026-04-30', 'default', false],
    ['First Semester', '2026-2027', '2026-08-01', '2026-12-31', 'default', false],
    ['Second Semester', '2026-2027', '2027-01-01', '2027-04-30', 'default', false],
  ]);
});

test('Admin terms are added in date order; a default they overlap is marked overridden, not removed', () => {
  const list = buildTermCalendar([summer, lateFirst], { fromYear: 2025, toYear: 2026 });
  assert.deepEqual(list.map((t) => [t.name, t.startDate, t.source, t.overridden]), [
    ['First Semester', '2025-08-01', 'default', false],
    ['Second Semester', '2026-01-01', 'default', false],
    ['Summer', '2026-05-04', 'admin', false],
    ['First Semester', '2026-08-01', 'default', true],
    ['First Semester', '2026-08-10', 'admin', false],
    ['Second Semester', '2027-01-01', 'default', false],
  ]);
});

test('the range always covers the Admin terms, even outside the asked years', () => {
  const old = { academicYear: '2019-2020', name: 'Summer', startDate: '2020-05-04', endDate: '2020-07-10' };
  const list = buildTermCalendar([old], { fromYear: 2025, toYear: 2025 });
  assert.equal(list[0].academicYear, '2019-2020');
  assert.ok(list.some((t) => t.name === 'First Semester' && t.academicYear === '2019-2020'));
  assert.ok(list.some((t) => t.name === 'Second Semester' && t.academicYear === '2025-2026'));
});

test('each listed term agrees with termForDate on its own dates (Admin terms win)', () => {
  const admin = [summer, lateFirst];
  for (const term of buildTermCalendar(admin, { fromYear: 2025, toYear: 2026 }).filter((t) => !t.overridden)) {
    const hit = termForDate(term.startDate, admin);
    assert.deepEqual([hit.name, hit.academicYear], [term.name, term.academicYear], term.startDate);
  }
});

test('broken Admin rows are skipped', () => {
  const list = buildTermCalendar([{ academicYear: '2026-2027', name: 'X', startDate: 'bad', endDate: '2026-09-01' }], { fromYear: 2026, toYear: 2026 });
  assert.equal(list.some((t) => t.name === 'X'), false);
});
