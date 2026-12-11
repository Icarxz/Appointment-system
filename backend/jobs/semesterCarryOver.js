const cron = require('node-cron');
const mongoose = require('mongoose');
const User = require('../models/User');
const FacultySemester = require('../models/FacultySemester');
const { MODEL_OF, loadTerms } = require('../utils/scheduleResolver');
const { semesterKeyForDate } = require('../utils/semesters');
const { planCarryOver } = require('../utils/semesterMaintenance');
const { manilaNow } = require('../utils/manilaTime');
const { notify } = require('../utils/notify');
const { appendScheduleEvent } = require('../utils/scheduleSnapshotStore'); // history events with a schedule snapshot

// Doc 1 section 5. Daily at 00:10 Manila (and once at startup, to catch up after downtime): when a semester has started
// and a faculty member prepared nothing for it, their latest earlier semester is copied into it (same Set A / Set B
// setting) and they are asked, once, to review it. The copy stays fully editable.
// Reads never wait for this job: utils/datedSchedule.js already shows the previous semester until the copy exists.
// Idempotent: the semester record is created first (unique per faculty and semester), so a second run, or a second
// server instance, skips anyone already handled, and a faculty member who saves a schedule meanwhile is left alone.
async function carryOverSchedules() {
  const terms = await loadTerms();
  const todayKey = semesterKeyForDate(manilaNow().dateStr, terms);
  if (!todayKey) return 0; // a break: nothing activates
  const people = await User.find({ role: { $in: ['FACULTY', 'DEAN'] }, accountStatus: { $ne: 'ARCHIVED' } }).select('_id').lean();
  const ids = people.map(p => p._id);
  const semesters = await FacultySemester.find({ facultyId: { $in: ids } }).select('facultyId semesterKey alternation keepSet').lean();
  let done = 0;
  for (const step of planCarryOver(todayKey, ids, semesters)) {
    let claimed;
    try {
      claimed = await FacultySemester.create({ facultyId: step.facultyId, semesterKey: todayKey, alternation: step.alternation, keepSet: step.keepSet, version: 1, carriedFrom: step.fromKey });
    } catch (e) {
      if (e && e.code === 11000) continue; // prepared or carried meanwhile
      throw e;
    }
    const inserted = [];
    try {
      for (const [type, Model] of Object.entries(MODEL_OF)) {
        // "This week only" added hours belong to their own date and are not carried (Doc 3 Q2).
        const rows = (await Model.find({ facultyId: step.facultyId, semesterKey: step.fromKey }).lean()).filter(r => r.repeat !== false);
        if (!rows.length) continue;
        const docs = rows.map(({ _id, createdAt, updatedAt, __v, ...r }) => ({ ...r, _id: new mongoose.Types.ObjectId(), semesterKey: todayKey }));
        await Model.insertMany(docs);
        inserted.push([type, docs.map(d => d._id)]);
      }
    } catch (e) {
      for (const [type, list] of inserted) await MODEL_OF[type].deleteMany({ _id: { $in: list } }).catch(() => {});
      await FacultySemester.deleteOne({ _id: claimed._id }).catch(() => {});
      console.error('Semester carry-over failed for one faculty member:', e.message);
      continue;
    }
    try {
      await appendScheduleEvent({ userId: step.facultyId, eventType: 'SCHEDULE_CARRIED_OVER', actorRole: 'SYSTEM', details: { from: step.fromKey, to: todayKey } });
      await notify([step.facultyId], {
        type: 'SCHEDULE_CHANGED', title: 'Please review your schedule for the new semester',
        message: `You had no schedule prepared for ${todayKey}, so your schedule from ${step.fromKey} was carried over. Please review it and change anything that is different this semester.`,
        page: 'schedule',
      });
      await FacultySemester.updateOne({ _id: claimed._id }, { $set: { reviewNotifiedAt: new Date() } });
    } catch (e) {
      console.error('Schedule carried over but the review notice failed:', e.message);
    }
    done++;
  }
  return done;
}

const startSemesterCarryOver = () => {
  console.log('Semester Carry-over Job Initialized');
  const run = () => carryOverSchedules().catch(e => console.error('Semester carry-over job failed:', e.message));
  run();
  cron.schedule('10 0 * * *', run, { timezone: 'Asia/Manila' });
};

module.exports = startSemesterCarryOver;
module.exports.carryOverSchedules = carryOverSchedules;
