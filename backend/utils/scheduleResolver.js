// Database side of schedule reads. Routes use these helpers instead of querying Schedule / ConsultationHours /
// AddedConsultationHours directly, so every reader sees the same schedule for a date.
//
// Doc 4 (schedule tabs): loadDatedSchedules / loadDatedSchedule / entriesOn / weekPatternOn decide which tab applies on
// each date through the activation log (utils/scheduleSets.js resolveActiveSet, via makeTabSchedule). Rows without a
// scheduleSetId read as the person's first tab ("Schedule 1"); a person with no tabs yet reads every row.
//
// Doc 1 (semesters, Set A / Set B): loadSemesterSchedules / loadSemesterSchedule and the editor helpers below are used
// only by the Doc 1-3 editor (semester-schedule, the batch save) until Doc 4 step 3 moves it to tabs.

const Term = require('../models/Term');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const FacultySemester = require('../models/FacultySemester');
const { makeDatedSchedule } = require('./datedSchedule');
const { makeTabSchedule } = require('./scheduleSets');
const { loadTabContexts } = require('./scheduleSetStore');
const { weekPattern } = require('./tabReads');
const { ceilingKeyForDate, semesterKeyForDate, isSemesterKey, nextSemesterKey } = require('./semesters');
const { manilaNow } = require('./manilaTime');

const MODEL_OF = { class: Schedule, consultation: ConsultationHours, added: AddedConsultationHours };

const loadTerms = () => Term.find().select('academicYear name startDate endDate semester firstWeekSet').lean();

// Doc 4: tab schedules for several people: Map(facultyId string -> makeTabSchedule(...)), each with
// forDate(date) -> { week: { setId, mode, weekSet }, classes, official, added }, forSet(setId) and weekFor(date).
// Every tab's rows are loaded (a past date may use a tab that is no longer active or was deleted).
//   opts.dayOfWeek   load only rows on that weekday (the status board needs one day)
// from / to are accepted for the callers' sake; the rows do not depend on them.
async function loadDatedSchedules(facultyIds, { dayOfWeek } = {}) {
  const ids = facultyIds.map(String);
  const day = Number.isInteger(dayOfWeek) ? { dayOfWeek } : {};
  const filter = { facultyId: { $in: ids }, ...day };
  const [contexts, classes, official, added] = await Promise.all([
    loadTabContexts(ids),
    Schedule.find(filter).lean(),
    ConsultationHours.find(filter).lean(),
    AddedConsultationHours.find(filter).lean(), // any day: added hours may be on a weekend (Doc 3 Q4)
  ]);
  const group = (rows) => { const m = new Map(ids.map(id => [id, []])); for (const r of rows) m.get(String(r.facultyId)).push(r); return m; };
  const [gc, go, ga] = [group(classes), group(official), group(added)];
  const out = new Map();
  for (const id of ids) {
    const { log, defaultSetId } = contexts.get(id);
    out.set(id, makeTabSchedule({ log, defaultSetId, entries: { classes: gc.get(id), official: go.get(id), added: ga.get(id) } }));
  }
  return out;
}

async function loadDatedSchedule(facultyId, range) {
  return (await loadDatedSchedules([facultyId], range)).get(String(facultyId));
}

// What applies on one date for one faculty member: { week, classes, official, added }.
async function entriesOn(facultyId, date = manilaNow().dateStr) {
  return (await loadDatedSchedule(facultyId)).forDate(date);
}

// The weekly pattern of the tab in use in the week of a date: { week, classes, official, added } ("Every week" rows).
async function weekPatternOn(facultyId, date = manilaNow().dateStr) {
  return weekPattern(await loadDatedSchedule(facultyId), date);
}

// Doc 1 (editor only until Doc 4 step 3): dated semester schedules, Map(facultyId string -> makeDatedSchedule(...)).
// Only the semesters that can apply somewhere in [from, to] are loaded, plus legacy rows (no semesterKey).
async function loadSemesterSchedules(facultyIds, { from, to = from, dayOfWeek, terms } = {}) {
  const ids = facultyIds.map(String);
  const allTerms = terms || await loadTerms();
  const low = ceilingKeyForDate(from, allTerms);
  const high = ceilingKeyForDate(to, allTerms);
  const semesters = await FacultySemester.find({ facultyId: { $in: ids }, semesterKey: { $lte: high } })
    .select('facultyId semesterKey alternation keepSet version carriedFrom').lean();

  // Per faculty: their latest semester on or before `low`, and every semester between `low` and `high`.
  const keys = new Set();
  const byFaculty = new Map(ids.map(id => [id, []]));
  for (const s of semesters) byFaculty.get(String(s.facultyId)).push(s);
  for (const list of byFaculty.values()) {
    let base = null;
    for (const s of list) {
      if (s.semesterKey <= low) { if (!base || s.semesterKey > base) base = s.semesterKey; } else keys.add(s.semesterKey);
    }
    if (base) keys.add(base);
  }

  const filter = { facultyId: { $in: ids }, $or: [{ semesterKey: { $in: [...keys] } }, { semesterKey: null }] };
  const day = Number.isInteger(dayOfWeek) ? { dayOfWeek } : {};
  const [classes, official, added] = await Promise.all([
    Schedule.find({ ...filter, ...day }).lean(),
    ConsultationHours.find({ ...filter, ...day }).lean(),
    AddedConsultationHours.find({ ...filter, ...day }).lean(), // any day: added hours may be on a weekend (Doc 3 Q4)
  ]);
  const group = (rows) => { const m = new Map(ids.map(id => [id, []])); for (const r of rows) m.get(String(r.facultyId)).push(r); return m; };
  const [gc, go, ga] = [group(classes), group(official), group(added)];
  const out = new Map();
  for (const id of ids) {
    out.set(id, makeDatedSchedule({ semesters: byFaculty.get(id), entries: { classes: gc.get(id), official: go.get(id), added: ga.get(id) }, terms: allTerms }));
  }
  return out;
}

async function loadSemesterSchedule(facultyId, range) {
  return (await loadSemesterSchedules([facultyId], range)).get(String(facultyId));
}

// The semester shown (and edited by the single-entry routes) for a date: the one that applies, or for a faculty member
// with nothing yet, the date's own semester. Returns { semesterKey, legacy }.
async function editableSemesterFor(facultyId, date = manilaNow().dateStr, terms) {
  const allTerms = terms || await loadTerms();
  const ceiling = ceilingKeyForDate(date, allTerms);
  const latest = await FacultySemester.findOne({ facultyId, semesterKey: { $lte: ceiling } }).sort({ semesterKey: -1 }).select('semesterKey').lean();
  if (latest) return { semesterKey: latest.semesterKey, legacy: false };
  const any = await FacultySemester.exists({ facultyId });
  if (any) return { semesterKey: ceiling, legacy: false };
  // No semester records yet: before the migration, keep writing legacy rows, unless there are none at all.
  const legacyRows = await Promise.all([Schedule.exists({ facultyId, semesterKey: null }), ConsultationHours.exists({ facultyId, semesterKey: null }), AddedConsultationHours.exists({ facultyId, semesterKey: null })]);
  return legacyRows.some(Boolean) ? { semesterKey: null, legacy: true } : { semesterKey: ceiling, legacy: false };
}

// The semester a PDF import with this effectivity date fills (null = legacy rows, before the migration has run).
async function importSemesterFor(facultyId, effectivityDate) {
  const terms = await loadTerms();
  const now = await editableSemesterFor(facultyId, manilaNow().dateStr, terms);
  if (now.legacy) return null;
  return semesterKeyForDate(effectivityDate, terms) || ceilingKeyForDate(effectivityDate, terms);
}

// Upcoming appointments that fall in the given semester, each with its week's set ('A' / 'B', or null when that
// semester does not alternate). alternation is the flag the semester will have (it may be changing in this save).
// Legacy rows (semesterKey null) apply to every date, so every appointment counts.
async function appointmentsInSemester(facultyId, semesterKey, alternation, appointments) {
  if (!semesterKey) return appointments.map(a => ({ ...a, set: null }));
  const [terms, semesters] = await Promise.all([loadTerms(), FacultySemester.find({ facultyId }).select('semesterKey alternation keepSet').lean()]);
  const list = semesters.filter(s => s.semesterKey !== semesterKey).concat([{ semesterKey, alternation }]);
  const dated = makeDatedSchedule({ semesters: list, terms });
  return appointments.flatMap(a => {
    const w = dated.weekFor(a.date);
    return w.semesterKey === semesterKey ? [{ ...a, set: w.alternation ? w.set : null }] : [];
  });
}

// Moves one faculty member's pre-migration rows (no semesterKey) into a semester, exactly as
// scripts/migrateScheduleSemesters.js does for everyone. Day and time never change. Safe to repeat.
async function adoptLegacyRows(facultyId, semesterKey) {
  for (const Model of Object.values(MODEL_OF)) {
    await Model.updateMany({ facultyId, semesterKey: null }, { $set: { semesterKey } });
    await Model.updateMany({ facultyId, semesterKey, weekSet: { $exists: false } }, { $set: { weekSet: 'ALL' } });
  }
  await FacultySemester.updateOne({ facultyId, semesterKey }, { $setOnInsert: { facultyId, semesterKey, alternation: false, version: 0 } }, { upsert: true });
}

// The semester the editor opens on for a date (the one in effect, or today's own for a faculty member with nothing yet;
// for legacy rows, the semester they will be moved into on the first save) and the one after it.
async function editorSemesters(facultyId, date = manilaNow().dateStr, terms) {
  const allTerms = terms || await loadTerms();
  const current = await editableSemesterFor(facultyId, date, allTerms);
  const currentKey = current.semesterKey || ceilingKeyForDate(date, allTerms);
  return { currentKey, nextKey: nextSemesterKey(currentKey), legacy: current.legacy };
}

// Semesters a schedule may be prepared for: from the one in effect today up to two semesters ahead.
function editableRange(todayKey) {
  const next = nextSemesterKey(todayKey);
  return { min: todayKey, max: nextSemesterKey(next) };
}
function isEditableKey(key, currentKey) {
  if (!isSemesterKey(key)) return false;
  const { min, max } = editableRange(currentKey);
  return key >= min && key <= max;
}

// Rows of one semester (or legacy rows when semesterKey is null).
async function loadSemesterEntries(facultyId, semesterKey) {
  const f = { facultyId, semesterKey: semesterKey || null };
  const [classes, official, added] = await Promise.all([
    Schedule.find(f).lean(), ConsultationHours.find(f).lean(), AddedConsultationHours.find(f).lean(),
  ]);
  return { classes, official, added };
}

// Makes sure the semester row exists and bumps its version (any change to the semester's entries).
async function touchSemester(facultyId, semesterKey, extra = {}) {
  if (!semesterKey) return null;
  return FacultySemester.findOneAndUpdate(
    { facultyId, semesterKey },
    { $inc: { version: 1 }, ...(Object.keys(extra).length ? { $set: extra } : {}) },
    { upsert: true, new: true },
  ).lean();
}

// Store for utils/scheduleBatch.js applyWrites(): every row is written with this faculty and semester.
function batchStore(facultyId, semesterKey) {
  const scope = { facultyId, semesterKey };
  return {
    insert: (type, docs) => MODEL_OF[type].insertMany(docs.map(d => ({ ...d, ...scope }))),
    update: (type, id, data) => MODEL_OF[type].updateOne({ _id: id, ...scope }, { $set: data }),
    remove: (type, ids) => MODEL_OF[type].deleteMany({ _id: { $in: ids }, ...scope }),
    restore: (type, docs) => MODEL_OF[type].insertMany(docs.map(d => ({ ...d, ...scope })), { ordered: false }),
  };
}

module.exports = {
  MODEL_OF, loadTerms, importSemesterFor, appointmentsInSemester, adoptLegacyRows, editorSemesters, loadDatedSchedules, loadDatedSchedule, entriesOn, editableSemesterFor,
  weekPatternOn, loadSemesterSchedules, loadSemesterSchedule,
  isEditableKey, editableRange, loadSemesterEntries, touchSemester, batchStore,
};
