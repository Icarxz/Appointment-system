// Faculty Schedule PDF Importer. Phases 4-5 only read: /parse, /preview and /validate never change a schedule.
// Phase 6 (the only part that writes):
//   POST /confirm            re-validates, then applies now (effectivity date today or past) or stages it (future date)
//   GET  /history/:facultyId import history (newest first)
//   POST /:id/cancel         cancel a staged (SCHEDULED) import
//   POST /:id/rollback       put back the schedule this import replaced (latest ACTIVE import only, and only if nothing changed since)
//   POST /api/schedule-import/parse     body { draft }  -> editable rows (OCR draft JSON in, cleaned rows out)
//   POST /api/schedule-import/validate  body { facultyId, classes, consultationHours, metadata, workload, identityConfirmed, scheduleSetId? } -> error / warning report
// Doc 4 (option A): scheduleSetId is the tab chosen in "Which schedule?". The import fills only that tab and never changes
// the active one; without it (bulk import), the tab in use on the effectivity date. utils/importTab.js.
// Doc 8: newSchedule { name? } instead of scheduleSetId makes a NEW schedule from the PDF (Add schedule > Import from PDF). It is
// created by /confirm only, right away and on standby, so it has no effectivity date to wait for and no appointment can be affected.
// Faculty and Dean may only use their own account (same importer, same rules); Admin may pick any FACULTY account; Student is refused (403).

const express = require('express');
const mongoose = require('mongoose');
const { requireAuth } = require('../middleware/auth');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const ScheduleImport = require('../models/ScheduleImport');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const { notify, fmtDate } = require('../utils/notify');
const { fingerprint, replaceSchedule } = require('../utils/scheduleSwap');
const { checkEffectivityDate, revalidate, applyImport, checkRestore } = require('../utils/scheduleImportService');
const { classConflicts, withConflicts } = require('../utils/scheduleConflicts');
const { activeImportsFilter } = require('../utils/scheduleStore');
const { importTarget, newTabFor, markChanged, appointmentsForTab, effectiveDateFor } = require('../utils/importTab');
const { ensureScheduleSets, loadTabContexts } = require('../utils/scheduleSetStore');
const { storeFor } = require('../utils/scheduleStore');
const { nameKey } = require('../utils/scheduleSets');
const { tabAddedNotice } = require('../utils/tabNotices');
const { changesBetween } = require('../utils/scheduleChanges');
const ScheduleSet = require('../models/ScheduleSet');
const { importSemesterFor, editableSemesterFor, touchSemester } = require('../utils/scheduleResolver');
const { isValidDateString } = require('../utils/termCalendar');
const { manilaNow } = require('../utils/manilaTime');
const rateLimit = require('express-rate-limit');
const { fromOcrDraft, validateDraft, importAccess, toScheduleRecord, appointmentsUnder } = require('../utils/scheduleDraft');
const { checkPdf, MAX_PDF_BYTES } = require('../utils/pdfUpload');
const { runOcr, OcrError } = require('../utils/ocrRunner');
const { appendHistoryEvent } = require('../utils/historyEvents');
const { appendScheduleEvent } = require('../utils/scheduleSnapshotStore'); // history events with a schedule snapshot
const { findFileReuse, fileReuseMessage } = require('../utils/fileReuse');

const router = express.Router();
const ALLOWED = ['FACULTY', 'DEAN', 'ADMIN'];
const asksNew = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// The account being imported for: a faculty member's own account, the Dean's own, or (for the Admin) any faculty or Dean
// account. importAccess already limits faculty and the Dean to their own account. Owner decision Dec 27, 2026: the
// Admin may import for a Dean too (the Admin's picker lists Deans), with the same checks as for faculty.
const targetRole = (user) => {
  if (user && user.role === 'ADMIN') return { $in: ['FACULTY', 'DEAN'] };
  return user && user.role === 'DEAN' ? 'DEAN' : 'FACULTY';
};

// Phase 5: upload the scanned PDF itself. The body is the raw PDF (no multipart, so no extra dependency).
//   POST /api/schedule-import/preview?facultyId=<id>   Content-Type: application/pdf  -> same rows as /parse, plus fileHash
const previewLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: (req) => (req.user && req.user.role === 'ADMIN' ? 60 : 10), standardHeaders: true, legacyHeaders: false, message: { error: 'Too many uploads. Try again in a few minutes.' } });
const OCR_STATUS = { OCR_BUSY: 429, OCR_TIMEOUT: 504, OCR_UNAVAILABLE: 503, OCR_FAILED: 502, OCR_BAD_OUTPUT: 502 };

router.post('/preview', requireAuth(ALLOWED), previewLimiter, express.raw({ type: 'application/pdf', limit: MAX_PDF_BYTES }), async (req, res) => {
  try {
    const { facultyId } = req.query;
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Choose a faculty account.' });
    if (!importAccess(req.user, facultyId)) return res.status(403).json({ error: 'You can only import a schedule for your own account.' });
    const target = await User.findOne({ _id: facultyId, role: targetRole(req.user) }).select('_id').lean();
    if (!target) return res.status(404).json({ error: 'Faculty account not found.' });

    const check = checkPdf(req.body);
    if (!check.ok) return res.status(400).json({ error: check.error });

    // CCIS Sync 11: a file already imported for another account is refused before it is read; the same account only gets a note.
    const reuse = await findFileReuse(check.hash, facultyId);
    if (reuse.other) return res.status(409).json({ error: fileReuseMessage(reuse.other, req.user.role), code: 'FILE_ALREADY_IMPORTED' });

    const draft = await runOcr(req.body);
    if (draft.status === 'FAILED') console.error('[ocr] PDF not read:', draft.error); // the reader's reason, for the log only
    const rows = fromOcrDraft(draft);
    if (rows.error) return res.status(422).json({ error: rows.error });
    res.json({ ...rows, fileHash: check.hash, ...(reuse.mine ? { alreadyImported: { effectivityDate: reuse.mine.effectivityDate } } : {}) });
  } catch (error) {
    if (error instanceof OcrError) return res.status(OCR_STATUS[error.code] || 502).json({ error: error.message, code: error.code });
    if (error && error.type === 'entity.too.large') return res.status(413).json({ error: 'That PDF is larger than 4.5 MB.' });
    res.status(500).json({ error: 'Server error while reading the PDF.' });
  }
});

router.post('/parse', requireAuth(ALLOWED), (req, res) => {
  const rows = fromOcrDraft(req.body && req.body.draft);
  if (rows.error) return res.status(400).json({ error: rows.error });
  res.json(rows);
});

router.post('/validate', requireAuth(ALLOWED), async (req, res) => {
  try {
    const { facultyId, classes, consultationHours, metadata, workload, identityConfirmed, scheduleSetId, newSchedule } = req.body || {};
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Choose a faculty account.' });
    const access = importAccess(req.user, facultyId);
    if (!access) return res.status(403).json({ error: 'You can only import a schedule for your own account.' });
    // The target has to be a faculty account (a 404 for anything else, so an admin cannot probe other ids). Its name is what the printed one is compared with.
    const target = await User.findOne({ _id: facultyId, role: targetRole(req.user) }).select('name').lean();
    if (!target) return res.status(404).json({ error: 'Faculty account not found.' });

    // Never trust the browser's rows: clean them again. Weekend consultations are kept here so they are reported as errors.
    const rows = fromOcrDraft({ classes, consultationHours, metadata, workload }, { keepWeekendConsultations: true });
    if (rows.error) return res.status(400).json({ error: rows.error });

    if (asksNew(newSchedule)) {
      const plan = await newTabFor(facultyId, newSchedule.name);
      const report = validateDraft(rows, { identityConfirmed: identityConfirmed === true, targetName: target.name });
      withConflicts(report, await classConflicts(facultyId, rows.classes, req.user.role)); // Doc 11: classes in other accounts' schedules
      if (plan.error) { report.errors.push({ ...plan.error, ref: null }); report.ok = false; report.summary.errorCount += 1; }
      return res.json({ ...report, classes: rows.classes, consultationHours: rows.consultationHours, metadata: rows.metadata, workload: rows.workload,
        scheduleSetId: null, scheduleName: plan.name || null, clashes: [],
        changes: changesBetween({ classes: [], hours: [] }, { classes: rows.classes.map(toScheduleRecord), hours: rows.consultationHours }),
        scheduleFingerprint: '' });
    }

    const today = manilaNow().dateStr;
    // Doc 4: the tab the import fills (the chosen one, else the tab in use on the sheet's effectivity date, else today).
    const md = rows.metadata || {};
    const effDate = !scheduleSetId && isValidDateString(md.effectivityDate) ? md.effectivityDate : today; // Doc 8 Part C: a chosen schedule is filled today
    const previewKey = await importSemesterFor(facultyId, effDate);
    const tab = await importTarget(facultyId, { scheduleSetId, date: effDate, semesterKey: previewKey });
    if (tab.error) return res.status(400).json({ error: tab.error });
    // Only appointments on dates that use that tab can be affected (none for a tab on standby).
    const all = await Appointment.find({ facultyId, status: { $in: ['APPROVED', 'PENDING'] }, date: { $gte: today } }).select('date time duration status studentName').sort({ date: 1, time: 1 }).lean();
    const mine = await appointmentsForTab(facultyId, tab.setId, all);
    const report = validateDraft(rows, {
      identityConfirmed: identityConfirmed === true,
      targetName: target.name,
      approved: mine.filter(a => a.status === 'APPROVED'),
      pending: mine.filter(a => a.status === 'PENDING'),
    });
    withConflicts(report, await classConflicts(facultyId, rows.classes, req.user.role)); // Doc 11: classes in other accounts' schedules
    // The fingerprint is of the tab the import fills.
    const current = await tab.store.load(facultyId);
    res.json({ ...report, classes: rows.classes, consultationHours: rows.consultationHours, metadata: rows.metadata, workload: rows.workload,
      scheduleSetId: tab.setId || null, scheduleName: tab.name,
      clashes: appointmentsUnder(rows.classes, mine).map(a => ({ _id: a._id, date: a.date, time: a.time, duration: a.duration || 60, status: a.status, studentName: a.studentName })),
      changes: changesBetween(current, { classes: rows.classes.map(toScheduleRecord), hours: rows.consultationHours }), // "What changed" in the review
      scheduleFingerprint: fingerprint(current.classes, current.hours) }); // the confirm step sends this back to prove the schedule did not change meanwhile
  } catch (error) {
    res.status(500).json({ error: 'Server error while checking the schedule draft.' });
  }
});

// ---------- Phase 6: confirm / history / cancel / rollback ----------
const busy = new Set(); // one change per faculty at a time (a double click or two admins must not interleave two replacements)
const withLock = async (facultyId, res, fn) => {
  const key = String(facultyId);
  if (busy.has(key)) return res.status(409).json({ error: 'Another schedule change for this faculty is in progress. Try again in a moment.' });
  busy.add(key);
  try { return await fn(); } finally { busy.delete(key); }
};
const loadTarget = async (req, res, facultyId) => {
  if (!mongoose.isValidObjectId(facultyId)) { res.status(400).json({ error: 'Choose a faculty account.' }); return null; }
  if (!importAccess(req.user, facultyId)) { res.status(403).json({ error: 'You can only import a schedule for your own account.' }); return null; }
  const target = await User.findOne({ _id: facultyId, role: targetRole(req.user) }).select('name').lean();
  if (!target) { res.status(404).json({ error: 'Faculty account not found.' }); return null; }
  return target;
};
// Upcoming appointments on dates that use the tab (Doc 4); setId '' (no tabs yet): all of them.
const upcoming = async (facultyId, setId = '') => {
  const all = await Appointment.find({ facultyId, status: { $in: ['APPROVED', 'PENDING'] }, date: { $gte: manilaNow().dateStr } }).select('date time duration status').lean();
  const mine = await appointmentsForTab(facultyId, setId, all);
  return { approved: mine.filter(a => a.status === 'APPROVED'), pending: mine.filter(a => a.status === 'PENDING') };
};
const toRows = (list) => list.map(({ dayOfWeek, startTime, endTime, subject, room }) => ({ dayOfWeek, startTime, endTime, ...(subject !== undefined ? { subject, room } : {}) }));

// What an import keeps of the sheet and of who confirmed it.
const importRecord = (req, rows, { effectivityDate, semesterKey, scheduleSetId, warnings }) => {
  const { facultyId, identityConfirmed, scheduleFingerprint, fileHash } = req.body;
  const md = rows.metadata || {};
  return {
    facultyId, uploadedBy: req.user.userId, uploaderRole: req.user.role,
    fileHash: typeof fileHash === 'string' && /^[0-9a-f]{64}$/.test(fileHash) ? fileHash : '',
    parserVersion: String(md.parserVersion || ''), term: String(md.term || ''), academicYear: String(md.academicYear || ''),
    effectivityDate, semesterKey, scheduleSetId, identityConfirmedByReviewer: identityConfirmed === true,
    classes: toRows(rows.classes.map(c => toScheduleRecord(c))),
    consultationHours: toRows(rows.consultationHours), warnings: warnings.map(w => ({ code: w.code, message: w.message })),
    baseFingerprint: typeof scheduleFingerprint === 'string' ? scheduleFingerprint : '',
  };
};

// Doc 8: the PDF becomes a new schedule. Everything is checked before the schedule is created, and it is removed again when
// its classes cannot be saved, so a problem never leaves an empty schedule behind.
async function confirmNew(req, res, target, today) {
  const { facultyId, classes, consultationHours, metadata, workload, identityConfirmed, newSchedule } = req.body;
  const { sets } = await ensureScheduleSets(facultyId);
  const plan = await newTabFor(facultyId, newSchedule.name);
  if (plan.error) return res.status(400).json({ error: plan.error.message, code: plan.error.code });
  const check = revalidate({ classes, consultationHours, metadata, workload }, { identityConfirmed: identityConfirmed === true, targetName: target.name, approved: [], pending: [] });
  if (check.rows) withConflicts(check, await classConflicts(facultyId, check.rows.classes, req.user.role));
  if (!check.ok) return res.status(422).json({ error: 'The schedule still has problems, so it was not applied.', errors: check.errors, warnings: check.warnings });

  const rows = check.rows;
  const sheetDate = today; // Doc 8 Part C: a new schedule starts on the day it is set active, never on the form's date
  const semesterKey = await importSemesterFor(facultyId, today);
  let created;
  try {
    created = await ScheduleSet.create({ facultyId, name: plan.name, nameKey: nameKey(plan.name), slot: plan.slot });
  } catch (e) {
    if (e && e.code === 11000) return res.status(409).json({ error: 'That name or place was just taken. Check the schedule again.' });
    throw e;
  }
  const setId = String(created._id);
  let done;
  try {
    const { defaultSetId } = (await loadTabContexts([facultyId])).get(String(facultyId));
    const applied = await applyImport({ facultyId, classes: rows.classes, consultationHours: rows.consultationHours },
      { store: storeFor({ setId, defaultSetId: defaultSetId || String(sets[0]._id), semesterKey }), enforceBase: false });
    if (!applied.ok) throw Object.assign(new Error(applied.message), { told: true });
    done = await ScheduleImport.create({ ...importRecord(req, rows, { effectivityDate: sheetDate, semesterKey, scheduleSetId: setId, warnings: check.warnings }),
      newSchedule: true, status: 'ACTIVE', previousSnapshot: { classes: [], hours: [] }, activatedAt: new Date() });
  } catch (e) {
    await Promise.all([Schedule, ConsultationHours].map(M => M.deleteMany({ scheduleSetId: created._id }).catch(() => {})));
    await ScheduleSet.deleteOne({ _id: created._id }).catch(() => {});
    console.error('New schedule from a PDF failed:', e.message);
    return res.status(500).json({ error: 'The new schedule could not be saved, so it was not added. Please try again.' });
  }

  const actor = { actorId: req.user.userId, actorRole: req.user.role };
  try {
    await appendScheduleEvent({ userId: facultyId, eventType: 'SCHEDULE_TAB_ADDED', ...actor, details: { scheduleSetId: setId, scheduleName: plan.name, copiedFrom: null, fromPdf: true } });
    await appendScheduleEvent({
      userId: facultyId, eventType: 'SCHEDULE_IMPORT_ACTIVATED', ...actor,
      details: { importId: done._id, effectivityDate: sheetDate, effectiveFrom: null, scheduleChanges: changesBetween({ classes: [], hours: [] }, { classes: done.classes, hours: done.consultationHours }),
        scheduleSetId: setId, scheduleName: plan.name, term: done.term, academicYear: done.academicYear, classBlocks: done.classes.length, consultationBlocks: done.consultationHours.length,
        confirmedBy: req.user.userId, confirmedByRole: req.user.role },
    });
    if (String(req.user.userId) !== String(facultyId)) await notify([facultyId], tabAddedNotice(plan.name, null, true));
  } catch (e) { console.error('New schedule from a PDF: a follow-up step failed:', e.message); } // the schedule itself is saved
  return res.json({ status: 'ACTIVE', importId: done._id, effectivityDate: sheetDate, scheduleSetId: setId, scheduleName: plan.name, isNew: true,
    counts: { classes: rows.classes.length, hours: rows.consultationHours.length }, warnings: check.warnings });
}

router.post('/confirm', requireAuth(ALLOWED), async (req, res) => {
  let scheduleChanged = false;
  try {
    const { facultyId, classes, consultationHours, metadata, workload, identityConfirmed, scheduleFingerprint, fileHash, scheduleSetId, newSchedule } = req.body || {};
    const target = await loadTarget(req, res, facultyId);
    if (!target) return;
    const today = manilaNow().dateStr;
    // CCIS Sync 11: checked again here (the hash is the one /preview sent to the browser), inside the lock for a new schedule and before the other changes.
    const refuseReused = async () => {
      const reuse = await findFileReuse(fileHash, facultyId);
      if (!reuse.other) return false;
      res.status(409).json({ error: fileReuseMessage(reuse.other, req.user.role), code: 'FILE_ALREADY_IMPORTED' });
      return true;
    };
    if (asksNew(newSchedule)) return await withLock(facultyId, res, async () => (await refuseReused()) || confirmNew(req, res, target, today));
    // Doc 8 Part C (owner, Dec 15, 2026: option 1): the date a schedule starts is set at "Set active", so an import from Edit Schedule
    // sends no date and is applied today. Several PDFs at once still send the date of each form, which is checked as before.
    const given = req.body.effectivityDate;
    const effectivityDate = given === undefined || given === null || given === '' ? today : given;
    const when = checkEffectivityDate(effectivityDate, today);
    if (!when.ok) return res.status(400).json({ error: when.error });

    // Doc 4 (option A): an import fills only the chosen tab (else the tab in use on its effectivity date) and never
    // changes which tab is active.
    const semesterKey = await importSemesterFor(facultyId, effectivityDate);
    const tab = await importTarget(facultyId, { scheduleSetId, date: effectivityDate, semesterKey });
    if (tab.error) return res.status(400).json({ error: tab.error });
    const store = tab.store;
    const forTab = tab.name ? ` (${tab.name})` : '';

    return await withLock(facultyId, res, async () => {
      if (await refuseReused()) return;
      // Check everything again on the server, against the appointments as they are right now
      const { approved, pending } = await upcoming(facultyId, store.setId);
      const check = revalidate({ classes, consultationHours, metadata, workload }, { identityConfirmed: identityConfirmed === true, targetName: target.name, approved, pending });
      if (check.rows) withConflicts(check, await classConflicts(facultyId, check.rows.classes, req.user.role));
      if (!check.ok) return res.status(422).json({ error: 'The schedule still has problems, so it was not applied.', errors: check.errors, warnings: check.warnings });

      const rows = check.rows;
      const record = importRecord(req, rows, { effectivityDate, semesterKey, scheduleSetId: store.setId || null, warnings: check.warnings });

      if (!when.startsNow) { // future date: stage it; the daily job applies it on that date (and checks it again then)
        const scheduleChanges = changesBetween(await store.load(facultyId), { classes: record.classes, hours: record.consultationHours });
        const effectiveFrom = await effectiveDateFor(facultyId, store.setId, effectivityDate);
        const staged = await ScheduleImport.create({ ...record, status: 'SCHEDULED' });
        await appendHistoryEvent({
          userId: facultyId, eventType: 'SCHEDULE_IMPORT_STAGED', actorId: req.user.userId, actorRole: req.user.role,
          details: { importId: staged._id, effectivityDate, effectiveFrom, scheduleChanges, scheduleSetId: store.setId || null, scheduleName: tab.name, term: record.term, academicYear: record.academicYear, confirmedBy: req.user.userId, confirmedByRole: req.user.role },
        });
        await notify([facultyId], { type: 'SCHEDULE_IMPORT', title: 'A new class schedule is coming', message: `A new class schedule${forTab} will take effect on ${fmtDate(effectivityDate)}.`, page: 'schedule' });
        return res.json({ status: 'SCHEDULED', importId: staged._id, effectivityDate, scheduleSetId: store.setId || null, scheduleName: tab.name, warnings: check.warnings });
      }

      const applied = await applyImport({ facultyId, classes: rows.classes, consultationHours: rows.consultationHours, baseFingerprint: record.baseFingerprint }, { store, enforceBase: true });
      if (!applied.ok) {
        const failed = await ScheduleImport.create({ ...record, status: 'FAILED', failureReason: applied.message });
        await appendHistoryEvent({
          userId: facultyId, eventType: 'SCHEDULE_IMPORT_FAILED', actorId: req.user.userId, actorRole: req.user.role,
          details: { importId: failed._id, effectivityDate, reason: applied.message },
        });
        return res.status(applied.code === 'STALE' ? 409 : 500).json({ error: applied.message, code: applied.code });
      }
      scheduleChanged = true;
      await markChanged(store.setId);
      await touchSemester(facultyId, semesterKey);
      await ScheduleImport.updateMany(activeImportsFilter(facultyId, store), { $set: { status: 'SUPERSEDED' } });
      const done = await ScheduleImport.create({ ...record, status: 'ACTIVE', previousSnapshot: { classes: toRows(applied.snapshot.classes), hours: toRows(applied.snapshot.hours) }, activatedAt: new Date() });
      await appendScheduleEvent({
        userId: facultyId, eventType: 'SCHEDULE_IMPORT_ACTIVATED', actorId: req.user.userId, actorRole: req.user.role,
        details: { importId: done._id, effectivityDate, effectiveFrom: await effectiveDateFor(facultyId, store.setId, today), scheduleChanges: changesBetween(applied.snapshot, { classes: done.classes, hours: done.consultationHours }), scheduleSetId: store.setId || null, scheduleName: tab.name, term: record.term, academicYear: record.academicYear, classBlocks: done.classes.length, consultationBlocks: done.consultationHours.length, confirmedBy: req.user.userId, confirmedByRole: req.user.role },
      });
      if (String(req.user.userId) !== String(facultyId)) await notify([facultyId], { type: 'SCHEDULE_IMPORT', title: 'Class schedule updated', message: `Your class schedule and official consultation hours${forTab} were replaced from your Faculty Individual Load.`, page: 'schedule' });
      return res.json({ status: 'ACTIVE', importId: done._id, effectivityDate, scheduleSetId: store.setId || null, scheduleName: tab.name, counts: applied.counts, warnings: check.warnings });
    });
  } catch (error) {
    console.error('Schedule import confirmation failed:', error.message);
    res.status(500).json({
      error: scheduleChanged
        ? 'The schedule was applied, but a follow-up step failed. Check your schedule history before retrying.'
        : 'Server error while applying the schedule. The previous schedule was not changed.',
    });
  }
});

router.get('/history/:facultyId', requireAuth(ALLOWED), async (req, res) => {
  try {
    if (!(await loadTarget(req, res, req.params.facultyId))) return;
    const list = await ScheduleImport.find({ facultyId: req.params.facultyId }).sort({ createdAt: -1 }).limit(50)
      .select('status effectivityDate term academicYear uploaderRole confirmedAt activatedAt failureReason fileHash classes consultationHours scheduleSetId newSchedule').lean();
    const setIds = [...new Set(list.map(i => i.scheduleSetId).filter(Boolean).map(String))];
    const names = new Map((await ScheduleSet.find({ _id: { $in: setIds } }).select('name deleted').lean()).map(s => [String(s._id), s.deleted ? `${s.name} (deleted)` : s.name]));
    res.json(list.map(i => ({ id: i._id, status: i.status, newSchedule: i.newSchedule === true, effectivityDate: i.effectivityDate, term: i.term, academicYear: i.academicYear, uploaderRole: i.uploaderRole,
      scheduleName: i.scheduleSetId ? names.get(String(i.scheduleSetId)) || null : null,
      confirmedAt: i.confirmedAt, activatedAt: i.activatedAt, failureReason: i.failureReason, fileHash: i.fileHash, classBlocks: i.classes.length, consultationBlocks: i.consultationHours.length })));
  } catch (error) { res.status(500).json({ error: 'Server error loading the import history.' }); }
});

const loadImport = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(400).json({ error: 'Invalid import.' }); return null; }
  const imp = await ScheduleImport.findById(req.params.id);
  if (!imp) { res.status(404).json({ error: 'Import not found.' }); return null; }
  if (!importAccess(req.user, imp.facultyId)) { res.status(403).json({ error: 'You can only manage imports for your own account.' }); return null; }
  return imp;
};

router.post('/:id/cancel', requireAuth(ALLOWED), async (req, res) => {
  try {
    const imp = await loadImport(req, res); if (!imp) return;
    if (imp.status !== 'SCHEDULED') return res.status(409).json({ error: 'Only a scheduled import that has not started yet can be cancelled.' });
    const r = await ScheduleImport.updateOne({ _id: imp._id, status: 'SCHEDULED' }, { $set: { status: 'CANCELLED' } });
    if (!r.modifiedCount) return res.status(409).json({ error: 'That import already started.' });
    await appendHistoryEvent({
      userId: imp.facultyId, eventType: 'SCHEDULE_IMPORT_CANCELLED', actorId: req.user.userId, actorRole: req.user.role,
      details: { importId: imp._id, effectivityDate: imp.effectivityDate },
    });
    res.json({ status: 'CANCELLED' });
  } catch (error) { res.status(500).json({ error: 'Server error cancelling the import.' }); }
});

router.post('/:id/rollback', requireAuth(ALLOWED), async (req, res) => {
  try {
    const imp = await loadImport(req, res); if (!imp) return;
    const facultyId = imp.facultyId;
    return await withLock(facultyId, res, async () => {
      if (imp.status !== 'ACTIVE') return res.status(409).json({ error: 'Only the schedule that is currently applied from an import can be undone.' });
      if (imp.newSchedule) return res.status(409).json({ error: 'This import made a new schedule, so there is no earlier one to put back. Delete that schedule in Edit Schedule instead.' });
      const rollbackKey = imp.semesterKey || (await editableSemesterFor(facultyId)).semesterKey;
      // Doc 4: the tab the import filled (imports from before tabs: the tab in use today).
      if (imp.scheduleSetId && !(await ScheduleSet.exists({ _id: imp.scheduleSetId, deleted: false }))) {
        return res.status(409).json({ error: 'The schedule this import filled was deleted, so it cannot be undone.' });
      }
      const tab = await importTarget(facultyId, { scheduleSetId: imp.scheduleSetId ? String(imp.scheduleSetId) : undefined, date: manilaNow().dateStr, semesterKey: rollbackKey });
      if (tab.error) return res.status(409).json({ error: tab.error });
      const store = tab.store;
      const cur = await store.load(facultyId);
      if (fingerprint(cur.classes, cur.hours) !== fingerprint(imp.classes, imp.consultationHours)) {
        return res.status(409).json({ error: 'The schedule was changed after this import, so it cannot be undone automatically (that would erase the newer changes).' });
      }
      const { approved } = await upcoming(facultyId, store.setId);
      const ok = checkRestore(imp.previousSnapshot, approved);
      if (!ok.ok) return res.status(409).json({ error: ok.message });
      try { await replaceSchedule(store, facultyId, imp.previousSnapshot.classes, imp.previousSnapshot.hours); }
      catch (e) {
        console.error('Schedule import rollback failed:', e);
        return res.status(500).json({ error: 'Something went wrong on our side. Please try again. If it keeps happening, tell your administrator.' });
      }
      await markChanged(store.setId);
      await touchSemester(facultyId, rollbackKey);
      await ScheduleImport.updateOne({ _id: imp._id }, { $set: { status: 'ROLLED_BACK' } });
      await appendScheduleEvent({
        userId: facultyId, eventType: 'SCHEDULE_IMPORT_ROLLED_BACK', actorId: req.user.userId, actorRole: req.user.role,
        details: {
          importId: imp._id, effectivityDate: imp.effectivityDate, scheduleSetId: store.setId || null, scheduleName: tab.name,
          effectiveFrom: await effectiveDateFor(facultyId, store.setId, manilaNow().dateStr), scheduleChanges: changesBetween(cur, imp.previousSnapshot),
        },
      });
      res.json({ status: 'ROLLED_BACK' });
    });
  } catch (error) { res.status(500).json({ error: 'Server error undoing the import.' }); }
});

module.exports = router;
