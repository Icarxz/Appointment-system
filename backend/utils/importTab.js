// Which schedule tab a PDF import fills (CCIS SYNC Doc 4 section 5, option A, owner decision 2026-12-07).
// An import fills ONLY the tab chosen in "Which schedule?" and never changes which tab is active. The effectivity date
// and the undo snapshot belong to that tab. Imports without a choice (the bulk importer, and imports staged before
// tabs) fill the tab in use on their effectivity date, as before.
//
// pickImportTab is pure; importTarget / appointmentsForTab load what it needs.

const mongoose = require('mongoose');
const ScheduleSet = require('../models/ScheduleSet');
const { resolveActiveSet, nextSlot, cleanName, nameError } = require('./scheduleSets');
const { loadTabContexts } = require('./scheduleSetStore');
const { storeFor } = require('./scheduleStore');
const { onDatesUsingTab } = require('./tabReads');
const { loadDatedSchedule } = require('./scheduleResolver');
const { firstUse } = require('./scheduleChanges');
const MAX_SETS = ScheduleSet.MAX_SETS;

const given = (v) => v !== undefined && v !== null && v !== '';

//   requested: the tab id from "Which schedule?" (or nothing)
//   sets:      the person's tabs that are not deleted [{ _id, name }]
//   ctx:       { log, defaultSetId, date }  (the effectivity date, for an import without a choice)
// Returns { setId, name } ('' / null for a person with no tabs yet) or { error }.
function pickImportTab(requested, sets = [], { log = [], defaultSetId = null, date } = {}) {
  if (given(requested)) {
    const set = sets.find(s => String(s._id) === String(requested));
    return set ? { setId: String(set._id), name: set.name } : { error: 'Choose one of the schedules for this import.' };
  }
  const setId = resolveActiveSet(log, date, defaultSetId).setId;
  const set = sets.find(s => String(s._id) === setId);
  return { setId, name: set ? set.name : null };
}

// The store (utils/scheduleStore.js) for the tab an import fills, and that tab's name.
// Returns { store, setId, name } or { error }.
async function importTarget(facultyId, { scheduleSetId, date, semesterKey = null } = {}) {
  if (given(scheduleSetId) && !mongoose.isValidObjectId(scheduleSetId)) return { error: 'Choose one of the schedules for this import.' };
  const [contexts, sets] = await Promise.all([
    loadTabContexts([facultyId]),
    ScheduleSet.find({ facultyId, deleted: false }).select('name').lean(),
  ]);
  const ctx = contexts.get(String(facultyId));
  const pick = pickImportTab(scheduleSetId, sets, { log: ctx.log, defaultSetId: ctx.defaultSetId, date });
  if (pick.error) return pick;
  return { store: storeFor({ setId: pick.setId, defaultSetId: ctx.defaultSetId || '', semesterKey }), setId: pick.setId, name: pick.name };
}

// The upcoming appointments an import into this tab can affect: those on dates when the tab is in use. An import into
// a tab on standby affects none (students do not see that tab), so it is never blocked by bookings.
async function appointmentsForTab(facultyId, setId, appointments) {
  return onDatesUsingTab(appointments, await loadDatedSchedule(facultyId), setId);
}

// The first day, from a date on, that uses this tab: when an import into it takes effect (null while it is on standby).
async function effectiveDateFor(facultyId, setId, from) {
  return firstUse(await loadDatedSchedule(facultyId), setId, from);
}

// Doc 8 (owner decision, Dec 15, 2026): "Add schedule" > Import from PDF. The schedule is created only when the import is
// applied, so until then this only says what it would be. Pure. wanted: the name typed (empty: "Schedule <slot>").
// Returns { slot, name } or { error: { code, message } }.
function planNewTab(sets, wanted) {
  const free = nextSlot(sets, MAX_SETS);
  if (!free) return { error: { code: 'NEW_SCHEDULE_LIMIT', message: `You can have at most ${MAX_SETS} schedules. Delete one first, or import this PDF into one of them.` } };
  const name = cleanName(wanted) || free.name;
  const problem = nameError(name, sets.map(s => s.name));
  return problem ? { error: { code: 'NEW_SCHEDULE_NAME', message: problem } } : { slot: free.slot, name };
}

// The same for one person, read only. Someone without any schedule yet gets "Schedule 1" first (ensureScheduleSets).
async function newTabFor(facultyId, wanted) {
  const sets = await ScheduleSet.find({ facultyId, deleted: false }).select('name slot').lean();
  return planNewTab(sets.length ? sets : [{ name: 'Schedule 1', slot: 1 }], wanted);
}

// An import changes a schedule's rows: an editor that loaded them before must not save over them (models/ScheduleSet version).
const markChanged = async (setId) => { if (setId) await ScheduleSet.updateOne({ _id: setId }, { $inc: { version: 1 } }); };

module.exports = { planNewTab, newTabFor, markChanged, pickImportTab, importTarget, appointmentsForTab, effectiveDateFor };
