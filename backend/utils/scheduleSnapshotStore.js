// Database side of schedule history (pure rules: utils/scheduleSnapshot.js).
//   appendScheduleEvent  records a schedule change with a snapshot of the whole schedule right after it
//   scheduleForWeek      the schedule of one week as it stood then: the latest snapshot up to the end of that
//                        week (or up to `asOf`, e.g. the moment of one history event); before the first snapshot,
//                        today's schedule for that week, marked approximate
const HistoryEvent = require('../models/HistoryEvent');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const ScheduleSet = require('../models/ScheduleSet');
const { loadTabContexts } = require('./scheduleSetStore');
const { appendHistoryEvent } = require('./historyEvents');
const { VERSION, snapshotFromRows, patternFromSnapshot, weekEndInstant } = require('./scheduleSnapshot');

async function buildScheduleSnapshot(facultyId) {
  const id = String(facultyId);
  const filter = { facultyId: id };
  const [contexts, sets, classes, official, added] = await Promise.all([
    loadTabContexts([id]),
    ScheduleSet.find(filter).select('name slot deleted').sort({ slot: 1, createdAt: 1 }).lean(),
    Schedule.find(filter).lean(),
    ConsultationHours.find(filter).lean(),
    AddedConsultationHours.find(filter).lean(),
  ]);
  const { log, defaultSetId } = contexts.get(id);
  return snapshotFromRows({ sets, log, defaultSetId, classes, official, added, takenAt: new Date().toISOString() });
}

// Same as appendHistoryEvent, plus details.snapshot. Call it after the change is written. A snapshot that cannot
// be built never blocks the event: the event is recorded without one (it then shows as approximate).
async function appendScheduleEvent(event) {
  let snapshot = null;
  try {
    snapshot = await buildScheduleSnapshot(event.userId);
  } catch (error) {
    console.error('Schedule snapshot failed:', error.message);
  }
  return appendHistoryEvent({ ...event, details: { ...(event.details || {}), ...(snapshot ? { snapshot } : {}) } });
}

const SNAPSHOT = { 'details.snapshot.v': VERSION };

// Returns { source: 'snapshot' | 'live', approximate, recordedAt, firstRecordedAt, week, classes, official, added,
// tabName, tabDeleted }.
//   - this week or a later one (no asOf): today's schedule, which is exact for it
//   - an earlier week, or asOf: the latest snapshot up to then; without one, today's schedule marked approximate
async function scheduleForWeek(facultyId, date, { asOf = null, now = new Date() } = {}) {
  const limit = asOf || weekEndInstant(date);
  const current = !asOf && limit >= now;
  if (!current) {
    const event = await HistoryEvent.findOne({ userId: facultyId, ...SNAPSHOT, occurredAt: { $lte: limit } })
      .sort({ occurredAt: -1, _id: -1 }).select('occurredAt details.snapshot').lean();
    const pattern = event && patternFromSnapshot(event.details.snapshot, date);
    if (pattern) return { source: 'snapshot', approximate: false, recordedAt: event.occurredAt, firstRecordedAt: null, ...pattern };
  }
  const [live, first] = await Promise.all([
    buildScheduleSnapshot(facultyId),
    current ? null : HistoryEvent.findOne({ userId: facultyId, ...SNAPSHOT }).sort({ occurredAt: 1 }).select('occurredAt').lean(),
  ]);
  return {
    source: 'live', approximate: !current, recordedAt: null, firstRecordedAt: first ? first.occurredAt : null,
    ...patternFromSnapshot(live, date),
  };
}

module.exports = { buildScheduleSnapshot, appendScheduleEvent, scheduleForWeek };
