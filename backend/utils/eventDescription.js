const ROLE_LABELS = { STUDENT: 'Student', FACULTY: 'Faculty', DEAN: 'Dean', ADMIN: 'Admin' };

function describeEvent(event = {}) {
  const details = event.details || {};
  const from = (value) => String(value || 'unspecified');
  const role = (value) => ROLE_LABELS[value] || from(value);
  switch (event.eventType) {
    case 'ACCOUNT_PROVISIONED':
      return 'Account provisioned.';
    case 'ACCOUNT_ACTIVATED':
      return 'Account approved or activated.';
    case 'ACCOUNT_ONBOARDED':
      return 'Account onboarding completed.';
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
      const account = status === 'ARCHIVED' ? 'an archived' : status === 'RESTRICTED' ? 'a restricted' : 'a disabled';
      return `Sign-in blocked for ${account} account.`;
    }
    case 'PROFILE_UPDATED':
      return 'Account profile updated.';
    case 'SCHEDULE_IMPORT_STAGED':
      return 'Schedule import confirmed and scheduled.';
    case 'SCHEDULE_IMPORT_ACTIVATED':
      return 'Schedule import activated.';
    case 'SCHEDULE_IMPORT_FAILED':
      return 'Schedule import could not be applied.';
    case 'SCHEDULE_IMPORT_ROLLED_BACK':
      return 'Schedule import rolled back.';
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
          : 'Appointment request declined.';
      }
      if (status === 'CANCELLED BY STUDENT') return 'Appointment cancelled by the student.';
      if (status === 'CANCELLED BY FACULTY') return 'Appointment cancelled by the faculty member.';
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
    case 'APPEAL_SUBMITTED':
      return 'Appointment appeal submitted.';
    default:
      return 'Activity recorded.';
  }
}

// The facts behind an account event, one short line each, for the Admin drill-down. Only named facts are
// read (never the whole details object), and changed fields are listed by name, never with their values.
const SOURCE_LABELS = { GOOGLE_SIGN_IN: 'Google sign-in', ADMIN: 'Admin', BULK_IMPORT: 'Bulk import' };
const FIELD_LABELS = {
  schoolId: 'school ID', facultyId: 'faculty ID', avatar: 'profile picture', programPosition: 'program or position',
  privacyAcceptedAt: 'privacy notice accepted', gender: 'gender', name: 'name', email: 'email',
};
const fieldLabel = (field) => FIELD_LABELS[field] || String(field).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const titleCase = (value) => { const text = String(value || '').toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };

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
      if (fields(details.fields)) lines.push(`Changed: ${fields(details.fields)}`);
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
