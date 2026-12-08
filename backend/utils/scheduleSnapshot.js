// Schedule history (docs/history-nav-plan.md section 3.5). Classes and consultation hours are edited in place,
// so the live tables only know the schedule as it is now. Each schedule change therefore stores, inside its
// append-only history event, a snapshot of the person's whole schedule right after the change:
//   { v, takenAt, defaultSetId, tabs, log, classes, official, added }
// tabs = the schedule tabs (deleted ones too), log = the dated activation rows, and the rows of every tab.
// That is everything makeTabSchedule needs, so any week can later be shown exactly as it stood after that change.
// Pure: the caller loads the rows (see scheduleSnapshotStore.js).
const { makeTabSchedule } = require('./scheduleSets');

const VERSION = 1;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (d) => typeof d === 'string' && DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const idOf = (v) => (v === null || v === undefined || v === '' ? null : String(v));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mondayOf = (d) => { const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); return addDays(d, dow === 0 ? -6 : 1 - dow); };

const base = (r) => ({
  _id: idOf(r._id), scheduleSetId: idOf(r.scheduleSetId), dayOfWeek: r.dayOfWeek, startTime: r.startTime, endTime: r.endTime,
});

function snapshotFromRows({ sets = [], log = [], defaultSetId = null, classes = [], official = [], added = [], takenAt = null }) {
  return {
    v: VERSION,
    ...(takenAt ? { takenAt } : {}),
    defaultSetId: idOf(defaultSetId),
    tabs: sets.map((s) => ({ setId: idOf(s._id), name: s.name, slot: s.slot, deleted: Boolean(s.deleted) })),
    log: log.map((r) => ({
      mode: r.mode, setIds: (r.setIds || []).map(idOf), anchorWeekStart: r.anchorWeekStart || null, from: r.from, to: r.to || null,
    })),
    classes: classes.map((r) => ({ ...base(r), subject: r.subject, room: r.room, weekSet: r.weekSet || 'ALL' })),
    official: official.map((r) => ({ ...base(r), weekSet: r.weekSet || 'ALL' })),
    added: added.map((r) => ({
      ...base(r), weekSet: r.weekSet || 'ALL', repeat: r.repeat !== false, ...(r.repeat === false ? { date: r.date } : {}),
    })),
  };
}

const isSnapshot = (snap) => Boolean(snap) && snap.v === VERSION && Array.isArray(snap.classes);

// The week of `date` as it stood in the snapshot: the tab in use that week (its classes, official hours and
// "Every week" added hours) plus the "This week only" hours dated inside that week.
// Returns { week, classes, official, added, tabName, tabDeleted }, or null without a usable snapshot.
function patternFromSnapshot(snap, date) {
  if (!isSnapshot(snap) || !isDate(date)) return null;
  const schedule = makeTabSchedule({
    log: snap.log || [],
    defaultSetId: snap.defaultSetId,
    entries: { classes: snap.classes, official: snap.official || [], added: snap.added || [] },
  });
  const week = schedule.weekFor(date);
  const tab = schedule.forSet(week.setId);
  const monday = mondayOf(date);
  const sunday = addDays(monday, 6);
  const oneTime = schedule.oneTimeAdded.filter((r) => r.date >= monday && r.date <= sunday);
  const info = (snap.tabs || []).find((t) => t.setId === week.setId) || null;
  return {
    week,
    classes: tab.classes,
    official: tab.official,
    added: [...tab.added, ...oneTime],
    tabName: info ? info.name : null,
    tabDeleted: info ? info.deleted : false,
  };
}

// The last moment of the week of `date` (Sunday 23:59:59.999, Manila): a week is shown as it stood at its end.
function weekEndInstant(date) {
  return new Date(`${addDays(mondayOf(date), 6)}T23:59:59.999+08:00`);
}

module.exports = { VERSION, snapshotFromRows, patternFromSnapshot, isSnapshot, weekEndInstant, mondayOf };
