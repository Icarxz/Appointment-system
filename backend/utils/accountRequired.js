// CCIS Sync 10: every account detail is required except Gender. Checked on the account as it will be saved (not only on the
// fields that were sent), by the Admin's Edit account route and by the person's own "Confirm details" step.
// Student: name, School ID, program, year and section. Faculty: name, Employee ID, position, program and employment type.
// Dean: name, Employee ID, position and program (a Dean has no employment type). A Program Head's program comes from the position.
// Same rules as frontend/src/utils/accountForm.ts.
const { validateId } = require('./idValidator');
const { isValidCohort } = require('./studentCohort');
const { isApprovedFacultyPosition } = require('./facultyPositions');
const { effectiveProgram } = require('./programs');
const { isEmploymentType } = require('./employment');

// "BS INFO 3A" -> { program: 'BS INFO', year: '3', section: 'A' }, or null.
const parseCohortLabel = (label) => {
  const m = String(label || '').trim().match(/^(.+)\s+(\d+)([A-Za-z])$/);
  return m && isValidCohort(m[1], m[2], m[3].toUpperCase()) ? { program: m[1], year: m[2], section: m[3].toUpperCase() } : null;
};

// The first missing or invalid required detail, as { field, error }, or null when the account is complete.
function missingAccountField(user) {
  const name = String(user?.name || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 100) return { field: 'name', error: 'Enter the full name (2 to 100 characters).' };
  if (user.role === 'STUDENT') {
    if (!user.schoolId) return { field: 'idValue', error: 'Enter the School ID.' };
    const id = validateId(user.schoolId, 'STUDENT');
    if (!id.ok) return { field: 'idValue', error: id.error };
    if (!parseCohortLabel(user.programPosition)) return { field: 'program', error: 'Choose the Program, Year and Section.' };
    return null;
  }
  if (!user.facultyId) return { field: 'idValue', error: 'Enter the Employee ID.' };
  const id = validateId(user.facultyId, 'EMPLOYEE');
  if (!id.ok) return { field: 'idValue', error: id.error };
  if (!isApprovedFacultyPosition(user.programPosition)) return { field: 'programPosition', error: 'Choose a Position.' };
  if (!effectiveProgram(user)) return { field: 'program', error: 'Choose a Program.' };
  if (user.role === 'FACULTY' && !isEmploymentType(user.employmentType)) return { field: 'employmentType', error: 'Choose an Employment type.' };
  return null;
}

module.exports = { missingAccountField, parseCohortLabel };
