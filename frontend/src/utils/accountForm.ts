// CCIS Sync 10: the account form shared by the Admin's Edit account modal and the person's own Profile confirmation step.
// Every detail is required except Gender. Same rules as the server (backend/utils/accountRequired.js), which checks them again.
import { PROGRAMS, programOfPosition } from './programs.ts';

export type AccountRole = 'STUDENT' | 'FACULTY' | 'DEAN';

// "BS INFO 3A" -> { program: 'BS INFO', year: '3', section: 'A' }, else all ''.
export const parseCohort = (pp?: string) => {
  const m = (pp || '').trim().match(/^(.*\S)\s+(\d+)([A-Za-z]+)$/);
  return m ? { program: m[1], year: m[2], section: m[3].toUpperCase() } : { program: '', year: '', section: '' };
};

// What the form holds. Each role keeps its own draft, so switching the Role dropdown back and forth loses nothing.
export interface AccountDrafts {
  schoolId: string;            // the Student's ID
  employeeId: string;          // the Faculty / Dean ID
  cohort: { program: string; year: string; section: string };
  staff: { position: string; program: string; employment: string };
}

interface UserLike {
  role?: string; schoolId?: string; facultyId?: string; programPosition?: string; program?: string; employmentType?: string;
  lastStudentCohort?: string; lastStaffPosition?: string;
}

// The drafts for an account as it is saved: its own role's details, and the remembered details of the other role
// (lastStudentCohort / lastStaffPosition, written by the server at a role change). The IDs, staff program and employment type stay on the account.
export function draftsFromUser(u: UserLike): AccountDrafts {
  const student = u.role === 'STUDENT';
  const position = (student ? u.lastStaffPosition : u.programPosition) || '';
  const program = u.program && PROGRAMS.includes(u.program) ? u.program : '';
  return {
    schoolId: u.schoolId || '',
    employeeId: u.facultyId || '',
    cohort: parseCohort(student ? u.programPosition : u.lastStudentCohort),
    staff: { position, program: programOfPosition(position) || program, employment: u.employmentType || '' },
  };
}

// On a role switch the one detail both roles share, the Program, is carried over when the new role has none yet.
// Year and Section cannot be guessed, so they stay as they were.
export function carryProgram(d: AccountDrafts, to: AccountRole): AccountDrafts {
  if (to === 'STUDENT' && !d.cohort.program) {
    const p = programOfPosition(d.staff.position) || d.staff.program;
    return p ? { ...d, cohort: { program: p, year: '', section: '' } } : d;
  }
  if (to !== 'STUDENT' && !d.staff.program && !programOfPosition(d.staff.position) && d.cohort.program) {
    return { ...d, staff: { ...d.staff, program: d.cohort.program } };
  }
  return d;
}

// The staff program the account will have: a Program Head's always comes from the position.
export const staffProgramOf = (d: AccountDrafts) => programOfPosition(d.staff.position) || d.staff.program;

export interface MissingField { field: 'name' | 'id' | 'program' | 'year' | 'section' | 'position' | 'employment'; label: string }

// Every required detail that is still empty, in the order of the form. Gender is never required.
// idComplete: whether the ID of the chosen role is a complete, valid ID (the ID tray checks the format).
export function missingFields(role: AccountRole, name: string, d: AccountDrafts, idComplete: boolean): MissingField[] {
  const out: MissingField[] = [];
  const n = name.replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 100) out.push({ field: 'name', label: 'Full name' });
  if (!idComplete) out.push({ field: 'id', label: role === 'STUDENT' ? 'School ID' : 'Employee ID' });
  if (role === 'STUDENT') {
    if (!d.cohort.program) out.push({ field: 'program', label: 'Program' });
    if (!d.cohort.year) out.push({ field: 'year', label: 'Year' });
    if (!d.cohort.section) out.push({ field: 'section', label: 'Section' });
    return out;
  }
  if (!d.staff.position) out.push({ field: 'position', label: 'Position' });
  if (!staffProgramOf(d)) out.push({ field: 'program', label: 'Program' });
  if (role === 'FACULTY' && !d.staff.employment) out.push({ field: 'employment', label: 'Employment type' });
  return out;
}

// "Fill in the Employee ID and choose a Program and an Employment type." for the line under the form.
export function missingSentence(missing: MissingField[]): string {
  if (!missing.length) return '';
  const typed = missing.filter(m => m.field === 'name' || m.field === 'id').map(m => `the ${m.label}`);
  const chosen = missing.filter(m => m.field !== 'name' && m.field !== 'id').map(m => `${/^[AEIOU]/.test(m.label) ? 'an' : 'a'} ${m.label}`);
  const list = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  const parts = [typed.length ? `fill in ${list(typed)}` : '', chosen.length ? `choose ${list(chosen)}` : ''].filter(Boolean);
  const text = parts.join(' and ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
