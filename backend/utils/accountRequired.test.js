// Run from backend/: node --test utils/accountRequired.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { missingAccountField, parseCohortLabel } = require('./accountRequired');

const student = { role: 'STUDENT', name: 'Ana Cruz', schoolId: '2023-S00001', programPosition: 'BS INFO 3A' };
const faculty = { role: 'FACULTY', name: 'Ben Reyes', facultyId: '2020S-00001', programPosition: 'Faculty', program: 'BLIS', employmentType: 'Full-time' };
const dean = { role: 'DEAN', name: 'Cora Lim', facultyId: '2010S-00002', programPosition: 'Dean', program: 'BS INFO' };
const field = (u) => missingAccountField(u)?.field || null;

test('a complete student, faculty member and Dean pass, with or without a gender', () => {
  assert.equal(missingAccountField(student), null);
  assert.equal(missingAccountField(faculty), null);
  assert.equal(missingAccountField(dean), null);
  assert.equal(missingAccountField({ ...student, gender: '' }), null);
});

test('each missing detail is named, in the order of the form', () => {
  assert.equal(field({ ...student, name: ' A ' }), 'name');
  assert.equal(field({ ...student, schoolId: '' }), 'idValue');
  assert.equal(missingAccountField({ ...student, schoolId: '' }).error, 'Enter the School ID.');
  assert.equal(field({ ...student, programPosition: 'BS INFO' }), 'program');
  assert.equal(field({ ...faculty, facultyId: undefined }), 'idValue');
  assert.equal(missingAccountField({ ...faculty, facultyId: '' }).error, 'Enter the Employee ID.');
  assert.equal(field({ ...faculty, programPosition: '' }), 'programPosition');
  assert.equal(field({ ...faculty, program: '' }), 'program');
  assert.equal(field({ ...faculty, employmentType: '' }), 'employmentType');
  assert.equal(field({ ...dean, program: '' }), 'program');
});

test('an ID that does not match the format of the role is refused', () => {
  assert.equal(field({ ...student, schoolId: '2020S-00001' }), 'idValue');
  assert.equal(field({ ...faculty, facultyId: '2023-S00001' }), 'idValue');
});

test('a Dean needs no employment type, and a Program Head takes the program from the position', () => {
  assert.equal(missingAccountField({ ...dean, employmentType: undefined }), null);
  assert.equal(missingAccountField({ ...faculty, programPosition: 'Program Head (BS COMSCI)', program: '' }), null);
});

test('a cohort label is read back only when it is a real program, year and section', () => {
  assert.deepEqual(parseCohortLabel('BS COMSCI 2b'), { program: 'BS COMSCI', year: '2', section: 'B' });
  assert.equal(parseCohortLabel('BS COMSCI 2E'), null);
  assert.equal(parseCohortLabel('Faculty'), null);
});
