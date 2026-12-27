const ROLE_LABELS = { STUDENT: 'Student', FACULTY: 'Faculty', DEAN: 'Dean', ADMIN: 'Admin' };

// "Dec 9, 2026 at 3:30 PM" from a date "2026-12-09" and a time "15:30" (CCIS Sync 17 history lines).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateTimeText(date, time) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
  if (!d || !t) return 'another time';
  const h = Number(t[1]);
  return `${MONTHS[Number(d[2]) - 1]} ${Number(d[3])}, ${d[1]} at ${((h + 11) % 12) + 1}:${t[2]} ${h >= 12 ? 'PM' : 'AM'}`;
}

const termName = (details) => [details.term, details.academicYear].filter(Boolean).join(' ') || 'unnamed';

function describeEvent(event = {}) {
  const details = event.details || {};
  const from = (value) => String(value || 'unspecified');
  const role = (value) => ROLE_LABELS[value] || from(value);
  switch (event.eventType) {
    case 'ACCOUNT_PROVISIONED':
      return 'Account created.';
    case 'ACCOUNT_ACTIVATED':
      return 'Account activated.';
    case 'ACCOUNT_ONBOARDED':
      return 'Account setup completed.';
    case 'ACCOUNT_DETAILS_CONFIRMED':
      return 'Account details confirmed.';
    case 'ACCOUNT_DISABLED':
      return 'Account disabled.';
    case 'ACCOUNT_ENABLED':
      return 'Account enabled.';
    case 'ROLE_CHANGED':
      return `Role changed from ${role(details.fromRole)} to ${role(details.toRole)}.`;
    case 'POSITION_CHANGED':
      return `Position changed from ${from(details.fromPosition)} to ${from(details.toPosition)}.`;
    case 'SIGN_IN_BLOCKED': {
      const status = String(details.accountStatus || '').toUpperCase();
      return `Log in blocked because the account is ${status === 'ARCHIVED' ? 'archived' : 'disabled'}.`;
    }
    case 'PROFILE_UPDATED':
      return 'Account profile updated.';
    case 'EMAIL_CHANGED':
      return 'Email changed.';
    case 'LOG_IN':
      return 'Logged in.';
    case 'LOG_OUT':
      return 'Logged out.';
    case 'TERM_ADDED':
      return `Term added: ${termName(details)}.`;
    case 'TERM_UPDATED':
      return `Term changed: ${termName(details)}.`;
    case 'TERM_DELETED':
      return `Term deleted: ${termName(details)}.`;
    case 'SCHEDULE_IMPORT_STAGED':
      return 'Schedule import confirmed and scheduled.';
    case 'SCHEDULE_IMPORT_ACTIVATED':
      return 'Schedule import activated.';
    case 'SCHEDULE_IMPORT_FAILED':
      return 'Schedule import could not be applied.';
    case 'SCHEDULE_IMPORT_ROLLED_BACK':
      return 'Schedule import undone.';
    case 'SCHEDULE_IMPORT_CANCELLED':
      return 'Scheduled import cancelled.';
    case 'CLASS_SCHEDULE_ADDED':
      return 'Class added to the schedule.';
    case 'CLASS_SCHEDULE_UPDATED':
      return 'Class schedule updated.';
    case 'CLASS_SCHEDULE_REMOVED':
      return 'Class removed from the schedule.';
    case 'ADDED_CONSULTATION_HOURS':
      return 'Additional consultation hours added.';
    case 'ADDED_CONSULTATION_HOURS_REMOVED':
      return 'Additional consultation hours removed.';
    case 'CONSULTATION_HOURS_REPLACED':
      return 'Consultation hours updated.';
    case 'SCHEDULE_BATCH_SAVED':
      return 'Schedule changes saved.';
    case 'SCHEDULE_TAB_ADDED':
      return 'Schedule added.';
    case 'SCHEDULE_TAB_RENAMED':
      return 'Schedule renamed.';
    case 'SCHEDULE_TAB_DELETED':
      return 'Schedule deleted.';
    case 'SCHEDULE_TAB_ACTIVATED':
      return 'Schedule set active.';
    case 'SCHEDULE_ALTERNATE_ON':
      return 'Alternate weekly turned on.';
    case 'SCHEDULE_ALTERNATE_CHANGED':
      return 'Alternate weekly changed.';
    case 'SCHEDULE_ALTERNATE_OFF':
      return 'Alternate weekly turned off.';
    case 'SCHEDULE_CARRIED_OVER':
      return 'Schedule carried over from the previous semester.';
    case 'NOTICE_POSTED':
      return 'A notice was posted.';
    case 'NOTICE_CANCELLED':
      return 'A notice was cancelled.';
    case 'FACULTY_STATUS_SET':
      return 'Faculty status updated.';
    case 'FACULTY_STATUS_CLEARED':
      return 'Faculty status cleared.';
    case 'APPOINTMENT_REQUESTED':
      return 'Appointment requested.';
    case 'APPOINTMENT_STATUS_CHANGED': {
      const status = String(details.toStatus || '').toUpperCase();
      if (status === 'APPROVED') return 'Appointment approved.';
      if (status === 'REJECTED') {
        return event.actorRole === 'SYSTEM'
          ? 'Appointment request automatically rejected by the system.'
          : 'Appointment request rejected.';
      }
      if (status === 'CANCELLED BY STUDENT') return 'Appointment cancelled by the student.';
      if (status === 'CANCELLED BY FACULTY') return 'Appointment cancelled by the faculty member.';
      if (status === 'OFFER DECLINED') return 'The student declined the offered time.';
      if (status.startsWith('MISSED')) {
        return event.actorRole === 'SYSTEM'
          ? 'Appointment automatically marked as missed by the system.'
          : 'Appointment marked as missed.';
      }
      return 'Appointment status changed.';
    }
    case 'CONSULTATION_COMPLETED':
      return 'Consultation completed.';
    case 'CONSULTATION_LOG_UPDATED':
      return 'Consultation log updated.';
    case 'APPOINTMENT_RESCHEDULED': {
      const old = dateTimeText(details.fromDate, details.fromTime);
      const next = dateTimeText(details.toDate, details.toTime);
      switch (details.action) {
        case 'OFFERED': return `New time offered: ${next} (the appointment is on ${old}).`;
        case 'ACCEPTED': return `The student accepted the new time. Appointment moved from ${old} to ${next}.`;
        case 'DECLINED': return `The student declined the offered time (${next}). The appointment stays on ${old}.`;
        case 'CHOSEN': return `The student chose another time. Appointment moved from ${old} to ${next}.`;
        case 'LAPSED': return `The new time (${next}) was not answered in time. The appointment stays on ${old}.`;
        default: return 'Appointment time changed.';
      }
    }
    case 'APPEAL_SUBMITTED':
      return 'Reason added to a missed or cancelled appointment.';
    default:
      return 'Activity recorded.';
  }
}

// The facts behind an account or term event, one short line each, for the Admin drill-down. Only named facts are
// read (never the whole details object). details.changes (utils/accountChanges.js) holds the old and new value of
// the identity facts and term dates; any other changed field is listed by name, never with its value.
const SOURCE_LABELS = { GOOGLE_SIGN_IN: 'Google log in', ADMIN: 'Admin', BULK_IMPORT: 'Bulk import' };
const FIELD_LABELS = {
  schoolId: 'school ID', facultyId: 'faculty ID', avatar: 'profile picture', programPosition: 'program or position',
  privacyAcceptedAt: 'privacy notice accepted', gender: 'gender', name: 'name', email: 'email',
};
const fieldLabel = (field) => FIELD_LABELS[field] || String(field).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const titleCase = (value) => { const text = String(value || '').toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };

const CHANGE_LABELS = {
  email: 'Email', name: 'Name', schoolId: 'School ID', facultyId: 'Faculty ID', program: 'Program', programPosition: 'Program, year and section',
  term: 'Term name', academicYear: 'Academic year', startDate: 'Start date', endDate: 'End date',
};
const longDate = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const changeLine = ({ field, from, to }) => {
  const show = (value) => (!value ? 'none' : field === 'startDate' || field === 'endDate' ? longDate(value) : value);
  return `${CHANGE_LABELS[field] || fieldLabel(field)}: ${show(from)} to ${show(to)}`;
};
const SHOWN_AS_CHANGES = ['name', 'idValue', 'program', 'year', 'section']; // request fields the change lines already cover

function eventDetailLines(event = {}) {
  const details = event.details || {};
  const role = (value) => ROLE_LABELS[value] || String(value || 'unspecified');
  const fields = (list) => (Array.isArray(list) ? list : []).map(fieldLabel).join(', ');
  const lines = [];
  switch (event.eventType) {
    case 'ACCOUNT_PROVISIONED':
      if (details.source) lines.push(`Created by: ${SOURCE_LABELS[details.source] || titleCase(details.source)}`);
      if (details.role) lines.push(`Role: ${role(details.role)}`);
      break;
    case 'PROFILE_UPDATED':
      if (Array.isArray(details.changes)) {
        lines.push(...details.changes.map(changeLine));
        const others = fields((details.fields || []).filter((field) => !SHOWN_AS_CHANGES.includes(field)));
        if (others) lines.push(`Also changed: ${others}`);
      } else if (fields(details.fields)) lines.push(`Changed: ${fields(details.fields)}`);
      break;
    case 'EMAIL_CHANGED':
    case 'TERM_UPDATED':
      lines.push(...(Array.isArray(details.changes) ? details.changes : []).map(changeLine));
      break;
    case 'TERM_ADDED':
    case 'TERM_DELETED':
      if (details.startDate && details.endDate) lines.push(`Dates: ${longDate(details.startDate)} to ${longDate(details.endDate)}`);
      break;
    case 'ACCOUNT_ONBOARDED':
      if (fields(details.profileFields)) lines.push(`Filled in: ${fields(details.profileFields)}`);
      break;
    case 'ACCOUNT_DISABLED':
    case 'ACCOUNT_ENABLED':
      if (details.fromStatus || details.toStatus) lines.push(`Account status: ${titleCase(details.fromStatus) || 'unspecified'} to ${titleCase(details.toStatus) || 'unspecified'}`);
      break;
    case 'ROLE_CHANGED':
      lines.push(`Role: ${role(details.fromRole)} to ${role(details.toRole)}`);
      break;
    case 'POSITION_CHANGED':
      lines.push(`Position: ${details.fromPosition || 'none'} to ${details.toPosition || 'none'}`);
      break;
    case 'SIGN_IN_BLOCKED':
      if (details.accountStatus) lines.push(`Account status: ${titleCase(details.accountStatus)}`);
      break;
    default:
      break;
  }
  return lines;
}

module.exports = { describeEvent, eventDetailLines };
