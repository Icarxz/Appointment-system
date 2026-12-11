const cron = require('node-cron');
const User = require('../models/User');
const FacultySemester = require('../models/FacultySemester');
const { loadTerms } = require('../utils/scheduleResolver');
const { semesterKeyForDate, semesterLabel } = require('../utils/semesters');
const { planCarryOver } = require('../utils/semesterMaintenance');
const { manilaNow } = require('../utils/manilaTime');
const { notify } = require('../utils/notify');
const { appendScheduleEvent } = require('../utils/scheduleSnapshotStore'); // history events with a schedule snapshot

// Doc 1 section 5. Daily at 00:10 Manila (and once at startup, to catch up after downtime): when a semester has started
// and a faculty member has no record for it yet, the record is created (same Set A / Set B setting as their latest
// earlier semester) and they are asked, once, to review their schedule.
// It never copies schedule rows. Since Doc 4 the app reads rows by schedule tab, not by semester, so the same tab simply
// stays in use in the new semester, and a copy of its rows would show every class and hour twice.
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
      if (e && e.code === 11000) continue; // prepared or handled meanwhile
      throw e;
    }
    try {
      await appendScheduleEvent({ userId: step.facultyId, eventType: 'SCHEDULE_CARRIED_OVER', actorRole: 'SYSTEM', details: { from: step.fromKey, to: todayKey } });
      await notify([step.facultyId], {
        type: 'SCHEDULE_CHANGED', title: 'Please review your schedule for the new semester',
        message: `The ${semesterLabel(todayKey)} has started. Your schedule from the ${semesterLabel(step.fromKey)} is still in use. Please review it and change anything that is different this semester.`,
        page: 'schedule',
      });
      await FacultySemester.updateOne({ _id: claimed._id }, { $set: { reviewNotifiedAt: new Date() } });
    } catch (e) {
      console.error('The review notice for the new semester failed:', e.message);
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
