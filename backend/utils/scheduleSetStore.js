// Database side of the schedule tabs (Doc 4). The pure rules are in utils/scheduleSets.js; this file only loads and
// creates the rows they need.
//
// Rows without a scheduleSetId are read as the person's first tab ("Schedule 1"), so nothing disappears before
// scripts/migrateScheduleSets.js has run. A person with no tabs at all reads every row, exactly as before Doc 4.

const ScheduleSet = require('../models/ScheduleSet');
const ScheduleState = require('../models/ScheduleState');
const ScheduleActivation = require('../models/ScheduleActivation');
const { resolveActiveSet: resolveFromLog } = require('./scheduleSets');

const BEGINNING = '1970-01-01'; // the first activation row covers every earlier date

// The first tab of each person: slot 1 if it still exists, otherwise the oldest tab (deleted ones included, since
// their rows are still on file). Map(facultyId string -> set id string).
async function defaultSetIds(facultyIds) {
  const ids = facultyIds.map(String);
  const sets = await ScheduleSet.find({ facultyId: { $in: ids } }).select('facultyId slot deleted createdAt').sort({ createdAt: 1 }).lean();
  const out = new Map();
  for (const s of sets) {
    const f = String(s.facultyId);
    const cur = out.get(f);
    if (!cur || (!s.deleted && s.slot === 1 && (cur.deleted || cur.slot !== 1))) out.set(f, s);
  }
  return new Map([...out].map(([f, s]) => [f, String(s._id)]));
}

// Everything the pure resolver needs, per person: Map(facultyId -> { log, defaultSetId }).
async function loadTabContexts(facultyIds) {
  const ids = facultyIds.map(String);
  const [defaults, log] = await Promise.all([
    defaultSetIds(ids),
    ScheduleActivation.find({ facultyId: { $in: ids } }).select('facultyId mode setIds anchorWeekStart from to').lean(),
  ]);
  const out = new Map(ids.map(id => [id, { log: [], defaultSetId: defaults.get(id) || null }]));
  for (const row of log) out.get(String(row.facultyId)).log.push(row);
  return out;
}

// Doc 4 section 3: the schedule tab that applies to a faculty member on a date ("YYYY-MM-DD", Manila).
// Returns { setId, mode, weekSet }; setId is '' for a person with no tabs yet (every row applies).
async function resolveActiveSet(facultyId, date) {
  const ctx = (await loadTabContexts([facultyId])).get(String(facultyId));
  return resolveFromLog(ctx.log, date, ctx.defaultSetId);
}

// Makes sure a person has "Schedule 1", a state row and an activation row. Safe to call again and from two requests
// at once (the unique slot index decides who creates the tab). Returns { sets, state }.
async function ensureScheduleSets(facultyId) {
  let sets = await ScheduleSet.find({ facultyId, deleted: false }).sort({ slot: 1 }).lean();
  if (!sets.length) {
    try {
      await ScheduleSet.create({ facultyId, name: 'Schedule 1', nameKey: 'schedule 1', slot: 1 });
    } catch (e) {
      if (e.code !== 11000) throw e; // another request made it first
    }
    sets = await ScheduleSet.find({ facultyId, deleted: false }).sort({ slot: 1 }).lean();
  }
  const first = sets[0]._id;
  const state = await ScheduleState.findOneAndUpdate(
    { facultyId },
    { $setOnInsert: { facultyId, activeSetId: first, alternate: { enabled: false } } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  if (!(await ScheduleActivation.exists({ facultyId }))) {
    await ScheduleActivation.updateOne(
      { facultyId, from: BEGINNING },
      { $setOnInsert: { facultyId, mode: 'SINGLE', setIds: [state.activeSetId || first], anchorWeekStart: null, from: BEGINNING, to: null } },
      { upsert: true },
    );
  }
  return { sets, state };
}

module.exports = { BEGINNING, defaultSetIds, loadTabContexts, resolveActiveSet, ensureScheduleSets };
