import assert from 'node:assert/strict';
import test from 'node:test';
import { draftsFromUser, carryProgram, missingFields, missingSentence, staffProgramOf, parseCohort } from './accountForm.ts';

const student = { role: 'STUDENT', schoolId: '2023-S00001', facultyId: '', programPosition: 'BS INFO 3A', program: '', employmentType: '' };
const faculty = { role: 'FACULTY', schoolId: '', facultyId: '2020S-00001', programPosition: 'Faculty', program: 'BLIS', employmentType: 'Part-time' };
const fields = (role, d, name = 'Ana Cruz', id = true) => missingFields(role, name, d, id).map(m => m.field);

test('the drafts start from the saved account, both IDs included', () => {
  const d = draftsFromUser({ ...faculty, schoolId: '2019-S00009' });
  assert.deepEqual(d, {
    schoolId: '2019-S00009', employeeId: '2020S-00001',
    cohort: { program: '', year: '', section: '' },
    staff: { position: 'Faculty', program: 'BLIS', employment: 'Part-time' },
  });
  assert.deepEqual(draftsFromUser(student).cohort, { program: 'BS INFO', year: '3', section: 'A' });
});

test('the details remembered from an earlier role are shown again (layer B)', () => {
  const back = draftsFromUser({ ...student, lastStaffPosition: 'Librarian', program: 'BLIS', employmentType: 'Full-time', facultyId: '2020S-00001' });
  assert.deepEqual(back.staff, { position: 'Librarian', program: 'BLIS', employment: 'Full-time' });
  assert.equal(back.employeeId, '2020S-00001');
  assert.deepEqual(draftsFromUser({ ...faculty, lastStudentCohort: 'BLIS 2B' }).cohort, { program: 'BLIS', year: '2', section: 'B' });
});

test('switching roles carries the Program over, but never Year or Section, and never replaces a chosen one', () => {
  const s = draftsFromUser(student);
  assert.equal(carryProgram(s, 'FACULTY').staff.program, 'BS INFO');
  const f = draftsFromUser(faculty);
  assert.deepEqual(carryProgram(f, 'STUDENT').cohort, { program: 'BLIS', year: '', section: '' });
  const both = { ...f, cohort: { program: 'BS COMSCI', year: '1', section: 'A' } };
  assert.deepEqual(carryProgram(both, 'STUDENT'), both);
  const head = draftsFromUser({ ...faculty, programPosition: 'Program Head (BS COMSCI)', program: '' });
  assert.equal(carryProgram(head, 'STUDENT').cohort.program, 'BS COMSCI');
});

test('a Program Head\'s program comes from the position', () => {
  const d = draftsFromUser({ ...faculty, programPosition: 'Program Head (BS INFO)', program: 'BLIS' });
  assert.equal(staffProgramOf(d), 'BS INFO');
  assert.deepEqual(fields('FACULTY', { ...d, staff: { ...d.staff, program: '' } }), []);
});

test('every detail is required except gender', () => {
  assert.deepEqual(fields('STUDENT', draftsFromUser(student)), []);
  assert.deepEqual(fields('FACULTY', draftsFromUser(faculty)), []);
  const empty = draftsFromUser({ role: 'FACULTY' });
  assert.deepEqual(fields('STUDENT', empty, '', false), ['name', 'id', 'program', 'year', 'section']);
  assert.deepEqual(fields('FACULTY', empty, 'A B', false), ['id', 'position', 'program', 'employment']);
});

test('a Dean needs a position and a program, never an employment type', () => {
  const dean = draftsFromUser({ role: 'DEAN', facultyId: '2010S-00002', programPosition: 'Dean' });
  assert.deepEqual(fields('DEAN', dean), ['program']);
  assert.deepEqual(fields('DEAN', { ...dean, staff: { ...dean.staff, program: 'BS INFO' } }), []);
});

test('the line under the form names what is missing', () => {
  const m = (role, d, id = true) => missingSentence(missingFields(role, 'Ana Cruz', d, id));
  const empty = draftsFromUser({ role: 'FACULTY' });
  assert.equal(m('FACULTY', empty, false), 'Fill in the Employee ID and choose a Position, a Program and an Employment type.');
  assert.equal(m('DEAN', { ...empty, staff: { ...empty.staff, position: 'Dean' } }), 'Choose a Program.');
  assert.equal(m('STUDENT', draftsFromUser(student), false), 'Fill in the School ID.');
  assert.equal(m('STUDENT', draftsFromUser(student)), '');
});

test('a cohort label is read in the stored format', () => {
  assert.deepEqual(parseCohort('BS COMSCI 2b'), { program: 'BS COMSCI', year: '2', section: 'B' });
  assert.deepEqual(parseCohort('Faculty'), { program: '', year: '', section: '' });
});
