// The Status & Notices history of one faculty member (docs/history-nav-plan.md Phase 4).
// Pure: no database, no clock.
//
//   entries  FacultyStatusEntry rows: one per manual status (My Status) or posted notice (meeting / leave).
//            Clearing one early sets its endAt to that moment; cancelling one before it starts deletes it.
//   events   their history events: FACULTY_STATUS_CLEARED / NOTICE_CANCELLED keep the planned window, and
//            NOTICE_POSTED keeps the reason, so a deleted notice can still be listed.
//   legacy   StatusHistory rows. Each new status also writes one, so only the rows older than the first
//            entry are listed (the record from before entries existed), as they were written.
//
// Row: { id, kind: STATUS | NOTICE | OLD, type, label, startAt, endAt (planned), endedAt (when it really
// ended, if early or cancelled), state: UPCOMING | NOW | ENDED | ENDED_EARLY | CANCELLED, reason, makeUpInfo }
const { STATUS_LABELS } = require('./facultyStatus');

const CLEAR_EVENTS = ['FACULTY_STATUS_CLEARED', 'NOTICE_CANCELLED'];
const time = (value) => (value ? new Date(value).getTime() : NaN);
const windowKey = (type, startAt) => `${type}|${time(startAt)}`;
const labelOf = (type) => STATUS_LABELS[type] || String(type || 'Status');
const reasonOf = (item) => (item.reason === 'Other' && item.reasonOther ? item.reasonOther : item.reason || '');

function statusTimeline({ entries = [], events = [], legacy = [], now = new Date() } = {}) {
  const clears = new Map();
  const postedReasons = new Map();
  events.forEach((event) => {
    const details = event.details || {};
    if (CLEAR_EVENTS.includes(event.eventType)) clears.set(windowKey(details.type, details.startAt), event);
    if (event.eventType === 'NOTICE_POSTED') postedReasons.set(windowKey(details.type, details.startAt), details.reason || '');
  });

  const rows = entries.map((entry) => {
    const cleared = clears.get(windowKey(entry.type, entry.startAt));
    let state = 'ENDED';
    if (cleared) state = 'ENDED_EARLY';
    else if (time(entry.startAt) > now.getTime()) state = 'UPCOMING';
    else if (time(entry.endAt) > now.getTime()) state = 'NOW';
    return {
      id: String(entry._id),
      kind: entry.isNotice ? 'NOTICE' : 'STATUS',
      type: entry.type,
      label: labelOf(entry.type),
      startAt: new Date(entry.startAt),
      endAt: new Date(cleared && cleared.details.endAt ? cleared.details.endAt : entry.endAt),
      endedAt: cleared ? new Date(entry.endAt) : null,
      state,
      reason: reasonOf(entry),
      makeUpInfo: entry.makeUpInfo || '',
    };
  });

  // Cancelled before they started: the entry is gone, the event remains.
  events.filter((event) => CLEAR_EVENTS.includes(event.eventType) && event.details && event.details.cancelledBeforeStart)
    .forEach((event) => {
      const { details } = event;
      rows.push({
        id: String(event._id || windowKey(details.type, details.startAt)),
        kind: details.isNotice ? 'NOTICE' : 'STATUS',
        type: details.type,
        label: labelOf(details.type),
        startAt: new Date(details.startAt),
        endAt: new Date(details.endAt),
        endedAt: new Date(event.occurredAt),
        state: 'CANCELLED',
        reason: postedReasons.get(windowKey(details.type, details.startAt)) || '',
        makeUpInfo: '',
      });
    });

  const firstEntry = Math.min(...entries.map((entry) => time(entry.createdAt || entry.startAt)));
  legacy.filter((record) => time(record.timestamp) < firstEntry).forEach((record) => {
    rows.push({
      id: String(record._id),
      kind: 'OLD',
      type: record.status,
      label: STATUS_LABELS[record.status] || String(record.status || 'Status'),
      startAt: new Date(record.timestamp),
      endAt: null,
      endedAt: null,
      state: 'ENDED',
      reason: record.note || '',
      makeUpInfo: '',
    });
  });

  return rows.sort((a, b) => b.startAt.getTime() - a.startAt.getTime());
}

module.exports = { statusTimeline };
