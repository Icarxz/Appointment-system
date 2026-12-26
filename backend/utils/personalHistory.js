const { buildCsv } = require('./csvExport');
const { formatManilaDateTime, manilaNow } = require('./manilaTime');
const { ACTIVITY_GROUPS } = require('./eventGroups');
const { endTimeOf } = require('./timeMath');
const { changeLines, staffDetails } = require('./scheduleChanges');

const { sideFilter } = require('./consultationSides');

// Every consultation the person was in, as the student or as the faculty member. CCIS Sync 12: { side, hidden } narrow it
// to one side, or leave out the side the Admin hid from the person's own History.
const personalAppointmentFilter = (userId, options) => sideFilter(userId, options);

// Log ins and log outs are for the Admin's System Activity page only, never part of a personal history.
const personalHistoryFilter = (userId) => ({ userId, eventType: { $nin: ACTIVITY_GROUPS.LOGIN } });

function personalHistoryCsv(history, { own = true } = {}) {
  const events = (history.events || []).map(event => {
    const { scheduleChanges, hoursChanged, ...details } = event.details || {}; // written out in words in the last column
    return [formatManilaDateTime(event.occurredAt), event.eventType, event.actorRole, JSON.stringify(details), changeLines(event.eventType, event.details).join('; ')];
  });
  const appointments = (history.appointments || []).map(appointment => [
    formatManilaDateTime(appointment.createdAt), 'APPOINTMENT', appointment.date, appointment.time,
    endTimeOf(appointment.time, appointment.duration), appointment.duration || 60, appointment.status,
    appointment.reason, appointment.casePresented, appointment.interventionTaken, appointment.remarks,
  ]);
  // Status & Notices (utils/statusTimeline.js), one row per status or notice
  const KIND = { STATUS: 'Status', NOTICE: 'Notice', OLD: 'Older record' };
  const STATE = { UPCOMING: 'Upcoming', NOW: 'Now', ENDED: 'Ended', ENDED_EARLY: 'Ended early', CANCELLED: 'Cancelled' };
  const statuses = (history.statusLog || []).map(row => [
    formatManilaDateTime(row.startAt), row.endAt ? formatManilaDateTime(row.endAt) : '', KIND[row.kind] || row.kind, row.label,
    STATE[row.state] || row.state, row.endedAt ? formatManilaDateTime(row.endedAt) : '', row.reason, row.makeUpInfo,
  ]);
  const classes = (history.schedule && history.schedule.classes || []).map(block => [
    'Current class', block.dayOfWeek, block.startTime, block.endTime, block.subject, block.room,
  ]);
  const consultationHours = (history.schedule && history.schedule.consultationHours || []).map(block => [
    'Consultation hours', block.dayOfWeek, block.startTime, block.endTime,
  ]);
  const addedHours = (history.schedule && history.schedule.addedHours || []).map(block => [
    'Added consultation hours', block.dayOfWeek, block.startTime, block.endTime,
  ]);
  const imports = (history.schedule && history.schedule.imports || []).flatMap(entry => [
    [
      formatManilaDateTime(entry.createdAt), entry.status, entry.effectivityDate, entry.term, entry.academicYear,
      'Import record', '', '', '', '', '',
    ],
    ...(entry.classes || []).map(block => [
      formatManilaDateTime(entry.createdAt), entry.status, entry.effectivityDate, entry.term, entry.academicYear,
      'Class', block.dayOfWeek, block.startTime, block.endTime, block.subject, block.room,
    ]),
    ...(entry.consultationHours || []).map(block => [
      formatManilaDateTime(entry.createdAt), entry.status, entry.effectivityDate, entry.term, entry.academicYear,
      'Consultation', block.dayOfWeek, block.startTime, block.endTime, '', '',
    ]),
  ]);

  // own: false when the Admin exports someone else's history, so the titles do not say "My".
  const title = (text) => (own ? `My ${text}` : text.charAt(0).toUpperCase() + text.slice(1));
  return buildCsv([
    { title: 'Account', header: ['Item', 'Timestamp'], rows: [['First activated', formatManilaDateTime(history.activatedAt)]] },
    { title: title('account and schedule events'), header: ['Timestamp', 'Event', 'Actor role', 'Details', 'What changed'], rows: events },
    { title: title('appointments and consultations'), header: ['Created', 'Type', 'Date', 'Start time', 'End time', 'Length (minutes)', 'Status', 'Purpose', 'Case presented', 'Intervention', 'Remarks'], rows: appointments },
    { title: title('status and notices'), header: ['Start', 'Planned end', 'Kind', 'Status', 'State', 'Ended or cancelled', 'Reason', 'Make-up'], rows: statuses },
    { title: title('current schedule'), header: ['Type', 'Day of week', 'Start', 'End', 'Subject', 'Room'], rows: [...classes, ...consultationHours, ...addedHours] },
    { title: 'Schedule import history', header: ['Timestamp', 'Status', 'Effective date', 'Term', 'Academic year', 'Block type', 'Day of week', 'Start', 'End', 'Subject', 'Room'], rows: imports },
  ]);
}

// Keep only the records dated inside { from, to } ('YYYY-MM-DD', either may be empty).
// Each record type is filtered by its own date (docs/history-nav-plan.md section 3.2):
// events by the Manila day they happened, consultations by their scheduled date,
// imports by their effective date, statuses by their timestamp. The current schedule is kept.
function filterPersonalHistory(history, { from = '', to = '' } = {}) {
  const inRange = (day) => !!day && (!from || day >= from) && (!to || day <= to);
  const manilaDay = (value) => (value ? manilaNow(new Date(value)).dateStr : '');
  const schedule = history.schedule || {};
  return {
    ...history,
    events: (history.events || []).filter((event) => inRange(manilaDay(event.occurredAt))),
    appointments: (history.appointments || []).filter((appointment) => inRange(appointment.date)),
    statuses: (history.statuses || []).filter((entry) => inRange(manilaDay(entry.timestamp))),
    statusLog: (history.statusLog || []).filter((row) => inRange(manilaDay(row.startAt))),
    schedule: { ...schedule, imports: (schedule.imports || []).filter((entry) => inRange(entry.effectivityDate)) },
  };
}

// A person's own history: they see that something changed. The old and new values (details.changes,
// utils/accountChanges.js) are for the Admin only.
function historyForSelf(history) {
  return {
    ...history,
    events: (history.events || []).map((event) => {
      const { changes, ...details } = event.details || {};
      return changes ? { ...event, details } : event;
    }),
  };
}

// Someone's history as the Admin sees it (Phase 3 per-user view): consultation hours are shown to the
// faculty member themselves only (Doc 3), so they are left out, also from each import and from the
// details of the hours events and the "What changed" lists (the event itself stays, so the change is still on record). Classes stay.
const HOURS_EVENTS = new Set(['ADDED_CONSULTATION_HOURS', 'ADDED_CONSULTATION_HOURS_REMOVED', 'CONSULTATION_HOURS_REPLACED']);
function historyForStaff(history) {
  const schedule = history.schedule || {};
  return {
    ...history,
    events: (history.events || []).map((event) => (
      HOURS_EVENTS.has(event.eventType) ? { ...event, details: {} } : { ...event, details: staffDetails(event.details) })),
    schedule: {
      ...schedule,
      consultationHours: [],
      addedHours: [],
      imports: (schedule.imports || []).map((entry) => ({ ...entry, consultationHours: [] })),
    },
  };
}

module.exports = { personalAppointmentFilter, personalHistoryFilter, personalHistoryCsv, filterPersonalHistory, historyForSelf, historyForStaff };
