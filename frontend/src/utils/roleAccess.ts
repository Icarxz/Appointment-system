// What each role can open and what it cannot do, for "What you can access" in My Profile. roleAccess.test.mjs compares the pages
// with the menus, so a page added to a menu must be added here too. The limits repeat rules the server enforces.

export interface AccessPage { page: string; use: string }
export interface RoleAccess { pages: AccessPage[]; limits: string[] }

const STUDENT: RoleAccess = {
  pages: [
    { page: 'Faculty Status', use: 'See which faculty members are available now and view their schedules.' },
    { page: 'Consultation', use: 'Request a consultation appointment with a faculty member.' },
    { page: 'My Requests', use: 'Follow your requests and cancel the ones that are still open.' },
    { page: 'History', use: 'See your past consultations and account changes.' },
  ],
  limits: [
    'You see only your own requests and consultations.',
    'You see when a faculty member has a class, but not its subject or room.',
    'Only the faculty member you asked can approve or reject your request.',
  ],
};

const FACULTY: RoleAccess = {
  pages: [
    { page: 'Master Schedule', use: 'See and edit your class schedule, consultation hours and notes.' },
    { page: 'Requests', use: 'Approve, reject or cancel the consultation appointments students requested with you.' },
    { page: 'Consultation Log', use: 'Complete the consultations that took place, record the details and print the forms.' },
    { page: 'Status & Notices', use: 'Set your status and announce a meeting or leave.' },
    { page: 'My Analytics', use: 'See the numbers of your own consultations.' },
    { page: 'History', use: 'See your past consultations, schedule changes and account changes.' },
  ],
  limits: [
    'You see only the requests and consultations students have with you.',
    'You cannot change the schedule or the requests of another faculty member.',
  ],
};

const DEAN_CONSULTATIONS: AccessPage[] = [
  FACULTY.pages[0], FACULTY.pages[1], { ...FACULTY.pages[2], page: 'My Consultation Log' }, FACULTY.pages[3], FACULTY.pages[4],
];
const dean = (acceptsConsultations: boolean): RoleAccess => ({
  pages: [
    { page: 'Reports & Analytics', use: 'See the consultation numbers of the whole college.' },
    { page: 'Faculty Roster', use: 'See the current status of every faculty member.' },
    { page: 'Consultation Records', use: 'See and print the completed consultations of all faculty members.' },
    { page: 'Consultation Settings', use: 'Choose whether students can request consultation appointments with you.' },
    ...(acceptsConsultations ? DEAN_CONSULTATIONS : []),
    FACULTY.pages[5],
  ],
  limits: [
    ...(acceptsConsultations ? [] : ['To answer requests yourself, turn on student requests in Consultation Settings.']),
    'You can view the consultations of other faculty members, but you cannot approve, reject or cancel them.',
    'Only the Admin can create or disable accounts and change roles.',
  ],
});

const ADMIN: RoleAccess = {
  pages: [
    { page: 'Appointments', use: 'View all requests and consultation appointments.' },
    { page: 'Class Schedules', use: 'Import and edit the class schedules of the faculty.' },
    { page: 'Create Account', use: 'Create one account, or many from a file.' },
    { page: 'Faculty', use: 'Edit or disable faculty accounts and change roles.' },
    { page: 'Students', use: 'Edit or disable student accounts and change roles.' },
    { page: 'Disabled', use: 'See the disabled accounts and enable them again.' },
    { page: 'Reports & Analytics', use: 'See the consultation numbers of the whole college.' },
    { page: 'Consultation Records', use: 'See and print the completed consultations of all faculty members.' },
    { page: 'History', use: 'See the activity of the whole system and set the dates of each term.' },
  ],
  limits: [
    'You can view consultation appointments, but you cannot approve, reject, cancel or complete them.',
    'You cannot change your own role or disable your own account.',
  ],
};

export function accessFor(role: string, acceptsConsultations = false): RoleAccess {
  if (role === 'STUDENT') return STUDENT;
  if (role === 'FACULTY') return FACULTY;
  if (role === 'DEAN') return dean(acceptsConsultations);
  return role === 'ADMIN' ? ADMIN : { pages: [], limits: [] };
}
