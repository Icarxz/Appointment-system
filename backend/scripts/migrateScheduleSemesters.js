// Doc 1 migration: every existing class, official consultation hour and added consultation hour becomes the single
// every-week schedule of the CURRENT semester. Alternation starts off for everyone. Day and time never change.
//
// Safe by default: previews counts only. Apply with:   node scripts/migrateScheduleSemesters.js --apply
// Optional:  --semester=2026-2027-S1   use that semester instead of today's.
// Run from the backend folder after configuring MONGO_URI in backend/.env.
//
// Re-runnable: only rows WITHOUT a semesterKey are touched, and semester rows are created only when missing.
// After applying, it re-reads everything and checks, per faculty member, that the rows (day, times, subject, room)
// are exactly the same as before. Run it again any time to verify: a finished migration shows "to migrate: 0".
require('dotenv').config();
const mongoose = require('mongoose');
const Term = require('../models/Term');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const FacultySemester = require('../models/FacultySemester');
const { manilaNow } = require('../utils/manilaTime');
const { semesterKeyForDate, ceilingKeyForDate, isSemesterKey } = require('../utils/semesters');
const { planMigration, scheduleFingerprints, fingerprintDiff } = require('../utils/semesterMaintenance');

const MODELS = { classes: Schedule, official: ConsultationHours, added: AddedConsultationHours };
const FIELDS = 'facultyId semesterKey weekSet dayOfWeek startTime endTime subject room';

async function loadRows() {
  const out = {};
  for (const [kind, Model] of Object.entries(MODELS)) out[kind] = await Model.find({}).select(FIELDS).lean();
  return out;
}

(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Configure backend/.env first.');
  const apply = process.argv.includes('--apply');
  const forced = (process.argv.find(a => a.startsWith('--semester=')) || '').split('=')[1];
  if (forced && !isSemesterKey(forced)) throw new Error(`Not a semester key: ${forced} (expected e.g. 2026-2027-S1)`);

  await mongoose.connect(process.env.MONGO_URI);
  const terms = await Term.find().lean();
  const today = manilaNow().dateStr;
  const targetKey = forced || semesterKeyForDate(today, terms) || ceilingKeyForDate(today, terms);

  const before = await loadRows();
  const plan = planMigration(before, targetKey);
  console.log(`Target semester: ${targetKey} (today is ${today})${apply ? '' : '  [preview: nothing is written]'}`);
  for (const [kind, c] of Object.entries(plan.counts)) {
    console.log(`  ${kind.padEnd(8)} total ${c.total}, to migrate ${c.toMigrate}, already migrated ${c.alreadyMigrated}`);
  }
  const existing = new Set((await FacultySemester.find({ semesterKey: targetKey }).select('facultyId').lean()).map(s => String(s.facultyId)));
  const newSemesterRows = plan.facultyIds.filter(id => !existing.has(id));
  console.log(`  semester records to create: ${newSemesterRows.length} (of ${plan.facultyIds.length} faculty with rows in ${targetKey})`);

  if (!apply) { await mongoose.disconnect(); return; }

  // Fingerprint of what each faculty member's target-semester schedule must look like afterwards.
  const expected = scheduleFingerprints(before, r => !r.semesterKey || r.semesterKey === targetKey);
  for (const [kind, Model] of Object.entries(MODELS)) {
    const r1 = await Model.updateMany({ semesterKey: null }, { $set: { semesterKey: targetKey } });
    const r2 = await Model.updateMany({ weekSet: { $exists: false } }, { $set: { weekSet: 'ALL' } });
    console.log(`  ${kind.padEnd(8)} semester set on ${r1.modifiedCount}, week set filled on ${r2.modifiedCount}`);
  }
  if (plan.facultyIds.length) {
    await FacultySemester.bulkWrite(plan.facultyIds.map(id => ({
      updateOne: { filter: { facultyId: id, semesterKey: targetKey }, update: { $setOnInsert: { facultyId: id, semesterKey: targetKey, alternation: false, version: 0 } }, upsert: true },
    })));
  }

  const after = await loadRows();
  const left = planMigration(after, targetKey);
  const changed = fingerprintDiff(expected, scheduleFingerprints(after, r => r.semesterKey === targetKey));
  const totalsSame = ['classes', 'official', 'added'].every(k => before[k].length === after[k].length);
  console.log('Verification:');
  console.log(`  rows left without a semester: ${Object.values(left.counts).reduce((t, c) => t + c.toMigrate, 0)}`);
  console.log(`  row counts unchanged: ${totalsSame ? 'yes' : 'NO'}`);
  console.log(`  faculty whose schedule changed: ${changed.length ? changed.join(', ') : 'none'}`);
  await mongoose.disconnect();
  if (!totalsSame || changed.length) process.exitCode = 1;
})().catch(async (e) => {
  console.error('Migration failed:', e.message);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
