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
    case 'APPOINTMENT_TIME_OFFERED': // Doc 5
      return 'A different time was offered to the student.';
    case 'APPOINTMENT_OFFER_WITHDRAWN': { // Doc 5: the offered time stopped being free before the student accepted it
      const why = { CLASS: 'it now falls in a class', NOTICE: 'it now falls in a posted meeting or leave', HOURS: 'it is no longer in the consultation hours' }[details.cause];
      return `The offered time was withdrawn because ${why || 'it is no longer free'}.`;
    }
    case 'APPOINTMENT_CLASS_OVER_PENDING': // Doc 5 F6: a class was saved over this requested time
      return 'A class was saved over this requested time. The student was told; the request is still waiting.';
    case 'APPOINTMENT_NOTICE_KEPT': { // Doc 5 F4: a meeting or leave covers this time; it was kept and the student told
      const notice = details.notice || {};
      const what = notice.source === 'STATUS'
        ? `The status ${notice.type === 'ON_LEAVE' ? 'On Leave' : 'In a Meeting'} was set over this time.`
        : `A ${notice.type === 'ON_LEAVE' ? 'leave' : 'meeting'} was posted over this time.`;
      const kept = String(details.status || '').toUpperCase() === 'PENDING' ? 'The request stays Pending' : 'The consultation appointment stays Approved';
      const why = details.cannotCancel ? ' (it starts in less than 1 hour, so it could not be cancelled)' : '';
      return `${what} ${kept}${why}, and the student was told.`;
    }
    case 'APPOINTMENT_TIME_TAKEN_NOTICE': // Doc 5 F3: another request for an overlapping time was approved
      return "The student was told that another student's request for this time was approved. The request is still waiting.";
    case 'APPOINTMENT_STATUS_CHANGED': {
      const status = String(details.toStatus || '').toUpperCase();
      if (status === 'APPROVED') return details.offerAccepted ? 'The student accepted the offered time. Appointment approved.' : 'Appointment approved.';
      if (status === 'REJECTED') {
        return event.actorRole === 'SYSTEM'
          ? 'Appointment request automatically rejected by the system.'
          : 'Appointment request declined.';
      }
      if (status === 'CANCELLED BY STUDENT') return 'Appointment cancelled by the student.';
      if (status === 'CANCELLED BY FACULTY') return 'Appointment cancelled by the faculty member.';
      if (status === 'CANCELLED BY ADMIN') return details.accountDisabled ? 'Appointment cancelled by the Admin when an account was disabled.' : 'Appointment cancelled by the Admin.';
      if (status === 'OFFER DECLINED') {
        return details.offerExpired
          ? 'The offered time expired without an answer from the student.'
          : 'The student declined the offered time.';
      }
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

module.exports = { describeEvent };
