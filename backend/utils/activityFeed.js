// The Admin "System activity" feed.
// An appointment change is written once per person (student and faculty, see
// appointmentHistoryEvents), so the feed collapses those copies into one row:
// same appointment + same event type + same moment. Every other event is its own row.
// The count and the page are taken after collapsing, so "N activity records" and the
// CSV match what the table shows.
const { describeEvent } = require('./eventDescription');

const NEWEST_FIRST = { $sort: { occurredAt: -1, _id: -1 } };

function activityPipeline(filter, pagination) {
  const collapse = [
    { $match: filter },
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

// names: Map of user id (string) -> name, for every id in event.people.
function activityRow(event, names) {
  const actor = event.actorId && typeof event.actorId === 'object' ? event.actorId : null;
  const people = (event.people || [event.userId]).map((id) => names.get(String(id))).filter(Boolean);
  return {
    time: event.occurredAt,
    actorName: actor ? actor.name : event.actorRole === 'SYSTEM' ? 'System' : 'Unknown',
    actorRole: event.actorRole || 'SYSTEM',
    subjectName: people.length ? people.join(', ') : 'Unknown',
    eventType: event.eventType,
    description: describeEvent(event),
  };
}

module.exports = { activityPipeline, activityRow };
