import assert from 'node:assert/strict';
import test from 'node:test';
import { fileNameShowsName, matchFacultyByFilename, needsNameConfirmation } from './facultyMatch.ts';

const faculty = [
  { _id: 'carl', name: 'Carl Spence' },
  { _id: 'carl-percy', name: 'Carl Spence Percy' },
  { _id: 'jane', name: 'Jane Doe' },
];

test('exact filename match does not require confirmation', () => {
  assert.equal(needsNameConfirmation('Carl Spence.pdf', 'carl', faculty), false);
});

test('an ambiguous filename accepts any faculty among its candidates', () => {
  assert.equal(needsNameConfirmation('Carl Spence.pdf', 'carl-percy', faculty), false);
  assert.equal(needsNameConfirmation('Carl Spence.pdf', 'jane', faculty), true);
});

test('an unmatched or misspelled filename requires confirmation for an assigned faculty', () => {
  assert.equal(needsNameConfirmation('Jnae Doe.pdf', 'jane', faculty), true);
  assert.equal(needsNameConfirmation('unknown.pdf', 'jane', faculty), true);
});

test('an unassigned file does not require confirmation', () => {
  assert.equal(needsNameConfirmation('unknown.pdf', '', faculty), false);
});

// A faculty member or Dean importing their own schedule (owner decision, Dec 12, 2026): a file name that does not show
// their name asks for a confirmation first. It never blocks.
test('the faculty member\'s own file names are recognised, also with the surname alone', () => {
  for (const file of ['SILVA-SARAH-MAE-FEB-2.pdf', 'Sarah Mae Silva.pdf', 'silva_sarah.pdf', 'SILVA.pdf', 'Silva, Sarah Mae - updated.pdf']) {
    assert.equal(fileNameShowsName(file, 'Sarah Mae Silva'), true, file);
  }
});

test('another person\'s file name, or one without a name, is not taken as theirs', () => {
  for (const file of ['FORTALEZA-RONNIE-FEB-2.pdf', 'scan0001.pdf', 'Sarah Cruz.pdf', 'MAE.pdf', 'SARAH.pdf']) {
    assert.equal(fileNameShowsName(file, 'Sarah Mae Silva'), false, file);
  }
});

test('surnames of two or more words written first are matched', () => {
  assert.equal(fileNameShowsName('DELA CRUZ, JUAN.pdf', 'Juan Dela Cruz'), true);
  assert.equal(fileNameShowsName('DE GUZMAN, MARK ANTHONY.pdf', 'Mark Anthony De Guzman'), true);
  assert.equal(fileNameShowsName('DELA-CRUZ.pdf', 'Juan Dela Cruz'), false); // the last word alone is "Cruz"
  const list = [{ _id: 'juan', name: 'Juan Dela Cruz' }, { _id: 'mark', name: 'Mark Anthony De Guzman' }];
  assert.equal(matchFacultyByFilename('DELA CRUZ, JUAN.pdf', list).candidates[0]?._id, 'juan');
  assert.equal(matchFacultyByFilename('DE GUZMAN, MARK ANTHONY.pdf', list).candidates[0]?._id, 'mark');
});

