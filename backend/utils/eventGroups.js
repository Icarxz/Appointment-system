// One list of which history event belongs to which kind of record. The Admin
// filter chips (Account / Log ins / Schedule / Appointment / Term calendar) and the personal History tabs
// both read it, so a new event type is added here once.
const { describeEvent } = require('./eventDescription');

const ACTIVITY_GROUPS = {
  ACCOUNT: [
    'ACCOUNT_ACTIVATED', 'ACCOUNT_ONBOARDED', 'ACCOUNT_DETAILS_CONFIRMED', 'ACCOUNT_PROVISIONED',
    'ACCOUNT_DISABLED', 'ACCOUNT_ENABLED', 'ROLE_CHANGED', 'POSITION_CHANGED', 'PROFILE_UPDATED',
    'SIGN_IN_BLOCKED', 'EMAIL_CHANGED',
  ],
  // Admin only, and left out of the list until the Admin picks this group (routes/history.js activityFilter).
  LOGIN: ['LOG_IN', 'LOG_OUT'],
  SCHEDULE: [
    'SCHEDULE_IMPORT_STAGED', 'SCHEDULE_IMPORT_FAILED', 'SCHEDULE_IMPORT_ACTIVATED',
    'SCHEDULE_IMPORT_CANCELLED', 'SCHEDULE_IMPORT_ROLLED_BACK', 'CLASS_SCHEDULE_ADDED',
    'CLASS_SCHEDULE_UPDATED', 'CLASS_SCHEDULE_REMOVED', 'ADDED_CONSULTATION_HOURS',
    'ADDED_CONSULTATION_HOURS_REMOVED', 'CONSULTATION_HOURS_REPLACED', 'NOTICE_POSTED',
    'NOTICE_CANCELLED', 'FACULTY_STATUS_SET', 'FACULTY_STATUS_CLEARED',
    // Doc 4 schedule tabs and the semester carry-over
    'SCHEDULE_BATCH_SAVED', 'SCHEDULE_TAB_ADDED', 'SCHEDULE_TAB_RENAMED', 'SCHEDULE_TAB_DELETED',
    'SCHEDULE_TAB_ACTIVATED', 'SCHEDULE_ALTERNATE_ON', 'SCHEDULE_ALTERNATE_CHANGED',
    'SCHEDULE_ALTERNATE_OFF', 'SCHEDULE_CARRIED_OVER',
  ],
  APPOINTMENT: [
    'APPOINTMENT_REQUESTED', 'APPOINTMENT_STATUS_CHANGED', 'CONSULTATION_COMPLETED',
    'CONSULTATION_LOG_UPDATED', 'APPEAL_SUBMITTED', 'APPOINTMENT_RESCHEDULED',
  ],
  TERM: ['TERM_ADDED', 'TERM_UPDATED', 'TERM_DELETED'],
};

const GROUP_OF = new Map(
  Object.entries(ACTIVITY_GROUPS).flatMap(([group, types]) => types.map((type) => [type, group])),
);

function eventGroup(eventType) {
  return GROUP_OF.get(eventType) || null;
}

// A personal history event as the screen shows it: the backend's sentence and group. A schedule snapshot
// (utils/scheduleSnapshot.js) stays on the server; hasSnapshot says the change can be shown as it stood.
function presentEvent(event) {
  const { snapshot, ...details } = event.details || {};
  return { ...event, details, description: describeEvent(event), group: eventGroup(event.eventType), hasSnapshot: Boolean(snapshot) };
}

module.exports = { ACTIVITY_GROUPS, eventGroup, presentEvent };
