// Checks for changing which schedule tab is in use (Doc 4 step 3: "Set active"; step 4 adds Alternate weekly) and for
// deleting a tab. Pure: the caller loads the rows, the log and the appointments.
//
// Decision 9: a change that would leave an upcoming Pending or Approved appointment outside the schedule of its date
// (no official or added hours there any more, or a class over it) is blocked, and the appointments are listed.
// Section 7.2: every tab that becomes active must have 4 hours of official consultation hours.

const { makeTabSchedule, planActivation, setsInUse, affectedAppointments } = require('./scheduleSets');
const { hoursTotalError } = require('./consultationHoursRule');
const { minutes } = require('./scheduleRules');

const idOf = (v) => (v === null || v === undefined ? '' : String(v));

// The log after planActivation's change (close / remove / insert), as a new array.
function applyPlan(log = [], plan = {}) {
  let rows = log.filter(r => !(plan.remove && idOf(r._id) === plan.remove));
  if (plan.close) rows = rows.map(r => (idOf(r._id) === plan.close.id ? { ...r, to: plan.close.to } : r));
  if (plan.insert) rows = [...rows, { _id: 'next', ...plan.insert }];
  return rows;
}

const officialMinutes = (rows) => rows.reduce((t, h) => t + Math.max(0, minutes(h.endTime) - minutes(h.startTime) || 0), 0);

//   ctx: { role, log, defaultSetId, entries: { classes, official, added } (every tab's rows), today,
//          appointments: upcoming Pending / Approved [{ _id, date, time, duration, status, studentName }],
//          names: Map(setId -> tab name) for the messages }
//   next: { mode: 'SINGLE', setIds: [id] } (or ALTERNATE with two ids and anchorWeekStart)
// Returns { ok, plan, hoursErrors: [{ setId, message }], affected: [...appointments] }.
function checkSwitch(ctx = {}, next) {
  const { role, log = [], defaultSetId = null, entries = {}, today, appointments = [], names = new Map() } = ctx;
  const plan = planActivation(log, next, today);
  const before = makeTabSchedule({ log, defaultSetId, entries });
  const after = makeTabSchedule({ log: applyPlan(log, plan), defaultSetId, entries });

  const hoursErrors = [];
  for (const id of next.setIds.map(idOf)) {
    const err = hoursTotalError(role, officialMinutes(after.forSet(id).official));
    if (err) hoursErrors.push({ setId: id, message: `${names.get(id) || 'This schedule'}: ${err}` });
  }
  const affected = affectedAppointments(appointments.filter(a => a.date >= today), before.forDate, after.forDate);
  return { ok: !hoursErrors.length && !affected.length, plan, hoursErrors, affected };
}

// Deleting a tab. The tabs in use from today on (the active tab, or both alternating tabs) cannot be deleted; any other
// tab is no longer used on any date from today on, so no upcoming appointment depends on it. The appointment check is
// still run against the log, in case a future change ever lets a tab apply later than today.
//   state: ScheduleState; ctx as in checkSwitch.
// Returns { ok, reason: 'IN_USE' | 'AFFECTED' | null, affected }.
function checkDelete(state, setId, ctx = {}) {
  const id = idOf(setId);
  if (setsInUse(state).map(idOf).includes(id)) return { ok: false, reason: 'IN_USE', affected: [] };
  const { log = [], defaultSetId = null, entries = {}, today, appointments = [] } = ctx;
  const schedule = makeTabSchedule({ log, defaultSetId, entries });
  const affected = appointments.filter(a => a.date >= today && schedule.weekFor(a.date).setId === id);
  return affected.length ? { ok: false, reason: 'AFFECTED', affected } : { ok: true, reason: null, affected: [] };
}

module.exports = { applyPlan, checkSwitch, checkDelete, officialMinutes };
