// The Admin "System activity" feed.
// An appointment change is written once per person (student and faculty, see
// appointmentHistoryEvents), so the feed collapses those copies into one row:
// same appointment + same event type + same moment. Every other event is its own row.
// The count and the page are taken after collapsing, so "N activity records" and the
// CSV match what the table shows.
const { describeEvent, eventDetailLines } = require('./eventDescription');
const { eventGroup } = require('./eventGroups');
const { changeLines, staffDetails } = require('./scheduleChanges');

const NEWEST_FIRST = { $sort: { occurredAt: -1, _id: -1 } };

function activityPipeline(filter, pagination) {
  const collapse = [
    { $match: filter },
    // A schedule snapshot (utils/scheduleSnapshot.js) is only read by /schedule-week: keep just the fact that it exists.
    { $addFields: { hasSnapshot: { $ne: [{ $type: '$details.snapshot' }, 'missing'] } } },
    { $project: { 'details.snapshot': 0 } },
    // 'STUDENT' sorts after 'FACULTY', so descending puts the student's copy first and $first keeps it.
    { $sort: { 'details.recordRole': -1, _id: 1 } },
    {
      $group: {
        _id: {
          $cond: [
            { $ifNull: ['$details.appointmentId', false] },
            { appointmentId: '$details.appointmentId', eventType: '$eventType', occurredAt: '$occurredAt' },
            '$_id',
          ],
        },
        event: { $first: '$$ROOT' },
        people: { $push: '$userId' },
      },
    },
    { $replaceRoot: { newRoot: { $mergeObjects: ['$event', { people: '$people' }] } } },
  ];
  if (!pagination) return [...collapse, NEWEST_FIRST];
  return [...collapse, {
    $facet: {
      total: [{ $count: 'count' }],
      rows: [NEWEST_FIRST, { $skip: pagination.skip }, { $limit: pagination.limit }],
    },
  }];
}

// people: Map of user id (string) -> { name, role }, for every id in event.people.
// Besides the text, a row says what the Admin can open from it (docs/history-nav-plan.md 3.4):
// appointmentId -> the appointment details; group SCHEDULE -> the subject's calendar at that moment;
// detailLines -> the facts of an account or term event, or what a schedule change did, shown in place; subjects -> each person's own history.
function activityRow(event, people) {
  const actor = event.actorId && typeof event.actorId === 'object' ? event.actorId : null;
  const details = event.details || {};
  const group = eventGroup(event.eventType);
  // A term change is stored under the Admin who made it, but it is about the term calendar, not a person.
  const isTerm = group === 'TERM';
  const subjects = (isTerm ? [] : event.people || [event.userId]).flatMap((id) => {
    const person = people.get(String(id));
    return person ? [{ _id: String(id), name: person.name, role: person.role }] : [];
  });
  return {
    time: event.occurredAt,
    actorName: actor ? actor.name : event.actorRole === 'SYSTEM' ? 'System' : 'Unknown',
    actorRole: event.actorRole || 'SYSTEM',
    subjectName: isTerm ? 'Term calendar' : subjects.length ? subjects.map((subject) => subject.name).join(', ') : 'Unknown',
    subjects,
    eventType: event.eventType,
    description: describeEvent(event),
    group,
    appointmentId: details.appointmentId ? String(details.appointmentId) : null,
    hasSnapshot: Boolean(event.hasSnapshot),
    detailLines: group === 'ACCOUNT' || isTerm ? eventDetailLines(event)
      : group === 'SCHEDULE' ? changeLines(event.eventType, staffDetails(details)) : [],
  };
}

module.exports = { activityPipeline, activityRow };
