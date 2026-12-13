const test = require('node:test');
const assert = require('node:assert/strict');
const { trackedValues, profileUpdate } = require('./accountChanges');

const student = { role: 'STUDENT', name: 'Ana Cruz', schoolId: '2022-S00001', programPosition: 'BS INFO 3A', gender: 'Female' };

test('a changed name, ID and section keep the old and the new value', () => {
  const before = trackedValues(student);
  const after = { ...student, name: 'Ana Reyes', schoolId: '2022-S00002', programPosition: 'BS INFO 4A' };
  assert.deepEqual(profileUpdate(before, after, ['name', 'idValue', 'program', 'year', 'section']), {
    fields: ['name', 'idValue', 'program', 'year', 'section'],
    changes: [
      { field: 'name', from: 'Ana Cruz', to: 'Ana Reyes' },
      { field: 'schoolId', from: '2022-S00001', to: '2022-S00002' },
      { field: 'programPosition', from: 'BS INFO 3A', to: 'BS INFO 4A' },
    ],
  });
});

test('gender and photo are listed by name only, never with a value', () => {
  const before = trackedValues(student);
  assert.deepEqual(profileUpdate(before, { ...student, gender: 'Male' }, ['gender', 'avatar']), { fields: ['gender', 'avatar'] });
});

test('a value sent again without a change is not an update', () => {
  assert.equal(profileUpdate(trackedValues(student), student, ['name', 'idValue']), null);
});

test('a Program Head position that also moves the program is recorded, though only the position was sent', () => {
  const faculty = { role: 'FACULTY', name: 'Ben Lim', facultyId: 'E-1', program: 'BS INFO', programPosition: 'Faculty' };
  const update = profileUpdate(trackedValues(faculty), { ...faculty, program: 'BLIS', programPosition: 'Program Head (BLIS)' }, []);
  // The position itself has its own event (POSITION_CHANGED).
  assert.deepEqual(update, { fields: [], changes: [{ field: 'program', from: 'BS INFO', to: 'BLIS' }] });
});
