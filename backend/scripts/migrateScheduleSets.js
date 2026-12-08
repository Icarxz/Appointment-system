// Doc 4 migration: every faculty member's and Dean's existing classes, official consultation hours and weekly added
// hours go into schedule tabs ("Schedule 1" ... at most 4). See utils/scheduleSetMigration.js for the exact plan.
//
// Dry run by default: prints counts and the plan per person, writes nothing.
//   node scripts/migrateScheduleSets.js              dry run
//   node scripts/migrateScheduleSets.js --apply      write it
//   --verbose                                        also list every person's tabs
// Run from the backend folder with MONGO_URI in backend/.env.
//
// Database guard: it only runs against ua_sync_dev. For any other database (the live one), take an Atlas export first
// and add --backup-taken; without it the script stops before reading anything.
//
// Re-runnable: only rows without a scheduleSetId are touched, and tabs are created only for people who have none.
// A second run puts rows written since then into the person's first tab, and a finished migration shows 0 to do.
// Nothing is removed: semesterKey and weekSet stay on every row.
// Afterwards it re-reads everything and checks, per person, that every Set A week and Set B week of every semester
// still shows exactly the same entries as before (what the running app reads until Doc 4's reads are deployed).
require('dotenv').config();
const mongoose = require('mongoose');
const Term = require('../models/Term');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const FacultySemester = require('../models/FacultySemester');
const ScheduleSet = require('../models/ScheduleSet');
const ScheduleState = require('../models/ScheduleState');
const ScheduleActivation = require('../models/ScheduleActivation');
const { manilaNow } = require('../utils/manilaTime');
const { semesterKeyForDate, ceilingKeyForDate, semesterInfo, weekSetForDate } = require('../utils/semesters');
const { mondayOf, addDays } = require('../utils/scheduleSets');
const { planSetMigration, summarize, weekViewFingerprints } = require('../utils/scheduleSetMigration');
const { fingerprintDiff } = require('../utils/semesterMaintenance');
const { BEGINNING } = require('../utils/scheduleSetStore');

const DEV_DB = 'ua_sync_dev';
const MODELS = { classes: Schedule, official: ConsultationHours, added: AddedConsultationHours };

async function loadRows() {
  const out = {};
  for (const [kind, Model] of Object.entries(MODELS)) out[kind] = await Model.find({}).lean();
  return out;
}

// Writes one person's plan; on a failure, undoes what it wrote for that person and rethrows.
async function applyOne(p) {
  const undo = [];
  try {
    if (p.assignToExisting) {
      for (const [kind, Model] of Object.entries(MODELS)) {
        const ids = p.assignToExisting.assign.filter(a => a.kind === kind).map(a => a.id);
        if (!ids.length) continue;
        await Model.updateMany({ _id: { $in: ids }, scheduleSetId: null }, { $set: { scheduleSetId: p.assignToExisting.setId } });
        undo.push(() => Model.updateMany({ _id: { $in: ids } }, { $set: { scheduleSetId: null } }));
      }
      return;
    }
    const slotToId = new Map();
    for (const t of p.tabs) {
      const set = await ScheduleSet.create({ facultyId: p.facultyId, name: t.name, nameKey: t.name.toLowerCase(), slot: t.slot });
      undo.push(() => ScheduleSet.deleteOne({ _id: set._id }));
      slotToId.set(t.slot, set._id);
      for (const [kind, Model] of Object.entries(MODELS)) {
        const ids = t.assign.filter(a => a.kind === kind).map(a => a.id);
        if (ids.length) {
          await Model.updateMany({ _id: { $in: ids }, scheduleSetId: null }, { $set: { scheduleSetId: set._id } });
          undo.push(() => Model.updateMany({ _id: { $in: ids } }, { $set: { scheduleSetId: null } }));
        }
        for (const r of t.retag.filter(x => x.kind === kind)) {
          const old = (await Model.findById(r.id).select('weekSet').lean() || {}).weekSet;
          await Model.updateOne({ _id: r.id }, { $set: { weekSet: r.weekSet } });
          undo.push(() => Model.updateOne({ _id: r.id }, { $set: { weekSet: old || 'ALL' } }));
        }
        const copies = t.copies.filter(c => c.kind === kind).map(c => {
          const { _id, createdAt, updatedAt, __v, ...rest } = c.from; // eslint-disable-line no-unused-vars
          return { ...rest, weekSet: c.weekSet, scheduleSetId: set._id, _id: new mongoose.Types.ObjectId() };
        });
        if (copies.length) {
          undo.push(() => Model.deleteMany({ _id: { $in: copies.map(c => c._id) } }));
          await Model.insertMany(copies);
        }
      }
    }
    const setIds = p.activation.slots.map(s => slotToId.get(s));
    const alternate = p.activation.mode === 'ALTERNATE'
      ? { enabled: true, setAId: setIds[0], setBId: setIds[1], anchorWeekStart: p.activation.anchorWeekStart }
      : { enabled: false, setAId: null, setBId: null, anchorWeekStart: null };
    const state = await ScheduleState.findOneAndUpdate(
      { facultyId: p.facultyId },
      { $setOnInsert: { facultyId: p.facultyId, activeSetId: setIds[0], alternate } },
      { upsert: true, returnDocument: 'after', includeResultMetadata: true },
    );
    if (!state.lastErrorObject || !state.lastErrorObject.updatedExisting) undo.push(() => ScheduleState.deleteOne({ facultyId: p.facultyId }));
    if (!(await ScheduleActivation.exists({ facultyId: p.facultyId }))) {
      const row = await ScheduleActivation.create({ facultyId: p.facultyId, mode: p.activation.mode, setIds, anchorWeekStart: p.activation.anchorWeekStart, from: BEGINNING, to: null });
      undo.push(() => ScheduleActivation.deleteOne({ _id: row._id }));
    }
  } catch (e) {
    for (const step of undo.reverse()) await step().catch(err => console.error(`  undo step failed for ${p.facultyId}:`, err.message));
    throw e;
  }
}

(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Configure backend/.env first.');
  const apply = process.argv.includes('--apply');
  const verbose = process.argv.includes('--verbose');
  const backupTaken = process.argv.includes('--backup-taken');

  await mongoose.connect(process.env.MONGO_URI);
  const dbName = mongoose.connection.name;
  if (dbName !== DEV_DB && !backupTaken) {
    await mongoose.disconnect();
    console.error(`Stopped: this is database "${dbName}", not ${DEV_DB}. Take an Atlas export first, then add --backup-taken.`);
    process.exitCode = 1;
    return;
  }

  const terms = await Term.find().lean();
  const today = manilaNow().dateStr;
  const currentKey = semesterKeyForDate(today, terms) || ceilingKeyForDate(today, terms);
  const anchorFor = (key) => {
    if (!key) return null;
    const set = weekSetForDate(today, semesterInfo(key, terms));
    return set === 'A' ? mondayOf(today) : addDays(mondayOf(today), 7);
  };

  const before = await loadRows();
  const [semesters, existingSets] = await Promise.all([
    FacultySemester.find().select('facultyId semesterKey alternation keepSet').lean(),
    ScheduleSet.find({ deleted: false }).select('facultyId slot').lean(),
  ]);
  const plans = planSetMigration({ rows: before, semesters, existingSets, currentKey, anchorFor });
  const s = summarize(plans);

  console.log(`Database: ${dbName}. Today ${today}, semester ${currentKey || 'none'}.${apply ? '' : '  [dry run: nothing is written]'}`);
  for (const [kind, list] of Object.entries(before)) {
    const without = list.filter(r => !r.scheduleSetId && !(kind === 'added' && r.repeat === false)).length;
    console.log(`  ${kind.padEnd(8)} rows ${list.length}, without a schedule ${without}`);
  }
  console.log(`  people to set up: ${s.faculty} (${s.tabs} schedules, ${s.alternating} alternating weekly)`);
  console.log(`  rows to assign: ${s.assigned}, every-week rows re-tagged Set A: ${s.retagged}, copies for Set B tabs: ${s.copied}`);
  console.log(`  leftover rows for people already set up: ${s.leftovers}`);
  console.log(`  skipped (more than 4 schedules): ${s.skipped}`);
  for (const p of plans) {
    if (p.skip) console.log(`    SKIPPED ${p.facultyId}: ${p.skip}`);
    else if (verbose && p.tabs.length) {
      const act = p.activation.mode === 'ALTERNATE' ? `alternate weekly, Set A week from ${p.activation.anchorWeekStart}` : `active: Schedule ${p.activation.slots[0]}`;
      console.log(`    ${p.facultyId}: ${p.tabs.map(t => `${t.name} (${t.semesterKey || 'no semester'}${t.set === 'ALL' ? '' : ` Set ${t.set}`}: ${t.assign.length + t.copies.length} rows)`).join(', ')}; ${act}`);
    }
  }

  if (!apply) { await mongoose.disconnect(); return; }

  let failed = 0;
  for (const p of plans) {
    if (p.skip) continue;
    try { await applyOne(p); } catch (e) { failed++; console.error(`  FAILED ${p.facultyId} (undone): ${e.message}`); }
  }

  const after = await loadRows();
  const changed = fingerprintDiff(weekViewFingerprints(before), weekViewFingerprints(after));
  const left = summarize(planSetMigration({ rows: after, semesters, existingSets: await ScheduleSet.find({ deleted: false }).select('facultyId slot').lean(), currentKey, anchorFor }));
  console.log('Verification:');
  console.log(`  people failed (undone): ${failed}`);
  const notAssigned = left.assigned + left.leftovers; // skipped people's rows are not counted here
  console.log(`  rows still without a schedule (skipped people not counted): ${notAssigned}`);
  console.log(`  people whose weekly schedule changed: ${changed.length ? changed.join(', ') : 'none'}`);
  await mongoose.disconnect();
  if (failed || changed.length || notAssigned) process.exitCode = 1;
})().catch(async (e) => {
  console.error('Migration failed:', e.message);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
