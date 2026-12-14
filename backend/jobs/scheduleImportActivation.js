const cron = require('node-cron');
const ScheduleImport = require('../models/ScheduleImport');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const { notify, fmtDate } = require('../utils/notify');
const { manilaNow } = require('../utils/manilaTime');
const { revalidate, applyImport } = require('../utils/scheduleImportService');
const { toScheduleRecord } = require('../utils/scheduleDraft');
const { activeImportsFilter } = require('../utils/scheduleStore');
const { importTarget, markChanged, appointmentsForTab, effectiveDateFor } = require('../utils/importTab');
const { changesBetween } = require('../utils/scheduleChanges');
const ScheduleSet = require('../models/ScheduleSet');
const { importSemesterFor, touchSemester } = require('../utils/scheduleResolver');
const { appendHistoryEvent } = require('../utils/historyEvents');
const { appendScheduleEvent } = require('../utils/scheduleSnapshotStore'); // history events with a schedule snapshot

// Every hour (and once at startup, to catch up after downtime): a staged schedule whose effectivity date has arrived is applied.
// It is checked AGAIN first, against the appointments as they are today. If it no longer passes, it is marked FAILED and the faculty is told;
// the current schedule is left alone. The claim step (SCHEDULED -> APPLYING) makes a second server instance skip it.
async function activateDueImports() {
  const today = manilaNow().dateStr;
  const due = await ScheduleImport.find({ status: 'SCHEDULED', effectivityDate: { $lte: today } }).sort({ effectivityDate: 1, createdAt: 1 });
  let applied = 0;
  for (const imp of due) {
    const claimed = await ScheduleImport.findOneAndUpdate({ _id: imp._id, status: 'SCHEDULED' }, { $set: { status: 'APPLYING' } });
    if (!claimed) continue;
    const fail = async (reason) => {
      await ScheduleImport.updateOne({ _id: imp._id }, { $set: { status: 'FAILED', failureReason: reason } });
      await appendHistoryEvent({
        userId: imp.facultyId, eventType: 'SCHEDULE_IMPORT_FAILED', actorRole: 'SYSTEM',
        details: { importId: imp._id, effectivityDate: imp.effectivityDate, reason },
      });
      await notify([imp.facultyId, imp.uploadedBy], { type: 'SCHEDULE_IMPORT', title: 'New class schedule was not applied', message: `The class schedule set for ${fmtDate(imp.effectivityDate)} could not be applied: ${reason} The current schedule was not changed.`, page: 'schedule' });
    };
    try {
      const target = await User.findOne({ _id: imp.facultyId, role: { $in: ['FACULTY', 'DEAN'] } }).select('name').lean();
      if (!target) { await fail('The faculty account no longer exists.'); continue; }
      // Doc 4: the tab chosen when it was staged (never another one: if it was deleted, the import fails), else
      // (staged before tabs) the tab in use on its effectivity date. The active tab never changes here.
      if (imp.scheduleSetId && !(await ScheduleSet.exists({ _id: imp.scheduleSetId, deleted: false }))) { await fail('The schedule it was meant for was deleted.'); continue; }
      const semesterKey = imp.semesterKey || await importSemesterFor(imp.facultyId, imp.effectivityDate);
      const tab = await importTarget(imp.facultyId, { scheduleSetId: imp.scheduleSetId ? String(imp.scheduleSetId) : undefined, date: imp.effectivityDate, semesterKey });
      if (tab.error) { await fail(tab.error); continue; }
      const store = tab.store;
      const all = await Appointment.find({ facultyId: imp.facultyId, status: { $in: ['APPROVED', 'PENDING'] }, date: { $gte: today } }).select('date time duration status').lean();
      const mine = await appointmentsForTab(imp.facultyId, store.setId, all);
      const stored = imp.toObject();
      const check = revalidate(
        { classes: stored.classes, consultationHours: stored.consultationHours, metadata: { term: imp.term, academicYear: imp.academicYear, effectivityDate: imp.effectivityDate } },
        { identityConfirmed: imp.identityConfirmedByReviewer, targetName: target.name, approved: mine.filter(a => a.status === 'APPROVED'), pending: mine.filter(a => a.status === 'PENDING') });
      if (!check.ok) { await fail(check.errors.map(e => e.message).join(' ')); continue; }
      const r = await applyImport({ facultyId: imp.facultyId, classes: check.rows.classes, consultationHours: check.rows.consultationHours }, { store, enforceBase: false });
      if (!r.ok) { await fail(r.message); continue; }
      await markChanged(store.setId);
      await touchSemester(imp.facultyId, semesterKey);
      await ScheduleImport.updateMany(activeImportsFilter(imp.facultyId, store), { $set: { status: 'SUPERSEDED' } });
      await ScheduleImport.updateOne({ _id: imp._id }, { $set: { status: 'ACTIVE', semesterKey, scheduleSetId: store.setId || null, failureReason: '', activatedAt: new Date(), previousSnapshot: { classes: r.snapshot.classes, hours: r.snapshot.hours } } });
      try {
        await appendScheduleEvent({
          userId: imp.facultyId, eventType: 'SCHEDULE_IMPORT_ACTIVATED', actorRole: 'SYSTEM',
          details: {
            importId: imp._id, effectivityDate: imp.effectivityDate, term: imp.term, academicYear: imp.academicYear,
            scheduleSetId: store.setId || null, scheduleName: tab.name,
            effectiveFrom: await effectiveDateFor(imp.facultyId, store.setId, today),
            scheduleChanges: changesBetween(r.snapshot, { classes: check.rows.classes.map(toScheduleRecord), hours: check.rows.consultationHours }),
            classBlocks: imp.classes.length, consultationBlocks: imp.consultationHours.length,
            confirmedBy: imp.uploadedBy, confirmedByRole: imp.uploaderRole,
          },
        });
      } catch (historyError) {
        console.error('Schedule import applied but its history event could not be recorded:', historyError.message);
      }
      await notify([imp.facultyId], { type: 'SCHEDULE_IMPORT', title: 'New class schedule is now in effect', message: `Your new class schedule${tab.name ? ` (${tab.name})` : ''}, effective ${fmtDate(imp.effectivityDate)}, is now in use.`, page: 'schedule' });
      applied++;
    } catch (e) {
      await fail('A server error stopped it. Nothing was changed unless the schedule page says otherwise.')
        .catch(failureError => console.error('Could not record scheduled import failure:', failureError.message));
      console.error('Schedule import activation failed:', e.message);
    }
  }
  return applied;
}

const startScheduleImportActivation = () => {
  console.log('Schedule Import Activation Job Initialized');
  const run = () => activateDueImports().catch(e => console.error('Schedule import activation job failed:', e.message));
  run();
  cron.schedule('5 * * * *', run);
};

module.exports = startScheduleImportActivation;
module.exports.activateDueImports = activateDueImports;
