// Plans the History events that appointments never got: those made before History was written per
// action (commit ff2c3b6, Nov 25), or changed by a path that wrote no event. Pure: no database here.
// Every planned event carries details.backfilled = true and says where its time came from.
//
// Who acted is filled in only when the record itself says so:
// - the request: the student (only students can create appointments: POST /api/faculty/appointment)
// - automatic rejection (autoRejected) and a miss marked by the system (missedBy SYSTEM): SYSTEM
// - a miss marked by a person: that role from missedBy, without a name
// Everything else is UNKNOWN with no name, because a faculty member or an Admin could have made the change.
const { appointmentHistoryEvents } = require('./historyEvents');

const STATUS_EVENTS = new Set(['APPOINTMENT_STATUS_CHANGED', 'CONSULTATION_COMPLETED']);

function validDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function idTime(id) {
  try {
    return id && typeof id.getTimestamp === 'function' ? id.getTimestamp() : null;
  } catch {
    return null;
  }
}

// When the request was made: createdAt, or the time inside the record's id for records without timestamps.
function requestedAt(apt) {
  const created = validDate(apt.createdAt);
  if (created) return { at: created, source: 'createdAt' };
  const fromId = idTime(apt._id);
  if (fromId) return { at: fromId, source: 'idTimestamp' };
  return null;
}

// The event for the appointment's current status, or null while it is still Pending.
function finalStatusEvent(apt) {
  const status = String(apt.status || '').toUpperCase();
  if (!status || status === 'PENDING') return null;

  let eventType = 'APPOINTMENT_STATUS_CHANGED';
  let fromStatus = null;
  let actorRole = 'UNKNOWN';
  let timeField = 'updatedAt';

  if (status === 'COMPLETED') {
    eventType = 'CONSULTATION_COMPLETED';
    fromStatus = apt.correctedFrom || 'APPROVED';
    timeField = 'completedAt';
  } else if (status === 'APPROVED') {
    fromStatus = 'PENDING';
  } else if (status === 'REJECTED') {
    fromStatus = 'PENDING';
    if (apt.autoRejected) actorRole = 'SYSTEM';
  } else if (status.startsWith('MISSED')) {
    fromStatus = 'APPROVED';
    timeField = 'missedAt';
    if (['SYSTEM', 'FACULTY', 'STUDENT'].includes(apt.missedBy)) actorRole = apt.missedBy;
  }

  let at = validDate(apt[timeField]);
  let source = timeField;
  if (!at && timeField !== 'updatedAt') {
    at = validDate(apt.updatedAt);
    source = 'updatedAt';
  }
  return { eventType, fromStatus, actorRole, at, source };
}

// What History already holds, per appointment: is there a request event, and the latest recorded status.
function summarizeExisting(events) {
  const byAppointment = new Map();
  for (const event of events || []) {
    const id = event && event.details && event.details.appointmentId;
    if (!id) continue;
    const key = String(id);
    const info = byAppointment.get(key) || { hasRequested: false, lastStatus: null, lastAt: null, latestAt: null };
    const at = validDate(event.occurredAt);
    if (at && (!info.latestAt || at > info.latestAt)) info.latestAt = at;
    if (event.eventType === 'APPOINTMENT_REQUESTED') info.hasRequested = true;
    if (STATUS_EVENTS.has(event.eventType) && event.details.toStatus && at && (!info.lastAt || at >= info.lastAt)) {
      info.lastStatus = String(event.details.toStatus).toUpperCase();
      info.lastAt = at;
    }
    byAppointment.set(key, info);
  }
  return byAppointment;
}

function planBackfill(appointments, existingEvents, { includeDemo = false } = {}) {
  const existing = summarizeExisting(existingEvents);
  const groups = [];
  const summary = {
    appointments: 0,
    skippedDemo: 0,
    alreadyComplete: 0,
    noDate: 0,
    requestEvents: 0,
    statusEvents: 0,
    withoutStudentId: 0,
    timeAdjusted: 0,
    byStatus: {},
    byActorRole: {},
  };

  for (const apt of appointments || []) {
    summary.appointments += 1;
    if (apt.isDemo && !includeDemo) {
      summary.skippedDemo += 1;
      continue;
    }
    const info = existing.get(String(apt._id)) || { hasRequested: false, lastStatus: null, lastAt: null, latestAt: null };
    const request = requestedAt(apt);
    if (!request) {
      summary.noDate += 1;
      continue;
    }

    const docs = [];
    if (!info.hasRequested) {
      const asRequested = { ...apt, status: 'PENDING', time: apt.requestedTime || apt.time };
      docs.push(...appointmentHistoryEvents(asRequested, 'APPOINTMENT_REQUESTED', {
        actorId: apt.studentId || null,
        actorRole: 'STUDENT',
        occurredAt: request.at,
        details: { backfilled: true, occurredAtSource: request.source },
      }));
      summary.requestEvents += 1;
      summary.byActorRole.STUDENT = (summary.byActorRole.STUDENT || 0) + 1;
    }

    const final = finalStatusEvent(apt);
    const status = String(apt.status || '').toUpperCase();
    if (final && info.lastStatus !== status) {
      // Never before the request, or before something History already holds for it.
      const floor = Math.max(request.at.getTime(), info.latestAt ? info.latestAt.getTime() : 0);
      let at = final.at;
      let source = final.source;
      if (!at || at.getTime() < floor) {
        at = new Date(floor + 1000);
        source = 'afterEarlierEvent';
        summary.timeAdjusted += 1;
      }
      docs.push(...appointmentHistoryEvents(apt, final.eventType, {
        actorId: null,
        actorRole: final.actorRole,
        occurredAt: at,
        details: {
          fromStatus: info.lastStatus || final.fromStatus,
          toStatus: apt.status,
          backfilled: true,
          occurredAtSource: source,
        },
      }));
      summary.statusEvents += 1;
      summary.byStatus[apt.status] = (summary.byStatus[apt.status] || 0) + 1;
      summary.byActorRole[final.actorRole] = (summary.byActorRole[final.actorRole] || 0) + 1;
    }

    if (!docs.length) {
      summary.alreadyComplete += 1;
      continue;
    }
    if (!apt.studentId) summary.withoutStudentId += 1;
    groups.push({ appointmentId: apt._id, docs });
  }

  summary.eventsToWrite = groups.reduce((total, group) => total + group.docs.length, 0);
  summary.appointmentsToFill = groups.length;
  return { groups, summary };
}

module.exports = { planBackfill, finalStatusEvent, summarizeExisting, requestedAt };
