const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const { sendVerificationEmail, sendApprovedEmail } = require('../utils/mailer');
const User = require('../models/User'); 
const Schedule = require('../models/Schedule');
const Appointment = require('../models/Appointment');
const Announcement = require('../models/Announcement');
const CalendarNote = require('../models/CalendarNote');
const Notification = require('../models/Notification');
const { notify, notifyRole, resolveStudentId, fmtDate, fmtTime } = require('../utils/notify');
const StatusHistory = require('../models/StatusHistory');
const crypto = require('crypto'); // Built-in Node.js module for secure hashes
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const { buildSlots, buildBusy, openWindow, addDays, dayOfWeekOf, overlaps, partTimeSlots } = require('../utils/slots');
const { notifyEndedAddedHours } = require('../utils/addedHoursExpiry');
const { parseRange, toBookingBlocks, SHOWN } = require('../utils/scheduleBookings');
const { isOverlapping } = require('../utils/timeMath');
const { planApproval } = require('../utils/approvalTime');
const {
  hasOffer, isOfferOpen, currentStart, withHeldOffers, planOffer, needsOffer, offerNotice, acceptedNotice, declinedNotice,
  declineReason, OFFER_STATUS,
} = require('../utils/offers');
const { requestsToTell, sameTimeNotice } = require('../utils/sameTimeNotice');
const { pendingCovered, tellCovered } = require('../utils/pendingCoverage');
const { recheckOffers, offerProblemFor, withdrawOffer } = require('../utils/offerRecheck');
const { validateClassBlock } = require('../utils/classBlock');
const FacultySemester = require('../models/FacultySemester');
const {
  loadTerms, loadDatedSchedules, loadDatedSchedule, entriesOn, editableSemesterFor, isEditableKey, loadSemesterEntries,
  touchSemester, appointmentsInSemester, batchStore, adoptLegacyRows, editorSemesters, weekPatternOn, loadSemesterSchedule,
} = require('../utils/scheduleResolver');
const ScheduleSet = require('../models/ScheduleSet');
const { onDatesUsingTab, offersClearOfClasses } = require('../utils/tabReads');
const { validateEntryShape, findConflicts, entriesConflict, describe: describeEntry, WEEK_SETS, effectiveSet, isExpired } = require('../utils/scheduleRules');
const { planBatch, applyWrites, invertWrites } = require('../utils/scheduleBatch');
const { isValidDateString } = require('../utils/termCalendar');
const { semesterInfo, isSemesterKey } = require('../utils/semesters');
const { isConsultationDay, parseDay } = require('../utils/daySettings');
const { requireAuth } = require('../middleware/auth');

// Generic shape check for admin-provisioned accounts (any domain, but still a single "@").
const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Official ID formats (same rules as the User model).
const Broadcast = require('../models/Broadcast');
const { isProfileComplete, parseList } = require('../utils/signInPolicy');
const { isApprovedFacultyPosition } = require('../utils/facultyPositions');
const { isValidCohort, cohortLabel } = require('../utils/studentCohort');
const { isProgram, programOfPosition, effectiveProgram } = require('../utils/programs');
const { isEmploymentType } = require('../utils/employment');
const { bulkCancelDecision, MAX_BULK } = require('../utils/bulkCancel');
const { transition, CHANGED_MESSAGE } = require('../utils/statusTransition');
const { COVERING_TYPES, idsOf, sameIds, whatText, defaultReason } = require('../utils/noticeCoverage');
const { coveredFor, settleCovered } = require('../utils/noticeAppointments');
const { upcomingFor, sameIds: sameAppointmentIds, otherPersonNotice } = require('../utils/disableAppointments');
const { appendHistoryEvent, appendAppointmentHistory } = require('../utils/historyEvents');
const { activationAtForApproval } = require('../utils/activation');
const { canMarkMissed, missOpensAt, canCorrectMiss, hasStarted, CORRECTION_HOURS, MISS_GRACE_MINUTES } = require('../utils/appointmentTime');
const { validateId } = require('../utils/idValidator');
const { normalizePersonName } = require('../utils/personName');
const { cleanReason } = require('../utils/missReason');
const { reportDecision } = require('../utils/reportFacultyMissed');
const { canViewAppointment } = require('../utils/appointmentAccess');
const { isObjectIdHex } = require('../utils/notifyLink');
const { manilaNow, manilaDate } = require('../utils/manilaTime');
const { canDisableRole, canEnableAccountStatus } = require('../utils/accountStatus');
const FacultyStatusEntry = require('../models/FacultyStatusEntry');
const { resolveFacultyStatus, validateEntry, dropBlockedSlots, BOOKING_BLOCKING } = require('../utils/facultyStatus');
const { windowFromNotice } = require('../utils/noticeWindow');
const ExcelJS = require('exceljs');
const multer = require('multer');
const { Readable } = require('node:stream');
const { MAX_ROWS, text, importFieldForHeader, validateImportRows } = require('../utils/bulkProvision');
const { groupStatusInputs, toLegacyStatus, publicNotices } = require('../utils/facultyStatusInputs');
const { endFromChoice } = require('../utils/statusDuration');

// Booking / cancellation time limits (appointment date + time are Manila time)
const { findConflict, conflictMessage } = require('../utils/duplicateRequest');
const { GROUP_CAP, canJoin, joinOffers, starterOf, seatsTaken } = require('../utils/groupRequest');
const { minutesUntil } = require('../utils/appointmentTime');
const { consultableFilter } = require('../utils/consultable');
const { hoursTotalError } = require('../utils/consultationHoursRule');
const { checkWeeklyLimit, limitMessage, weekBounds, COUNTED_STATUSES } = require('../utils/weeklyLimit');
const { BOOKING_LEAD_HOURS, CANCEL_CUTOFF_HOURS } = require('../utils/appointmentTime'); // 1 hour to book, 1 hour to cancel
const hoursUntil = (date, time) => (manilaDate(date, time).getTime() - Date.now()) / 36e5;
const appendActor = (req) => ({ actorId: req.user.userId, actorRole: req.user.role });

// ---- Access control helpers ------------------------------------------------
const ALL_ROLES = ['STUDENT', 'FACULTY', 'DEAN', 'ADMIN'];
const STAFF = ['ADMIN', 'DEAN'];
const isStaff = (req) => STAFF.includes(req.user.role);
// The logged-in user must BE the faculty/user named by the URL param (staff bypass optional)
const ownerOnly = (getId) => (req, res, next) =>
  String(getId(req)) === String(req.user.userId) ? next() : res.status(403).json({ error: 'Forbidden' });
const ownerOrStaff = (getId) => (req, res, next) =>
  isStaff(req) || String(getId(req)) === String(req.user.userId) ? next() : res.status(403).json({ error: 'Forbidden' });
const timeToMinutes = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

// =========================================================================
// === ROUTES ===
// =========================================================================

// Issues a fresh one-time email-verification token (only its hash is stored, valid 24h)
// and returns the link to put in the email. Any earlier link stops working.
async function issueVerificationLink(user) {
  const raw = crypto.randomBytes(32).toString('hex');
  user.verificationToken = crypto.createHash('sha256').update(raw).digest('hex');
  user.verificationTokenExpires = Date.now() + 24 * 60 * 60 * 1000;
  await user.save();
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
  return `${frontendUrl}/verify-email/${raw}`;
}

// (Self-registration was removed: accounts are created by Google sign-in in routes/auth.js.)

// 1. GET ROUTE: Fetch all faculty members for the dashboard
router.get('/status', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    // Disabled (RESTRICTED) / archived faculty are hidden from booking lists. Only the Admin still sees them (to re-enable).
    const facultyFilter = consultableFilter(); // every faculty member, plus a Dean who has switched consultations on
    if (req.user.role !== 'ADMIN') facultyFilter.accountStatus = { $nin: ['RESTRICTED', 'ARCHIVED'] };
    const facultyList = await User.find(facultyFilter)
      .select('name role gender programPosition program currentStatus currentLocation room statusNote flaggedDate flaggedReason weeklyRequestLimit')
      .sort({ name: 1 });

    // Status is worked out here on every request from the schedule, running consultations and
    // any manual status that has not expired. Nothing depends on the cron job or on the server being awake.
    const now = new Date();
    const clock = manilaNow(now);
    const nowMin = Number(clock.hhmm.slice(0, 2)) * 60 + Number(clock.hhmm.slice(3));
    const ids = facultyList.map(f => f._id);
    const [dated, entries, bookings] = await Promise.all([
      loadDatedSchedules(ids, { from: clock.dateStr, dayOfWeek: clock.dayOfWeek }),
      FacultyStatusEntry.find({ facultyId: { $in: ids }, endAt: { $gt: now } }).lean(),
      Appointment.find({ facultyId: { $in: ids }, date: clock.dateStr, status: 'APPROVED' }).select('facultyId time duration').lean(),
    ]);
    // Doc 4: the schedule tab in use today (resolveActiveSet) decides which rows count.
    const todays = ids.map(id => dated.get(String(id)).forDate(clock.dateStr));
    const classes = todays.flatMap(t => t.classes), official = todays.flatMap(t => t.official), added = todays.flatMap(t => t.added);
    const inputs = groupStatusInputs(ids, { classes, official, added, entries, bookings }, nowMin);

    const enriched = facultyList.map(f => {
      const obj = f.toObject();
      const r = resolveFacultyStatus(inputs.get(String(f._id)), now);
      obj.status = r.status;                 // new: IN_CLASS, IN_CONSULTATION, CONSULTATION_HOURS, VACANT, IN_MEETING, ON_BREAK, OUT_OF_OFFICE, ON_LEAVE
      obj.statusLabel = r.label;
      obj.statusSource = r.source;           // 'scheduled' or 'manual'
      obj.statusUntil = r.until;
      obj.statusReason = r.reason || '';
      obj.statusEntryId = r.entryId || null;
      obj.notices = publicNotices(inputs.get(String(f._id)).entries, now); // upcoming meetings / leave, for students and staff
      obj.currentStatus = toLegacyStatus(r.status); // old screens keep working until they use the fields above
      obj.currentLocation = r.location || obj.room || '';
      // Students never receive classroom locations (also stripped from the schedule endpoint)
      if (req.user.role === 'STUDENT') { delete obj.room; delete obj.currentLocation; }
      return obj;
    });

    res.json(enriched);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching faculty status' });
  }
});

// Doc 5: what already takes time on a date: approved consultations plus the times held by open offers (never this
// request's own). Returned as APPROVED-like rows for openWindow / isOverlapping.
async function takenOn(facultyId, date, excludeId) {
  const rows = await Appointment.find({
    facultyId, date, _id: { $ne: excludeId },
    $or: [{ status: 'APPROVED' }, { status: 'PENDING', 'offer.time': { $exists: true } }],
  }).lean();
  return withHeldOffers(rows).filter(a => a.status === 'APPROVED');
}
// The free time a pending request can be approved or offered in, on the schedule tab in use on its date (Doc 4).
async function approvalWindow(apt) {
  const dayOfWeek = dayOfWeekOf(apt.date); // from the date text itself, not the server's timezone
  const [onDate, taken] = await Promise.all([entriesOn(apt.facultyId, apt.date), takenOn(apt.facultyId, apt.date, apt._id)]);
  const dayClasses = onDate.classes.filter(c => Number(c.dayOfWeek) === dayOfWeek);
  const window = openWindow({ date: apt.date, time: apt.time, official: onDate.official, added: onDate.added, classes: dayClasses, appointments: taken, excludeId: apt._id });
  return { window, dayClasses, taken };
}
// The signed-in student's own request (older records without studentId are matched by name, as for cancelling).
async function ownRequest(req) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  const apt = await Appointment.findById(req.params.id);
  if (!apt) return null;
  if (apt.studentId) return String(apt.studentId) === String(req.user.userId) ? apt : null;
  const me = await User.findById(req.user.userId).select('name');
  return me && me.name === apt.studentName ? apt : null;
}
// Doc 5 F3 (owner decision A): after an approval, tell every other Pending request that overlaps that time, right away.
// Their requests stay Pending. Each one gets a History event (done by the system, with the approval that caused it).
// A failed notice is logged and never undoes the approval.
async function tellSameTime(approved) {
  try {
    const others = await Appointment.find({ facultyId: approved.facultyId, date: approved.date, status: 'PENDING', _id: { $ne: approved._id } }).lean();
    const notice = sameTimeNotice(approved);
    for (const p of requestsToTell(approved, others)) {
      await appendAppointmentHistory(p, 'APPOINTMENT_TIME_TAKEN_NOTICE', {
        actorRole: 'SYSTEM',
        details: { approvedAppointmentId: approved._id, approvedTime: approved.time, approvedDuration: Number(approved.duration) || 60 },
      });
      await notify(await resolveStudentId(p), { type: 'APPOINTMENT_UPDATE', ...notice, appointmentId: p._id });
    }
  } catch (error) {
    console.error('Same-time notice error:', error.message);
  }
}
const NO_OFFER = (apt) => (apt.status === 'PENDING' && hasOffer(apt) ? 'The time to answer this offer has passed.' : 'There is no offered time waiting for your answer.');

// PUT ROUTE: Approve or Reject an Appointment
router.put('/appointment/:id', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const { status } = req.body;
    // Reason given when a request is cancelled by the student or declined (rejected)
    const reason = String(req.body.reason || '').trim().slice(0, 300);
    
    // Replace with your actual Appointment model reference if imported differently
    let targetApt = await Appointment.findById(req.params.id);

    if (!targetApt) {
      return res.status(404).json({ error: 'Appointment not found.' });
    }

    // Who may change this appointment, and to what
    if ((req.user.role === 'FACULTY' || req.user.role === 'DEAN') && String(targetApt.facultyId) !== String(req.user.userId)) {
      return res.status(403).json({ error: 'Forbidden' }); // a Dean answers only requests made to him
    }
    if (req.user.role === 'STUDENT') {
      const me = await User.findById(req.user.userId).select('name');
      if (!me || me.name !== targetApt.studentName || status !== 'CANCELLED BY STUDENT') {
        return res.status(403).json({ error: 'Forbidden' });
      }
      // Students can only cancel a request that is still open (pending or approved)
      if (!['PENDING', 'APPROVED'].includes(targetApt.status)) {
        return res.status(400).json({ error: 'This consultation can no longer be cancelled.' });
      }
      // Pending or approved: cancelling needs 8+ hours before the appointment
      if (hoursUntil(targetApt.date, currentStart(targetApt)) < CANCEL_CUTOFF_HOURS) { // the offered start while an offer waits
        return res.status(400).json({ error: 'Requests and appointments can only be cancelled up to 1 hour before the scheduled time.' });
      }
    }
    // A request can be answered until its start time; after that the system rejects it automatically.
    if ((status === 'APPROVED' || status === 'REJECTED') && hoursUntil(targetApt.date, currentStart(targetApt)) <= 0) {
      return res.status(400).json({ error: 'The requested time has already started, so this request can no longer be answered.' });
    }
    if ((status === 'CANCELLED BY STUDENT' || status === 'REJECTED') && !reason) {
      return res.status(400).json({ error: 'Please select or enter a reason.' });
    }

    // THE INTERCEPTOR: Only run overlap logic if they are trying to APPROVE
    // Several students may ask for the same hour. Doc 5 (owner decisions F1/F2, Dec 8 2026): an approval keeps the
    // student's own start and length. When that time is taken, or the faculty member wants another start or length, the
    // time is OFFERED instead (POST /appointment/:id/offer) and the student accepts or declines it.
    const changes = {};   // time fields an approval may change; written together with the status below
    // A group member (up to 3 students share one session) is approved at the starter's time and length: the starter's
    // own approved appointment is not a clash for him.
    let groupStarter = null;
    if (status === 'APPROVED' && targetApt.groupId) {
      const others = await Appointment.find({ groupId: targetApt.groupId, _id: { $ne: targetApt._id } }).lean();
      groupStarter = starterOf(others);
      if (groupStarter && seatsTaken([...others, { status: 'APPROVED' }]) > GROUP_CAP) {
        return res.status(409).json({ error: 'This group already has the maximum number of students.' });
      }
      if (groupStarter) { changes.time = groupStarter.time; changes.duration = groupStarter.duration; }
    }
    if (status === 'APPROVED' && !groupStarter) {
      // While an offered time waits, the student answers it; the request is not approved by the faculty member.
      if (isOfferOpen(targetApt)) {
        return res.status(409).json({ error: 'A different time was offered and is waiting for the student\'s answer.', code: 'OFFER_WAITING' });
      }
      const { window, dayClasses, taken } = await approvalWindow(targetApt);
      const plan = planApproval({ window, apt: { time: targetApt.time, duration: targetApt.duration }, body: req.body });
      if (!plan.ok) return res.status(plan.status).json({ error: plan.error });
      if (needsOffer(plan)) {
        return res.status(400).json({ error: 'This is a different time or length from what the student asked for. Offer it to the student instead.', code: 'OFFER_REQUIRED' });
      }

      // Safety net: the plan already keeps clear of classes, approved appointments and held offers; check again before writing.
      if (isOverlapping(plan.time, [...dayClasses, ...taken], plan.duration)) {
        return res.status(409).json({ error: 'Double-Booking Prevented: This time block conflicts with an existing class or approved appointment.' });
      }
      changes.duration = plan.duration;
    }

    // If math clears (or if they are just rejecting/canceling), write it in ONE step that only succeeds while the
    // appointment still has the status we read above (so a student cancelling and the faculty approving at the same
    // moment cannot both win).
    const previousStatus = targetApt.status;
    const set = { ...changes, status };
    if (status === 'CANCELLED BY STUDENT' || status === 'REJECTED') set.cancelReason = reason;
    const saved = await transition(Appointment, targetApt._id, previousStatus, set);
    if (!saved) return res.status(409).json({ error: CHANGED_MESSAGE });
    targetApt = saved; // from here on, the saved version (new status, time and duration) is used

    if (status !== previousStatus) {
      await appendAppointmentHistory(targetApt, 'APPOINTMENT_STATUS_CHANGED', {
        ...appendActor(req), details: { fromStatus: previousStatus, toStatus: status },
      });
      const when = `${fmtDate(targetApt.date)} at ${fmtTime(targetApt.time)}`;
      if (req.user.role === 'STUDENT') {
        await notify(targetApt.facultyId, {
          type: 'APPOINTMENT_UPDATE',
          title: 'Consultation cancelled by student',
          message: `${targetApt.studentName} cancelled the consultation on ${when}. Reason: ${reason}`,
          appointmentId: targetApt._id,
        });
      } else {
        const faculty = await User.findById(targetApt.facultyId).select('name');
        const verb = status === 'APPROVED' ? 'approved' : status === 'REJECTED' ? 'declined' : `updated to ${status}`;
        await notify(await resolveStudentId(targetApt), {
          type: 'APPOINTMENT_UPDATE',
          title: `Consultation ${verb}`,
          message: `Your request with ${faculty ? faculty.name : 'your instructor'} on ${when} was ${verb}.${status === 'REJECTED' && reason ? ` Reason: ${reason}` : ''}`,
          appointmentId: targetApt._id,
        });
      }
      // Doc 5 F3: the others who asked for this time hear right away. A student joining an approved group takes a time
      // that was already taken (and announced) when the group's first student was approved, so nobody is told again.
      if (status === 'APPROVED' && !groupStarter) await tellSameTime(targetApt);
    }

    res.json(targetApt);

  } catch (error) {
    console.error('Appointment Collision Check Error:', error);
    res.status(500).json({ error: 'Server error processing appointment interval math.' });
  }
});

// ---- Doc 5: offering a different time (owner decisions Q1 B, Q2 A, F1, F2, Dec 8 2026) ----------------------------
// The faculty member offers a start or length different from the request. The request stays PENDING, the offered time
// is held for the student, and the student accepts or declines it until 1 hour before the offered start (after that the
// expiry job closes it: jobs/pendingExpiry.js). Rules and wording: utils/offers.js.
//   body: { time?, duration? }   (at least one must differ from the request)
router.post('/appointment/:id/offer', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Appointment not found.' });
    const apt = await Appointment.findOne({ _id: req.params.id, facultyId: req.user.userId }); // a Dean answers only requests made to him
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    if (apt.status !== 'PENDING') return res.status(400).json({ error: 'Only a request that is waiting for your answer can be offered another time.' });
    if (isOfferOpen(apt)) return res.status(409).json({ error: 'A different time was already offered and is waiting for the student\'s answer.', code: 'OFFER_WAITING' });
    if (hoursUntil(apt.date, apt.time) <= 0) return res.status(400).json({ error: 'The requested time has already started, so this request can no longer be answered.' });
    if (apt.groupId && starterOf(await Appointment.find({ groupId: apt.groupId, _id: { $ne: apt._id } }).lean())) {
      return res.status(400).json({ error: 'This student is joining an approved group consultation, so the time comes from that consultation.' });
    }

    const { window } = await approvalWindow(apt);
    const plan = planOffer({ window, apt: { date: apt.date, time: apt.time, duration: apt.duration }, body: req.body || {} });
    if (!plan.ok) return res.status(plan.status).json({ error: plan.error });

    const offer = { time: plan.time, duration: plan.duration, offeredAt: new Date(), expiresAt: plan.expiresAt, by: req.user.userId };
    // Same rule as the recheck after every change: an offered time may not be inside a meeting or leave you posted.
    if (await offerProblemFor({ ...apt.toObject(), offer }) === 'NOTICE') {
      return res.status(400).json({ error: 'That time is inside a meeting or leave you posted. Choose another time.' });
    }
    // Written only while the request is still PENDING with no open offer (the student may cancel at the same moment).
    const saved = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'PENDING', $or: [{ 'offer.time': { $exists: false } }, { 'offer.expiresAt': { $lte: new Date() } }] },
      { $set: { offer } }, { new: true },
    );
    if (!saved) return res.status(409).json({ error: CHANGED_MESSAGE });
    // Two offers (or an offer and an approval) for the same time at the same moment can both pass the check above:
    // check again now that this one is saved, and take it back if it clashes.
    if (isOverlapping(plan.time, await takenOn(apt.facultyId, apt.date, apt._id), plan.duration)) {
      await Appointment.updateOne({ _id: apt._id, 'offer.offeredAt': offer.offeredAt }, { $unset: { offer: 1 } });
      return res.status(409).json({ error: 'That time was just given to another student. Choose another time.' });
    }

    await appendAppointmentHistory(saved, 'APPOINTMENT_TIME_OFFERED', {
      ...appendActor(req),
      details: { offeredTime: offer.time, offeredDuration: offer.duration, requestedTime: apt.time, requestedDuration: Number(apt.duration) || 60, expiresAt: offer.expiresAt },
    });
    const faculty = await User.findById(req.user.userId).select('name');
    await notify(await resolveStudentId(saved), {
      type: 'APPOINTMENT_UPDATE', ...offerNotice({ facultyName: faculty && faculty.name, apt, offer }), appointmentId: saved._id,
    });
    res.json(saved);
  } catch (error) {
    console.error('Offer error:', error.message);
    res.status(500).json({ error: 'Server error offering a different time.' });
  }
});

// The student accepts the offered time: the request is approved at that start and length. The start and length the
// student first asked for are kept (requestedTime / requestedDuration) so the details can show both.
router.post('/appointment/:id/offer/accept', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownRequest(req);
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    if (!isOfferOpen(apt)) return res.status(400).json({ error: NO_OFFER(apt) });

    // The student may not end up in two consultations at once (a request with another professor at that time).
    // (Older records have no studentId; without it the query would match everyone, so they skip this check.)
    const mine = apt.studentId
      ? await Appointment.find({ studentId: apt.studentId, status: { $in: ['PENDING', 'APPROVED'] }, _id: { $ne: apt._id } }).select('facultyId date time duration reason status')
      : [];
    const clash = findConflict(mine, { facultyId: apt.facultyId, date: apt.date, time: apt.offer.time, duration: apt.offer.duration, reason: '' });
    if (clash && clash.code === 'SAME_TIME') return res.status(409).json({ error: conflictMessage(clash), code: clash.code });

    // The offered time is held, but a change since (a class, consultation hours, a posted meeting or leave, another
    // schedule) may have taken it. Every such change withdraws the offer at once; this is the last check before
    // approving. Same check and notices as utils/offerRecheck.js.
    const problem = await offerProblemFor(apt);
    if (problem) {
      await withdrawOffer(apt, problem, { actorRole: 'SYSTEM' });
      return res.status(409).json({ error: 'The offered time is no longer free, so the offer was withdrawn. The faculty member may offer you another time or reject the request.' });
    }

    const set = { status: 'APPROVED', time: apt.offer.time, duration: Number(apt.offer.duration) || 60 };
    if (apt.offer.time !== apt.time) set.requestedTime = apt.time;
    if (set.duration !== (Number(apt.duration) || 60)) set.requestedDuration = Number(apt.duration) || 60;
    const saved = await transition(Appointment, apt._id, 'PENDING', set, { 'offer.expiresAt': { $gt: new Date() } });
    if (!saved) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(saved, 'APPOINTMENT_STATUS_CHANGED', { ...appendActor(req), details: { fromStatus: 'PENDING', toStatus: 'APPROVED', offerAccepted: true } });
    await notify(saved.facultyId, { type: 'APPOINTMENT_UPDATE', ...acceptedNotice(apt), appointmentId: saved._id });
    await tellSameTime(saved); // Doc 5 F3: an accepted offer is an approval too
    res.json(saved);
  } catch (error) {
    console.error('Accept offer error:', error.message);
    res.status(500).json({ error: 'Server error accepting the offered time.' });
  }
});

// The student declines the offered time: the request closes as OFFER DECLINED (counted against neither side).
router.post('/appointment/:id/offer/decline', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownRequest(req);
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    if (!isOfferOpen(apt)) return res.status(400).json({ error: NO_OFFER(apt) });
    const saved = await transition(Appointment, apt._id, 'PENDING', { status: OFFER_STATUS, cancelReason: declineReason(apt) }, { 'offer.expiresAt': { $gt: new Date() } });
    if (!saved) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(saved, 'APPOINTMENT_STATUS_CHANGED', { ...appendActor(req), details: { fromStatus: 'PENDING', toStatus: OFFER_STATUS } });
    await notify(saved.facultyId, { type: 'APPOINTMENT_UPDATE', ...declinedNotice(apt), appointmentId: saved._id });
    res.json(saved);
  } catch (error) {
    console.error('Decline offer error:', error.message);
    res.status(500).json({ error: 'Server error declining the offered time.' });
  }
});

// 3. GET ROUTE: Fetch schedule for a specific faculty member
router.get('/my-schedule/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const date = readDate(req);
    if (!date) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    // Doc 4: the classes of the schedule tab in use in the week of ?date= (default today).
    // Students never receive classroom locations
    const rows = (await weekPatternOn(req.params.facultyId, date)).classes
      .map(c => (req.user.role === 'STUDENT' ? (({ room, ...rest }) => rest)(c) : c))
      .sort(byDayTime);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching schedule.' });
  }
});

// Accepted and completed consultations of one faculty member between ?from= and ?to= (YYYY-MM-DD, inclusive), for the
// schedule calendar. Pending requests are not included, and no student names are sent (see utils/scheduleBookings.js).
router.get('/schedule-bookings/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const range = parseRange(req.query.from, req.query.to);
    if (range.error) return res.status(400).json({ error: range.error });
    if (!mongoose.isValidObjectId(req.params.facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const rows = await Appointment.find({
      facultyId: req.params.facultyId, status: { $in: SHOWN }, date: { $gte: range.from, $lte: range.to },
    }).select('date time duration status').lean();
    res.json(toBookingBlocks(rows));
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching bookings.' });
  }
});

// 4. Class blocks (Admin / Dean): add, move or delete a class on the 30-minute class grid.
// Every write is checked by utils/classBlock.js (30-minute times, no overlap with another class, no clash with an
// approved consultation). The faculty member gets one mailbox notice per change, but not while the account has
// never been signed in to (a new account is still being set up).
// Doc 4: a class belongs to a schedule tab (see writeTab below). Only classes of the same tab can overlap it, and only
// approved consultations on dates when that tab is in use (resolveActiveSet) block it. The Doc 1 semester and week set
// tags are still checked and stored for the Doc 1-3 editor until Doc 4 step 3.
//   opts: { row (the class being edited) | requestedSetId (body.scheduleSetId for a new class), semesterKey, savedWeekSet }
// Returns { ok, value, setId } or { ok: false, status?, error }.
async function classBlockCheck(facultyId, raw, { row = null, requestedSetId = null, semesterKey = null, savedWeekSet = null } = {}) {
  const weekSet = raw && raw.weekSet ? raw.weekSet : 'ALL';
  if (!WEEK_SETS.includes(weekSet)) return { ok: false, error: 'Choose Every week, Set A or Set B.' };
  const mode = await semesterModeOf(facultyId, semesterKey);
  if (weekSet !== 'ALL' && !mode.alternation && weekSet !== savedWeekSet) return { ok: false, error: 'Turn on Set A / Set B for this semester first.' };
  // Doc 3 Q6: with Set A / Set B off, the kept set applies every week and the other set is on standby.
  const live = effectiveSet({ weekSet }, mode);
  if (live === null) return { ok: false, error: `This class is on standby (Set ${weekSet}). Turn on Set A / Set B to change it.` };
  const [schedule, approved] = await Promise.all([
    loadDatedSchedule(facultyId),
    Appointment.find({ facultyId, status: 'APPROVED', date: { $gte: manilaNow().dateStr } }).select('date time duration').lean(),
  ]);
  const setId = await writeTab(schedule, facultyId, requestedSetId, row);
  if (setId === null) return { ok: false, error: 'Choose one of your schedules.' };
  const siblings = schedule.forSet(setId).classes.filter(c => !row || String(c._id) !== String(row._id));
  const check = validateClassBlock(raw, siblings, onDatesUsingTab(approved, schedule, setId));
  return check.ok ? { ok: true, value: { ...check.value, weekSet }, setId } : check;
}
// Doc 4: the tab a single-entry write goes to. An existing row stays in its own tab; a new row goes to
// body.scheduleSetId when that is one of the person's tabs, else to the tab in use today. '' while the person has no
// tabs yet (all their rows are one schedule). null: the requested tab is not one of theirs.
async function writeTab(schedule, facultyId, requested, row = null) {
  if (row) return schedule.setOfRow(row);
  if (requested !== undefined && requested !== null && requested !== '') {
    const mine = mongoose.isValidObjectId(requested) && await ScheduleSet.exists({ _id: requested, facultyId, deleted: false });
    return mine ? String(requested) : null;
  }
  return schedule.weekFor(manilaNow().dateStr).setId;
}
const withTab = (setId) => (setId ? { scheduleSetId: setId } : {});
// { alternation, keepSet } of a semester (keepSet: the set kept active while Set A / Set B is off, Doc 3 Q6).
async function semesterModeOf(facultyId, semesterKey) {
  if (!semesterKey) return { alternation: false, keepSet: null };
  const row = await FacultySemester.findOne({ facultyId, semesterKey }).select('alternation keepSet').lean();
  const alternation = Boolean(row && row.alternation);
  return { alternation, keepSet: !alternation && row && (row.keepSet === 'A' || row.keepSet === 'B') ? row.keepSet : null };
}
// "This week only" added hours (Doc 3 Q2) may be set from today to the Sunday of this week (Manila).
function thisWeekWindow(today = manilaNow().dateStr) {
  return { from: today, to: addDays(today, (7 - dayOfWeekOf(today)) % 7) };
}
// The semester a single-entry write goes to: body.semesterKey when given (this semester or the next two), else the one shown today.
async function semesterForWrite(facultyId, requested) {
  const current = await editableSemesterFor(facultyId);
  if (requested === undefined || requested === null || requested === '') return { ok: true, ...current };
  if (current.legacy) return { ok: false, status: 409, error: 'Semester schedules are not set up yet. Ask the administrator to run the semester migration first.' };
  if (!isEditableKey(requested, current.semesterKey)) return { ok: false, status: 400, error: 'Choose the current semester or one of the next two.' };
  return { ok: true, semesterKey: requested, legacy: false };
}
const withSemester = (semesterKey) => (semesterKey ? { semesterKey } : {});
const hasSignedIn = (u) => Boolean(u && (u.googleSub || u.privacyAcceptedAt));
const classLine = (b) => `${b.subject} in ${b.room}, ${DAY_LABELS[b.dayOfWeek]} ${fmtTime(b.startTime)} - ${fmtTime(b.endTime)}`;
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Class schedule edits: Admin and Dean may edit anyone's; a Faculty member may edit only their own.
const SCHEDULE_EDITORS = [...STAFF, 'FACULTY'];
const ownScheduleOnly = (req, facultyId) => req.user.role !== 'FACULTY' || String(facultyId) === String(req.user.userId);
const actorIsOwner = (req, facultyId) => req.user.role === 'FACULTY' && String(facultyId) === String(req.user.userId);

router.post('/schedule/add', requireAuth(SCHEDULE_EDITORS), async (req, res) => {
  try {
    const facultyId = req.user.role === 'FACULTY' ? req.user.userId : req.body.facultyId;
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Choose an instructor.' });
    // A Dean who teaches has his own classes too (Doc 1: deans acting as faculty).
    const faculty = await User.findOne({ _id: facultyId, role: { $in: ['FACULTY', 'DEAN'] } }).select('googleSub privacyAcceptedAt');
    if (!faculty) return res.status(404).json({ error: 'Faculty member not found.' });
    const sem = await semesterForWrite(faculty._id, req.body && req.body.semesterKey);
    if (!sem.ok) return res.status(sem.status).json({ error: sem.error });

    const check = await classBlockCheck(faculty._id, req.body, { semesterKey: sem.semesterKey, requestedSetId: req.body && req.body.scheduleSetId });
    if (!check.ok) return res.status(400).json({ error: check.error });

    const before = await pendingCovered(faculty._id); // Doc 5 F6: a class may cover a Pending request; those students are told
    const created = await Schedule.create({ facultyId: faculty._id, ...check.value, ...withSemester(sem.semesterKey), ...withTab(check.setId) });
    await touchSemester(faculty._id, sem.semesterKey);
    await appendHistoryEvent({
      userId: faculty._id, eventType: 'CLASS_SCHEDULE_ADDED', ...appendActor(req),
      details: { dayOfWeek: created.dayOfWeek, startTime: created.startTime, endTime: created.endTime, subject: created.subject, room: created.room },
    });
    if (hasSignedIn(faculty) && !actorIsOwner(req, faculty._id)) {
      await notify(faculty._id, { type: 'SCHEDULE_ASSIGNED', title: 'New class added to your schedule', message: `${classLine(check.value)}.`, page: 'schedule' });
    }
    const covered = await tellCovered(faculty._id, before, appendActor(req));
    await recheckOffers(faculty._id, appendActor(req)); // an offered time this class now covers is withdrawn
    res.json({ message: 'Schedule assigned successfully!', schedule: created, ...covered });
  } catch (error) {
    res.status(500).json({ error: 'Server error assigning schedule.' });
  }
});

router.put('/schedule/:id', requireAuth(SCHEDULE_EDITORS), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Class not found.' });
    const block = await Schedule.findById(req.params.id);
    if (!block) return res.status(404).json({ error: 'Class not found.' });
    if (!ownScheduleOnly(req, block.facultyId)) return res.status(403).json({ error: 'You can only change your own class schedule.' });

    const raw = { ...req.body, weekSet: req.body && req.body.weekSet ? req.body.weekSet : (block.weekSet || 'ALL') };
    const check = await classBlockCheck(block.facultyId, raw, { row: block, semesterKey: block.semesterKey || null, savedWeekSet: block.weekSet || 'ALL' });
    if (!check.ok) return res.status(400).json({ error: check.error });

    const before = classLine(block);
    const beforeSnapshot = block.toObject();
    const pendingBefore = await pendingCovered(block.facultyId); // Doc 5 F6
    Object.assign(block, check.value); // the instructor, the semester and the schedule tab never change here
    await block.save();
    await touchSemester(block.facultyId, block.semesterKey);
    await appendHistoryEvent({
      userId: block.facultyId, eventType: 'CLASS_SCHEDULE_UPDATED', ...appendActor(req),
      details: {
        before: { dayOfWeek: beforeSnapshot.dayOfWeek, startTime: beforeSnapshot.startTime, endTime: beforeSnapshot.endTime, subject: beforeSnapshot.subject, room: beforeSnapshot.room },
        after: { dayOfWeek: block.dayOfWeek, startTime: block.startTime, endTime: block.endTime, subject: block.subject, room: block.room },
      },
    });
    const faculty = await User.findById(block.facultyId).select('googleSub privacyAcceptedAt');
    if (hasSignedIn(faculty) && !actorIsOwner(req, block.facultyId)) {
      await notify(block.facultyId, { type: 'SCHEDULE_CHANGED', title: 'A class in your schedule was changed', message: `${before} is now ${classLine(check.value)}.`, page: 'schedule' });
    }
    const covered = await tellCovered(block.facultyId, pendingBefore, appendActor(req));
    await recheckOffers(block.facultyId, appendActor(req)); // also the drag edits of the class grid
    res.json({ message: 'Class updated.', schedule: block, ...covered });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating the class.' });
  }
});

router.delete('/schedule/:id', requireAuth(SCHEDULE_EDITORS), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Class not found.' });
    const existing = await Schedule.findById(req.params.id).select('facultyId');
    if (!existing) return res.status(404).json({ error: 'Class not found.' });
    if (!ownScheduleOnly(req, existing.facultyId)) return res.status(403).json({ error: 'You can only change your own class schedule.' });
    const block = await Schedule.findByIdAndDelete(req.params.id);
    if (!block) return res.status(404).json({ error: 'Class not found.' });
    await touchSemester(block.facultyId, block.semesterKey);
    await appendHistoryEvent({
      userId: block.facultyId, eventType: 'CLASS_SCHEDULE_REMOVED', ...appendActor(req),
      details: { dayOfWeek: block.dayOfWeek, startTime: block.startTime, endTime: block.endTime, subject: block.subject, room: block.room },
    });
    const faculty = await User.findById(block.facultyId).select('googleSub privacyAcceptedAt');
    if (hasSignedIn(faculty) && !actorIsOwner(req, block.facultyId)) {
      await notify(block.facultyId, { type: 'SCHEDULE_CHANGED', title: 'A class was removed from your schedule', message: `${classLine(block)} was removed.`, page: 'schedule' });
    }
    res.json({ message: 'Class removed.' });
  } catch (error) {
    res.status(500).json({ error: 'Server error removing the class.' });
  }
});

// ---- Doc 1: semester schedules (Set A / Set B) ---------------------------------------------------------------
// ?date= (or ?weekStart=) picks the day a read is for; default today (Manila). Invalid -> null.
function readDate(req) {
  const d = req.query.date || req.query.weekStart || manilaNow().dateStr;
  return isValidDateString(d) ? d : null;
}
const byDayTime = (a, b) => (Number(a.dayOfWeek) - Number(b.dayOfWeek)) || String(a.startTime).localeCompare(String(b.startTime));
// One semester's whole schedule for the editor and the read views.
//   ?semesterKey=2026-2027-S2   that semester (for preparing the next one), or
//   ?date=YYYY-MM-DD            the semester in effect on that date (default today), with that date's Set A / Set B week.
router.get('/semester-schedule/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const { facultyId } = req.params;
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const date = readDate(req);
    if (!date) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    if (req.query.semesterKey && !isSemesterKey(req.query.semesterKey)) return res.status(400).json({ error: 'Unknown semester.' });
    const terms = await loadTerms();
    const dated = await loadSemesterSchedule(facultyId, { from: date, terms }); // Doc 1 editor (until Doc 4 step 3)
    const week = dated.weekFor(date);
    const semesterKey = req.query.semesterKey || week.semesterKey;
    const editor = await editorSemesters(facultyId, manilaNow().dateStr, terms); // Doc 2: the semesters the editor offers
    // Rows from before the migration belong to the current semester (they move there on the first save).
    const rows = semesterKey === week.semesterKey ? dated.forSemester(semesterKey)
      : (editor.legacy && semesterKey === editor.currentKey ? dated.forSemester(null) : await loadSemesterEntries(facultyId, semesterKey));
    const meta = semesterKey ? await FacultySemester.findOne({ facultyId, semesterKey }).select('alternation keepSet version carriedFrom reviewNotifiedAt reviewedAt').lean() : null;
    const today = manilaNow().dateStr;
    if (String(req.user.userId) === String(facultyId)) await notifyEndedAddedHours(facultyId); // Doc 3 Q7, checked lazily too
    const student = req.user.role === 'STUDENT';
    const strip = (list) => list.map(({ facultyId: _f, __v, ...r }) => (student ? (({ room, ...rest }) => rest)(r) : r)).sort(byDayTime);
    res.json({
      semesterKey, legacy: !semesterKey, semester: semesterKey ? semesterInfo(semesterKey, terms) : null, week,
      currentKey: editor.currentKey, nextKey: editor.nextKey,
      alternation: Boolean(meta && meta.alternation), keepSet: meta && !meta.alternation ? meta.keepSet || null : null, version: meta ? meta.version : 0,
      carriedFrom: meta ? meta.carriedFrom : null, needsReview: Boolean(meta && meta.carriedFrom && !meta.reviewedAt),
      // Doc 3 Q2: dates allowed for new "This week only" hours (only in the current semester), and finished ones left out.
      oneTimeWindow: semesterKey === editor.currentKey ? thisWeekWindow(today) : null,
      classes: strip(rows.classes), official: strip(rows.official),
      added: strip(rows.added.filter(h => !isExpired(h, today)).map(h => ({ ...h, repeat: h.repeat !== false, date: h.date || null }))),
    });
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching the semester schedule.' });
  }
});

// Batch save (Doc 1 section 8, Doc 2): every pending change of the editor in ONE request, all or nothing, across the
// semesters being edited (the current one and the next).
// Body: { facultyId (Admin / Dean only), semesters: [{ semesterKey, baseVersion, alternation?, ops: [{ op, type, id?, tempId?, data }] }] }
//   (the one-semester form { semesterKey?, baseVersion, alternation?, ops } is accepted too)
//   409 { code: 'STALE', semesterKey, liveVersion }  a semester changed since the editor loaded it
//   422 { errors: [{ semesterKey, opIndex, id?, tempId?, field?, message }] }  nothing was saved
//   200 { semesters: [{ semesterKey, version, alternation, idMap: { tempId: id }, entries, counts }] }
// Permissions: classes as the single-entry routes (Admin / Dean anyone's, Faculty their own); consultation and added
// hours only by the faculty member themselves (as before). A faculty member whose rows predate the semester migration
// has them moved into the current semester first (the same step as scripts/migrateScheduleSemesters.js).
router.post('/schedule/batch', requireAuth(SCHEDULE_EDITORS), async (req, res) => {
  try {
    const body = req.body || {};
    const facultyId = req.user.role === 'FACULTY' ? req.user.userId : body.facultyId;
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Choose an instructor.' });
    const owner = await User.findOne({ _id: facultyId, role: { $in: ['FACULTY', 'DEAN'] } }).select('role googleSub privacyAcceptedAt');
    if (!owner) return res.status(404).json({ error: 'Faculty member not found.' });
    const isOwner = String(owner._id) === String(req.user.userId);

    const requested = Array.isArray(body.semesters) ? body.semesters : [{ semesterKey: body.semesterKey, baseVersion: body.baseVersion, alternation: body.alternation, ops: body.ops }];
    if (!requested.length || requested.length > 3) return res.status(400).json({ error: 'Nothing to save.' });

    let current = await editorSemesters(owner._id);
    const parts = [];
    for (const r of requested) {
      const semesterKey = (r && r.semesterKey) || current.currentKey;
      if (!isEditableKey(semesterKey, current.currentKey)) return res.status(400).json({ error: 'Choose the current semester or one of the next two.' });
      if (parts.some(p => p.semesterKey === semesterKey)) return res.status(400).json({ error: 'Each semester can appear only once in a save.' });
      if (r.alternation !== undefined && typeof r.alternation !== 'boolean') return res.status(400).json({ error: 'Set A / Set B must be on or off.' });
      if (r.keepSet !== undefined && ![null, 'A', 'B'].includes(r.keepSet)) return res.status(400).json({ error: 'Choose Set A or Set B to keep active.' });
      const baseVersion = Number(r.baseVersion);
      if (!Number.isInteger(baseVersion) || baseVersion < 0) return res.status(400).json({ error: 'Reload the schedule before saving.' });
      parts.push({ semesterKey, baseVersion, requestedAlternation: r.alternation, requestedKeepSet: r.keepSet, ops: r.ops });
    }
    if (current.legacy) {
      await adoptLegacyRows(owner._id, current.currentKey);
      current = await editorSemesters(owner._id);
    }

    const stale = (semesterKey, v) => res.status(409).json({ code: 'STALE', semesterKey, liveVersion: v, error: 'This schedule was changed somewhere else (another tab, an import or the carry-over). Reload it and make your changes again.' });
    const upcoming = await Appointment.find({ facultyId: owner._id, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: manilaNow().dateStr } }).select('date time duration status').lean();
    const errors = [];
    for (const p of parts) {
      p.semRow = await FacultySemester.findOne({ facultyId: owner._id, semesterKey: p.semesterKey }).lean();
      p.liveVersion = p.semRow ? p.semRow.version : 0;
      if (p.liveVersion !== p.baseVersion) return stale(p.semesterKey, p.liveVersion);
      p.alternationBefore = Boolean(p.semRow && p.semRow.alternation);
      p.keepSetBefore = p.semRow && !p.alternationBefore ? p.semRow.keepSet || null : null;
      p.alternation = typeof p.requestedAlternation === 'boolean' ? p.requestedAlternation : p.alternationBefore;
      const [entries, inScope] = await Promise.all([
        loadSemesterEntries(owner._id, p.semesterKey),
        appointmentsInSemester(owner._id, p.semesterKey, p.alternation, upcoming),
      ]);
      p.plan = planBatch(entries, p.ops, {
        role: owner.role, alternationBefore: p.alternationBefore, alternation: p.alternation,
        keepSetBefore: p.keepSetBefore, keepSet: p.requestedKeepSet,
        today: manilaNow().dateStr, oneTimeWindow: p.semesterKey === current.currentKey ? thisWeekWindow() : null,
        editableTypes: isOwner ? ['class', 'consultation', 'added'] : ['class'],
        approved: inScope.filter(a => a.status === 'APPROVED'), pending: inScope.filter(a => a.status === 'PENDING'),
        newId: () => new mongoose.Types.ObjectId().toString(),
      });
      if (!p.plan.ok) errors.push(...p.plan.errors.map(e => ({ semesterKey: p.semesterKey, ...e })));
    }
    if (errors.length) return res.status(422).json({ error: 'Nothing was saved. Fix the marked changes and try again.', errors });

    // Claim every version first: of two saves made from the same version, only one gets past this point.
    const reviewed = isOwner ? { reviewedAt: new Date() } : {};
    const claimed = [];
    const releaseClaims = () => Promise.all(claimed.map(p => FacultySemester.updateOne({ _id: p.claimed._id }, { $set: { alternation: p.alternationBefore, keepSet: p.keepSetBefore } }).catch(() => {})));
    for (const p of parts) {
      p.claimed = p.semRow
        ? await FacultySemester.findOneAndUpdate({ _id: p.semRow._id, version: p.liveVersion }, { $inc: { version: 1 }, $set: { alternation: p.alternation, keepSet: p.plan.keepSet, ...reviewed } }, { new: true }).lean()
        : await FacultySemester.create({ facultyId: owner._id, semesterKey: p.semesterKey, alternation: p.alternation, keepSet: p.plan.keepSet, version: 1, ...reviewed })
          .then(d => d.toObject()).catch(e => { if (e && e.code === 11000) return null; throw e; });
      if (!p.claimed) {
        await releaseClaims();
        const now = await FacultySemester.findOne({ facultyId: owner._id, semesterKey: p.semesterKey }).select('version').lean();
        return stale(p.semesterKey, now ? now.version : 0);
      }
      claimed.push(p);
    }

    const pendingBefore = await pendingCovered(owner._id); // Doc 5 F6
    const applied = [];
    try {
      for (const p of parts) {
        await applyWrites(batchStore(owner._id, p.semesterKey), p.plan.writes);
        applied.push(p);
      }
    } catch (e) {
      for (const p of applied.reverse()) {
        await applyWrites(batchStore(owner._id, p.semesterKey), invertWrites(p.plan.writes)).catch(err => console.error('Schedule batch undo failed:', err.message));
      }
      await releaseClaims();
      console.error('Schedule batch save failed:', e.cause ? e.cause.message : e.message);
      return res.status(500).json({ error: 'Could not save the schedule. Nothing was changed.' });
    }

    const out = [];
    for (const p of parts) {
      const counts = { created: p.plan.writes.create.length, updated: p.plan.writes.update.length, removed: p.plan.writes.delete.length };
      const alternationChanged = p.alternation !== p.alternationBefore || p.plan.keepSet !== p.keepSetBefore;
      if (counts.created + counts.updated + counts.removed > 0 || alternationChanged) {
        await appendHistoryEvent({
          userId: owner._id, eventType: 'SCHEDULE_BATCH_SAVED', ...appendActor(req),
          details: { semesterKey: p.semesterKey, ...counts, alternation: p.alternation, keepSet: p.plan.keepSet, alternationChanged },
        });
        if (hasSignedIn(owner) && !isOwner) {
          await notify(owner._id, { type: 'SCHEDULE_CHANGED', title: 'Your class schedule was changed', message: `${counts.created} added, ${counts.updated} changed, ${counts.removed} removed for ${p.semesterKey}.`, page: 'schedule' });
        }
      }
      out.push({ semesterKey: p.semesterKey, version: p.claimed.version, alternation: p.alternation, keepSet: p.plan.keepSet, idMap: p.plan.idMap, entries: p.plan.result, counts });
    }
    const covered = await tellCovered(owner._id, pendingBefore, { ...appendActor(req), many: true });
    await recheckOffers(owner._id, appendActor(req));
    res.json({ message: 'Schedule saved.', semesters: out, ...out[0], ...covered });
  } catch (error) {
    console.error('Schedule batch save error:', error.message);
    res.status(500).json({ error: 'Server error saving the schedule. Nothing was changed.' });
  }
});

// 5. POST ROUTE: Admin adds a new faculty member (QR Generation)
router.post('/add', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const { name, email: rawEmail, role: rawRole, gender, program, year, section, schoolId, facultyId, programPosition, employmentType } = req.body || {};
    const cleanName = normalizePersonName(name);
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    const role = typeof rawRole === 'string' ? rawRole.trim().toUpperCase() : '';

    if (cleanName.length < 2 || cleanName.length > 100) return res.status(400).json({ error: 'Full name must be 2 to 100 characters.' });
    if (!EMAIL_REGEX.test(email)) return res.status(400).json({ error: 'Please enter a valid school email address.' });
    const allowedDomains = parseList(process.env.ALLOWED_EMAIL_DOMAIN);
    const domain = email.split('@')[1];
    if (!allowedDomains.length || !allowedDomains.includes(domain)) return res.status(400).json({ error: 'Please use a valid school email address.' });
    if (!['STUDENT', 'FACULTY', 'DEAN'].includes(role)) return res.status(400).json({ error: 'Choose Student, Faculty or Dean.' });
    if (!['Male', 'Female'].includes(gender)) return res.status(400).json({ error: 'Choose Male or Female.' });
    if (await User.findOne({ email }).select('_id')) return res.status(409).json({ error: 'An account already uses this email.' });

    const account = {
      name: cleanName,
      email,
      role,
      accountStatus: 'ACTIVE',
      isVerified: false,
      onboardingComplete: false,
      currentStatus: 'OUT_OF_OFFICE',
    };
    if (gender) account.gender = gender;

    if (role === 'STUDENT') {
      if (!isValidCohort(program, year, section)) return res.status(400).json({ error: 'Choose a valid program, year and section.' });
      const idCheck = validateId(schoolId, 'STUDENT');
      if (!idCheck.ok) return res.status(400).json({ error: idCheck.error });
      if (await User.findOne({ schoolId: idCheck.id }).select('_id')) return res.status(409).json({ error: 'That School ID is already registered to another account.' });
      account.schoolId = idCheck.id;
      account.noIdYet = false;
      account.programPosition = cohortLabel(program, year, section);
    } else {
      if (!isApprovedFacultyPosition(programPosition)) return res.status(400).json({ error: 'Please select an approved faculty or Dean position.' });
      const idCheck = validateId(facultyId, 'EMPLOYEE');
      if (!idCheck.ok) return res.status(400).json({ error: idCheck.error });
      if (await User.findOne({ facultyId: idCheck.id }).select('_id')) return res.status(409).json({ error: 'That Employee ID is already registered to another account.' });
      account.facultyId = idCheck.id;
      account.noIdYet = false;
      account.programPosition = String(programPosition).trim();
      const headProgram = programOfPosition(account.programPosition);
      if (employmentType && !isEmploymentType(employmentType)) return res.status(400).json({ error: 'Choose Full-time or Part-time.' });
      if (employmentType) account.employmentType = employmentType;
      if (headProgram) account.program = headProgram;
      else if (program) {
        if (!isProgram(program)) return res.status(400).json({ error: 'Program must be BS INFO, BS COMSCI or BLIS.' });
        account.program = program.trim();
      }
    }

    const newUser = await User.create(account);
    await appendHistoryEvent({
      userId: newUser._id, eventType: 'ACCOUNT_PROVISIONED', ...appendActor(req),
      details: { source: 'ADMIN', role: newUser.role },
    });
    if (newUser.activatedAt) {
      await appendHistoryEvent({
        userId: newUser._id, eventType: 'ACCOUNT_ACTIVATED', actorId: req.user.userId, actorRole: req.user.role,
        details: { activatedAt: newUser.activatedAt },
      });
    }
    res.json({ message: 'Account provisioned successfully', facultyName: newUser.name, userId: newUser._id, role: newUser.role });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account with that email or ID already exists.' });
    console.error('Provisioning error:', error.message);
    res.status(500).json({ error: 'Error provisioning account' });
  }
});

const BULK_UPLOAD_LIMIT = 2 * 1024 * 1024;
const bulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: BULK_UPLOAD_LIMIT, files: 1 },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.csv')) {
      cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'Unsupported file type.'));
      return;
    }
    cb(null, true);
  },
});
const bulkRowsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fields: 1, fieldSize: 512 * 1024, files: 0 },
});

function parseBulkRows(req, res, next) {
  bulkRowsUpload.none()(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return res.status(413).json({ error: 'Edited rows exceed the request limit or contain unsupported file data.' });
    }
    return next(error);
  });
}

const STUDENT_TEMPLATE_HEADERS = ['Full name', 'School email', 'School ID', 'Program', 'Year', 'Section', 'Gender'];
const FACULTY_TEMPLATE_HEADERS = ['Full name', 'School email', 'Employee ID', 'Position', 'Program (optional)', 'Role (Faculty or Dean)', 'Employment type (optional)', 'Gender'];

function safeCsvCell(value) {
  let out = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(out)) out = "'" + out;
  return '"' + out.replace(/"/g, '""') + '"';
}

function addTemplateSheet(workbook, kind) {
  const headers = kind === 'student' ? STUDENT_TEMPLATE_HEADERS : FACULTY_TEMPLATE_HEADERS;
  const sheet = workbook.addWorksheet(kind === 'student' ? 'Students' : 'Faculty');
  sheet.addRow(headers);
  headers.forEach((header, index) => {
    sheet.getColumn(index + 1).width = Math.max(18, header.length + 4);
  });
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

router.get('/bulk/template/:kind.xlsx', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const kind = String(req.params.kind || '').toLowerCase();
    if (!['student', 'faculty'].includes(kind)) return res.status(404).json({ error: 'Unknown template.' });
    const workbook = new ExcelJS.Workbook();
    addTemplateSheet(workbook, kind);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}-account-template.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch {
    res.status(500).json({ error: 'Could not create the spreadsheet template.' });
  }
});

router.get('/bulk/template/:kind.csv', requireAuth(['ADMIN']), (req, res) => {
  const kind = String(req.params.kind || '').toLowerCase();
  if (!['student', 'faculty'].includes(kind)) return res.status(400).json({ error: 'Unknown template.' });
  const headers = kind === 'student' ? STUDENT_TEMPLATE_HEADERS : FACULTY_TEMPLATE_HEADERS;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${kind}-account-template.csv"`);
  res.send(headers.map(safeCsvCell).join(',') + '\r\n');
});

function workbookRows(buffer, originalName) {
  return (async () => {
    if (!buffer || buffer.length === 0) throw new Error('The selected file is empty.');
    const workbook = new ExcelJS.Workbook();
    const lowerName = String(originalName || '').toLowerCase();
    if (lowerName.endsWith('.xlsx')) {
      await workbook.xlsx.load(buffer);
    } else if (lowerName.endsWith('.csv')) {
      await workbook.csv.read(Readable.from(buffer));
    } else {
      throw new Error('Only .xlsx and .csv files are accepted.');
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('The spreadsheet is empty.');
    if (sheet.rowCount < 2) throw new Error('The spreadsheet is empty.');

    const headerRow = sheet.getRow(1);
    const headers = {};
    headerRow.eachCell((cell, colNumber) => {
      if (cell.type === 6 || cell.formula) throw new Error('Spreadsheet headers cannot contain formulas.');
      const canonical = importFieldForHeader(cell.value);
      if (canonical) headers[canonical] = colNumber;
    });

    const rows = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const get = (canonical) => {
        const colNumber = headers[canonical];
        if (!colNumber) return '';
        const cell = row.getCell(colNumber);
        if (cell.type === 6 || cell.formula) return '=' + String(cell.result ?? cell.value?.result ?? '');
        if (cell.type === 5 && cell.value?.text) return text(cell.value.text);
        return text(cell.value);
      };
      const candidate = {
        name: get('name'),
        email: get('email'),
        schoolId: get('schoolId'),
        employeeId: get('employeeId'),
        program: get('program'),
        year: get('year'),
        section: get('section'),
        gender: get('gender'),
        position: get('position'),
        role: get('role'),
        employmentType: get('employmentType'),
      };
      if (Object.values(candidate).some(v => text(v) !== '')) {
        rows.push(candidate);
      }
    });
    if (rows.length > MAX_ROWS) throw new Error(`The spreadsheet exceeds the ${MAX_ROWS}-row limit.`);
    if (!rows.length) throw new Error('The spreadsheet contains no account rows.');
    return rows;
  })();
}

async function handleBulkPreview(req, res) {
  try {
    const kind = String(req.query.template || '').toLowerCase();
    if (!['student', 'faculty'].includes(kind)) return res.status(400).json({ error: 'Choose a Student or Faculty template.' });
    if (!req.file) return res.status(400).json({ error: 'Choose an Excel or CSV file.' });
    const rows = (await workbookRows(req.file.buffer, req.file.originalname))
      .map(row => ({ ...row, name: normalizePersonName(row.name) }));
    const results = await validateImportRows(User, rows, kind, process.env);
    res.json({
      template: kind,
      totalRows: results.length,
      validRows: results.filter(r => r.valid).length,
      rejectedRows: results.filter(r => !r.valid).length,
      rows: results.map(r => ({
        rowNumber: r.rowNumber,
        valid: r.valid,
        errors: r.errors,
        submitted: r.submitted,
      })),
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not read the spreadsheet.' });
  }
}

function bulkRowsFromBody(body) {
  let parsedRows = body?.rows;
  if (typeof parsedRows === 'string') {
    try {
      parsedRows = JSON.parse(parsedRows);
    } catch {
      throw new Error('Edited rows could not be read. Please review the preview and try again.');
    }
  }
  if (!Array.isArray(parsedRows) || parsedRows.length === 0 || parsedRows.length > MAX_ROWS) {
    throw new Error(`Send between 1 and ${MAX_ROWS} account rows.`);
  }
  const fields = ['name', 'email', 'schoolId', 'employeeId', 'program', 'year', 'section', 'gender', 'position', 'role', 'employmentType'];
  return parsedRows.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Each edited row must be an account record.');
    }
    const source = item.submitted && typeof item.submitted === 'object' && !Array.isArray(item.submitted)
      ? item.submitted
      : item;
    const submitted = {};
    for (const field of fields) {
      const value = source[field];
      const cleanValue = value === null || value === undefined ? '' : String(value).trim();
      submitted[field] = field === 'name' ? normalizePersonName(cleanValue) : cleanValue;
    }
    return {
      rowNumber: Number.isInteger(item.rowNumber) && item.rowNumber >= 2
        ? item.rowNumber
        : index + 2,
      submitted,
    };
  });
}

async function handleBulkRevalidate(req, res) {
  try {
    const kind = String(req.query.template || '').toLowerCase();
    if (!['student', 'faculty'].includes(kind)) return res.status(400).json({ error: 'Choose a Student or Faculty template.' });
    const rows = bulkRowsFromBody(req.body);
    const results = await validateImportRows(User, rows, kind, process.env);
    res.json({
      template: kind,
      totalRows: results.length,
      validRows: results.filter(r => r.valid).length,
      rejectedRows: results.filter(r => !r.valid).length,
      rows: results.map(r => ({
        rowNumber: r.rowNumber,
        valid: r.valid,
        errors: r.errors,
        submitted: r.submitted,
      })),
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not validate the edited rows.' });
  }
}

async function handleBulkConfirm(req, res) {
  try {
    const kind = String(req.query.template || '').toLowerCase();
    if (!['student', 'faculty'].includes(kind)) return res.status(400).json({ error: 'Choose a Student or Faculty template.' });
    const rows = bulkRowsFromBody(req.body);
    const results = await validateImportRows(User, rows, kind, process.env);

    let created = 0;
    const rejected = [];
    for (const result of results) {
      if (!result.valid) {
        rejected.push({
          rowNumber: result.rowNumber,
          submitted: result.submitted,
          reason: result.errors.join(' '),
        });
        continue;
      }
      try {
        const user = await User.create(result.account);
        try {
          await appendHistoryEvent({
            userId: user._id, eventType: 'ACCOUNT_PROVISIONED', ...appendActor(req),
            details: { source: 'BULK_IMPORT', role: user.role },
          });
          if (user.activatedAt) {
            await appendHistoryEvent({
              userId: user._id, eventType: 'ACCOUNT_ACTIVATED', ...appendActor(req),
              details: { activatedAt: user.activatedAt },
            });
          }
        } catch (historyError) {
          console.error('Provisioned account history failed:', historyError.message);
          return res.status(500).json({
            error: `Account row ${result.rowNumber} was created, but its history could not be recorded. Check User Management before retrying.`,
            created,
          });
        }
        created += 1;
      } catch (error) {
        if (error && error.code !== 11000 && error.name !== 'ValidationError') throw error;
        let reason = 'Database validation failed.';
        if (error && error.code === 11000) reason = 'An account with that email or ID already exists.';
        rejected.push({ rowNumber: result.rowNumber, submitted: result.submitted, reason });
      }
    }

    res.json({
      template: kind,
      totalRows: results.length,
      created,
      rejected: rejected.length,
      rejectedRows: rejected,
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not import the spreadsheet.' });
  }
}

router.post('/bulk/preview', requireAuth(['ADMIN']), bulkUpload.single('file'), handleBulkPreview);
router.post('/bulk/revalidate', requireAuth(['ADMIN']), parseBulkRows, handleBulkRevalidate);
router.post('/bulk/confirm', requireAuth(['ADMIN']), parseBulkRows, handleBulkConfirm);

// PATCH /api/faculty/program/:id  { program }  - set or clear (program: '') the program of a faculty account
router.patch('/program/:id', requireAuth(STAFF), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Faculty account not found.' });
    const { program } = req.body || {};
    const clear = program === '' || program === null;
    if (!clear && !isProgram(program)) return res.status(400).json({ error: 'Program must be BS INFO, BS COMSCI or BLIS.' });
    const target = await User.findOne({ _id: req.params.id, role: 'FACULTY' }).select('programPosition').lean();
    if (!target) return res.status(404).json({ error: 'Faculty account not found.' });
    if (programOfPosition(target.programPosition)) return res.status(400).json({ error: "A Program Head's program comes from the position and cannot be changed here." });
    const faculty = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'FACULTY' },
      clear ? { $unset: { program: 1 } } : { $set: { program: program.trim() } },
      { new: true, runValidators: true }
    ).select('name program');
    if (!faculty) return res.status(404).json({ error: 'Faculty account not found.' });
    res.json({ message: 'Program updated.', program: faculty.program || '' });
  } catch (error) {
    res.status(500).json({ error: 'Server error while updating the program.' });
  }
});

// 7. GET ROUTE: Fetch announcements by section
router.get('/announcements/:section', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const announcements = await Announcement.find({
      $or: [{ section: req.params.section }, { section: 'ALL' }]
    }).sort({ datePosted: -1 });
    res.json(announcements);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching announcements' });
  }
});

// Bookable slots for one faculty member over the next 4 weeks: hourly pieces of the official and added consultation
// hours, plus vacant hours (Mon-Fri, 8 AM-5 PM). `busy` lists the class and approved-appointment times (no names)
// so the calendar can show why a cell is not bookable.
// opts.partTime (Doc 3 Q5): only the faculty member's class days are requestable; the last slot of each is marked lastOfDay.
async function loadSlots(facultyId, flaggedDate = '', { partTime = false } = {}) {
  const today = manilaNow().dateStr;
  const horizon = addDays(today, 28);
  const [dated, appointments, blockers] = await Promise.all([
    loadDatedSchedule(facultyId, { from: today, to: horizon }),
    Appointment.find({ facultyId, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: today, $lt: horizon } }).lean(),
    // A meeting or leave the faculty posted closes those hours to new bookings (existing bookings are left alone).
    FacultyStatusEntry.find({ facultyId, type: { $in: BOOKING_BLOCKING }, endAt: { $gt: new Date() } }).lean(),
  ]);
  // Doc 4: every day uses the schedule tab in use on that date (resolveActiveSet).
  const cache = new Map();
  const forDate = (d) => { if (!cache.has(d)) cache.set(d, dated.forDate(d)); return cache.get(d); };
  // Doc 5: a time offered to a student is held while the offer waits: shown as booked, never requestable.
  const taken = withHeldOffers(appointments);
  let slots = dropBlockedSlots(buildSlots({ appointments: taken, today, nowMs: Date.now(), weeks: 4, leadHours: BOOKING_LEAD_HOURS, flaggedDate, forDate }), blockers);
  if (partTime) slots = partTimeSlots(slots, (d) => forDate(d).classes);
  // A Saturday / Sunday is shown only when it has bookable added hours (Doc 3 Q4).
  const weekendDates = new Set(slots.filter(s => [0, 6].includes(dayOfWeekOf(s.date))).map(s => s.date));
  return { slots, busy: buildBusy({ appointments: taken, today, weeks: 4, flaggedDate, forDate, weekendDates }) };
}
const isPartTime = (u) => Boolean(u && u.employmentType === 'Part-time');

router.get('/slots/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const faculty = await User.findOne(consultableFilter({ _id: req.params.facultyId })).select('flaggedDate accountStatus employmentType');
    if (!faculty || (req.user.role !== 'ADMIN' && ['RESTRICTED', 'ARCHIVED'].includes(faculty.accountStatus))) {
      return res.status(404).json({ error: 'Faculty member not found.' });
    }
    const { slots, busy } = await loadSlots(faculty._id, faculty.flaggedDate, { partTime: isPartTime(faculty) });
    res.json({ leadHours: BOOKING_LEAD_HOURS, slots, busy, partTime: isPartTime(faculty) });
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching consultation slots.' });
  }
});

// --- Added consultation hours: extra hours in vacant time, on top of the 4 official weekly hours ---
// Doc 3: "Every week" (repeat true) or "This week only" (repeat false + date), any day including Saturday and Sunday.

// The owner's own list (current semester). Finished one-time hours are marked expired (they stay in the history).
router.get('/added-hours', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    await notifyEndedAddedHours(req.user.userId);
    const sem = await editableSemesterFor(req.user.userId);
    const today = manilaNow().dateStr;
    const rows = await AddedConsultationHours.find({ facultyId: req.user.userId, semesterKey: sem.semesterKey || null }).sort({ dayOfWeek: 1, startTime: 1 }).lean();
    res.json(rows.map(r => ({ ...r, repeat: r.repeat !== false, date: r.date || null, expired: isExpired(r, today) })));
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching added hours.' });
  }
});

router.post('/added-hours', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const facultyId = req.user.userId;
    // The shared check (utils/scheduleRules.js): 30-minute grid, 7:30 AM - 7:00 PM, any day; "This week only" takes its
    // day from the date.
    const shape = validateEntryShape('added', req.body || {});
    if (!shape.ok) return res.status(400).json({ error: shape.error });
    const v = shape.value;

    // Doc 1: added hours belong to the semester shown today and to a week set; only rows whose sets meet can overlap.
    const sem = await editableSemesterFor(facultyId);
    const mode = await semesterModeOf(facultyId, sem.semesterKey);
    if (v.weekSet !== 'ALL' && !mode.alternation) return res.status(400).json({ error: 'Turn on Set A / Set B for this semester first.' });
    const today = manilaNow().dateStr;
    if (!v.repeat) {
      const w = thisWeekWindow(today);
      if (v.date < w.from || v.date > w.to) return res.status(400).json({ error: `"This week only" hours must be on a date from ${w.from} to ${w.to}.` });
    }
    // Doc 4: "Every week" hours go into the tab in use today and are checked against that tab (and against "This week
    // only" hours on its days this week); "This week only" hours are checked against the tab in use on their date.
    const schedule = await loadDatedSchedule(facultyId);
    const setId = schedule.weekFor(v.repeat ? today : v.date).setId;
    let tab;
    if (v.repeat) {
      tab = schedule.forSet(setId);
      const onceThisWeek = [];
      for (let i = 0; i < 7; i++) {
        const d = addDays(today, i);
        if (schedule.weekFor(d).setId === setId) onceThisWeek.push(...schedule.forDate(d).added.filter(r => r.repeat === false));
      }
      tab = { ...tab, added: [...tab.added, ...onceThisWeek] };
    } else {
      tab = schedule.forDate(v.date);
    }
    const live = (rows) => rows.filter(r => !isExpired(r, today)); // finished one-time hours do not block
    const [classes, official, added] = [tab.classes, tab.official, tab.added].map(live);
    const candidate = { ...v, type: 'added' };
    const hit = (list) => list.some(b => entriesConflict(b, candidate));
    if (hit(classes)) return res.status(400).json({ error: 'That time overlaps your teaching schedule. Added hours go in your vacant time.' });
    if (hit(official)) return res.status(400).json({ error: 'That time is already part of your weekly consultation hours.' });
    if (hit(added)) return res.status(400).json({ error: 'You already added hours that overlap this time.' });

    const addedHour = await AddedConsultationHours.create({ facultyId, ...v, ...withSemester(sem.semesterKey), ...(v.repeat ? withTab(setId) : {}) });
    await touchSemester(facultyId, sem.semesterKey);
    await appendHistoryEvent({
      userId: facultyId, eventType: 'ADDED_CONSULTATION_HOURS',
      ...appendActor(req), details: { dayOfWeek: v.dayOfWeek, startTime: v.startTime, endTime: v.endTime, repeat: v.repeat, ...(v.date ? { date: v.date } : {}) },
    });
    res.json(addedHour);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not add the hours.' });
  }
});

// Weekly ("Every week") added hours of any faculty member in effect on a date; "This week only" ones are not included.
router.get('/added-hours/of/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const date = readDate(req);
    if (!date) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    const rows = (await weekPatternOn(req.params.facultyId, date)).added; // Doc 4: the tab in use that week
    res.json(rows.sort(byDayTime)
      .map(({ _id, dayOfWeek, startTime, endTime, weekSet }) => ({ _id, dayOfWeek, startTime, endTime, weekSet: weekSet || 'ALL' })));
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching added hours.' });
  }
});

router.delete('/added-hours/:id', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const block = await AddedConsultationHours.findOne({ _id: req.params.id, facultyId: req.user.userId });
    if (!block) return res.status(404).json({ error: 'Not found.' });
    const s = timeToMinutes(block.startTime), e = timeToMinutes(block.endTime);
    const today = manilaNow().dateStr;
    const upcomingOpen = await Appointment.find({ facultyId: block.facultyId, date: { $gte: today }, status: { $in: ['PENDING', 'APPROVED'] } }).select('date time duration').lean();
    // Doc 4: only requests on dates when these hours' tab is in use count ("This week only" hours: their own date).
    const schedule = await loadDatedSchedule(block.facultyId);
    const open = block.repeat === false ? upcomingOpen : onDatesUsingTab(upcomingOpen, schedule, schedule.setOfRow(block));
    // Upcoming requests on this weekday (or, for "This week only" hours, on that date) inside the hours being removed
    // would be left stranded.
    const sameDay = (a) => (block.repeat === false ? a.date === block.date : dayOfWeekOf(a.date) === block.dayOfWeek);
    if (open.some(a => sameDay(a) && overlaps(s, e, timeToMinutes(a.time), timeToMinutes(a.time) + (Number(a.duration) || 60)))) {
      return res.status(400).json({ error: 'Students have upcoming requests in these hours. Decline or cancel them first.' });
    }
    await block.deleteOne();
    await touchSemester(block.facultyId, block.semesterKey);
    await appendHistoryEvent({
      userId: block.facultyId, eventType: 'ADDED_CONSULTATION_HOURS_REMOVED',
      ...appendActor(req), details: { dayOfWeek: block.dayOfWeek, startTime: block.startTime, endTime: block.endTime },
    });
    await recheckOffers(block.facultyId, appendActor(req)); // an offered time in the removed hours is withdrawn
    res.json({ message: 'Added hours removed.' });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not remove the hours.' });
  }
});

// 8. POST ROUTE: Student requests an appointment
// "Join an approved session instead?" offers: same professor, same day and purpose, a different time, a seat left.
// Only the time, length and seats left are returned, never other students' names.
router.get('/group-offers', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const { facultyId, date, time, reason } = req.query;
    if (!mongoose.isValidObjectId(facultyId) || !date) return res.json({ offers: [] });
    const approved = await Appointment.find({ facultyId, date, status: { $in: ['PENDING', 'APPROVED'] } }).select('facultyId date time duration reason status groupId createdAt').lean();
    if (!isValidDateString(date)) return res.json({ offers: [] });
    const offers = joinOffers(approved.filter(a => a.status === 'APPROVED' || a.groupId), { facultyId, date, time, reason: String(reason || '') })
      .filter(o => minutesUntil(date, o.time) > 0);
    // Doc 4: never offer a session that now runs into a class of the schedule tab in use on that date.
    res.json({ offers: offersClearOfClasses(offers, await entriesOn(facultyId, date), date) });
  } catch (error) {
    console.error('Group offers error:', error);
    res.status(500).json({ error: 'Could not check for open group sessions.' });
  }
});

router.post('/appointment', requireAuth(['STUDENT']), async (req, res) => {
  try {
    // Read-only mode: students who haven't completed their profile (incl. a valid ID) can browse but not book.
    const booker = await User.findById(req.user.userId).select('role onboardingComplete schoolId');
    if (!booker || !isProfileComplete(booker)) {
      return res.status(403).json({ error: 'Complete your profile details and ID to unlock consultation requests.' });
    }

    const { facultyId, date, time, studentName, studentSection, reason } = req.body;
    const studentId = req.user.userId; // from the verified login token, not the request body

    // The request must match a real, open slot (consultation hours or a vacant hour, Mon-Fri 8 AM-5 PM): this covers
    // the 1-hour lead time, operating hours, classes, approved appointments and the faculty's
    // out-of-office date. The duration comes from the slot, not from the student.
    const faculty = await User.findOne(consultableFilter({ _id: facultyId })).select('name flaggedDate accountStatus weeklyRequestLimit employmentType');
    if (!faculty || ['RESTRICTED', 'ARCHIVED'].includes(faculty.accountStatus)) {
      return res.status(404).json({ error: 'Faculty member not found.' });
    }
    // Joining an approved group session (up to 3 students): the date, time, length and purpose come from that session,
    // and its slot is already taken by the starter, so the open-slot check does not apply.
    let joinKey = null; let joinStarter = null;
    if (req.body.joinGroupId) {
      joinKey = String(req.body.joinGroupId);
      if (!mongoose.isValidObjectId(joinKey)) return res.status(400).json({ error: 'That group consultation could not be found.' });
      const members = await Appointment.find({ $or: [{ groupId: joinKey }, { _id: joinKey }] }).lean();
      joinStarter = starterOf(members);
      const check = joinStarter && String(joinStarter.facultyId) === String(facultyId)
        ? canJoin(members, { facultyId, date: joinStarter.date, time: joinStarter.time, reason: joinStarter.reason })
        : { ok: false, code: 'NO_GROUP' };
      if (!check.ok || minutesUntil(joinStarter.date, joinStarter.time) <= 0) {
        const msg = check.code === 'FULL' ? 'This group consultation is already full.' : 'That group consultation is no longer open to join.';
        return res.status(409).json({ error: msg, code: check.code || 'CLOSED' });
      }
    }
    const slot = joinStarter
      ? { date: joinStarter.date, start: joinStarter.time, duration: joinStarter.duration }
      : (await loadSlots(faculty._id, faculty.flaggedDate, { partTime: isPartTime(faculty) })).slots.find(x => x.date === date && x.start === time);
    if (!slot) {
      if (!joinStarter && isPartTime(faculty) && isValidDateString(date)) {
        const { classes } = await entriesOn(faculty._id, date);
        if (!classes.length) return res.status(400).json({ error: 'This faculty member is part-time and is only on campus on their class days. Please choose one of those days.', code: 'PART_TIME_DAY' });
      }
      return res.status(400).json({ error: 'That time slot is not available. Please choose one from the faculty\'s consultation hours.' });
    }
    const duration = slot.duration;

    // No request limit (project decision, Nov 4): any number of students may request an hour; the professor accepts one.
    // One student, though, may not repeat himself (same professor + same reason) or double-book himself
    // (same date and hour with two professors). Rules and tests: utils/duplicateRequest.js.
    const mine = await Appointment.find({ studentId, status: { $in: ['PENDING', 'APPROVED'] } }).select('facultyId date time duration reason status');
    const conflict = findConflict(mine, joinStarter
      ? { facultyId, date: joinStarter.date, time: joinStarter.time, duration, reason: joinStarter.reason }
      : { facultyId, date, time, duration, reason });
    if (conflict) {
      const f = await User.findById(facultyId).select('name');
      return res.status(409).json({ error: conflictMessage(conflict, f?.name || 'this professor'), code: conflict.code });
    }

    // Weekly limit per student with this person (the Dean: 5 a week; faculty: none). Counted by consultation date, Mon-Sun.
    const week = weekBounds(date);
    const sameWeek = () => Appointment.find({ studentId, facultyId: faculty._id, status: { $in: COUNTED_STATUSES }, date: { $gte: week.start, $lte: week.end } }).select('date status').lean();
    const limitCheck = checkWeeklyLimit(await sameWeek(), date, faculty.weeklyRequestLimit);
    if (!limitCheck.ok) {
      return res.status(429).json({ error: limitMessage(faculty.name, limitCheck.limit), code: 'WEEKLY_LIMIT', used: limitCheck.used, limit: limitCheck.limit });
    }

    // Save the pending request
    const newAppointment = await Appointment.create({
      facultyId,
      studentId,
      studentName,
      studentSection,
      date: joinStarter ? joinStarter.date : date,
      time: joinStarter ? joinStarter.time : time,
      duration,
      reason: joinStarter ? joinStarter.reason : reason,
      status: 'PENDING',
      ...(joinStarter ? { groupId: joinKey } : {}),
    });
    if (joinStarter) {
      // The starter becomes part of the group, then seats are counted again: two students taking the last seat at the
      // same moment can both pass the check above, so the later one is undone.
      await Appointment.updateMany({ _id: joinKey, groupId: { $exists: false } }, { $set: { groupId: joinKey } });
      const after = await Appointment.find({ groupId: joinKey, status: { $in: ['PENDING', 'APPROVED'] } }).select('_id createdAt').sort({ createdAt: 1, _id: 1 }).lean();
      if (after.length > GROUP_CAP && after.slice(GROUP_CAP).some(a => String(a._id) === String(newAppointment._id))) {
        await Appointment.deleteOne({ _id: newAppointment._id });
        return res.status(409).json({ error: 'This group consultation is already full.', code: 'FULL' });
      }
    }
    // Two requests sent at the same moment can both pass the check above: count again and undo this one if it went over.
    if (limitCheck.limit && (await sameWeek()).length > limitCheck.limit) { // this request is already saved, so it is counted too
      await Appointment.deleteOne({ _id: newAppointment._id });
      return res.status(429).json({ error: limitMessage(faculty.name, limitCheck.limit), code: 'WEEKLY_LIMIT', limit: limitCheck.limit });
    }

    await appendAppointmentHistory(newAppointment, 'APPOINTMENT_REQUESTED', appendActor(req));
    await notify(facultyId, {
      type: 'APPOINTMENT_REQUEST',
      title: 'New consultation request',
      message: `${studentName} (${studentSection}) requested ${fmtDate(date)} at ${fmtTime(time)}. Purpose: ${String(reason).slice(0, 100)}`,
      appointmentId: newAppointment._id,
    });

    res.json({ message: 'Appointment requested successfully!', appointment: newAppointment });

  } catch (error) {
    console.error('Student Booking Error:', error);
    res.status(500).json({ error: 'Server error processing the appointment request.' });
  }
});

// 9. GET ROUTE: Admin fetches ALL appointments
router.get('/appointments/all', requireAuth(STAFF), async (req, res) => {
  try {
    const appointments = await Appointment.find().populate('facultyId', 'name').sort({ createdAt: -1 });
    res.json(appointments);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching all appointments' });
  }
});

// 10. GET ROUTE: Fetch all unverified users
router.get('/users/all', requireAuth(STAFF), async (req, res) => {
  try {
    const users = await User.find({ role: { $ne: 'ADMIN' } })
  .select('-password')
  .sort({ createdAt: -1 });
    res.json(users);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching users' });
  }
});

// Approve a pending student/faculty account. The Admin does not assign an ID here: the
// School ID / Faculty ID the person entered at registration stays on the account untouched.
// Approving is also the moment the person is emailed (a fresh verification link, or a plain
// "you can log in" notice if they had already confirmed their email).
router.patch('/users/:id/verify', requireAuth(STAFF), async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select('+verificationToken +verificationTokenExpires');
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.role !== 'STUDENT' && user.role !== 'FACULTY') {
      return res.status(400).json({ error: 'This role cannot be verified this way.' });
    }

    const previousStatus = user.accountStatus;
    user.accountStatus = 'ACTIVE';
    user.activatedAt = activationAtForApproval({
      previousStatus, currentStatus: user.accountStatus, activatedAt: user.activatedAt,
    });
    await user.save();
    if (previousStatus !== 'ACTIVE') {
      await appendHistoryEvent({
        userId: user._id, eventType: 'ACCOUNT_ACTIVATED', ...appendActor(req),
        details: { activatedAt: user.activatedAt },
      });
    }

    let emailSent = true;
    let notEmailed = false; // true when SMTP isn't set up, so nothing really left the server
    try {
      let result;
      if (user.isVerified) {
        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
        result = await sendApprovedEmail(user.email, { loginLink: frontendUrl });
      } else {
        result = await sendApprovedEmail(user.email, { verifyLink: await issueVerificationLink(user) });
      }
      notEmailed = !!(result && result.preview);
    } catch (mailError) {
      emailSent = false;
      console.error('Approval email failed:', mailError);
    }

    res.json({
      message: notEmailed
        ? `${user.name} has been approved. Email is not set up on this server, so nothing was emailed: they can click "Resend" on the login page and the link will appear on screen.`
        : emailSent
        ? `${user.name} has been approved. An email was sent to ${user.email}.`
        : `${user.name} has been approved, but the email could not be sent. Ask them to use "Resend" on the login page.`,
      emailSent,
      user
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Verification failed.' });
  }
});

// Admin adds or corrects a student's School ID / a faculty member's Faculty ID (User Management).
// This is how accounts that registered with "I don't have my ID yet" get their ID later.
router.patch('/users/:id/id', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role !== 'STUDENT' && user.role !== 'FACULTY') {
      return res.status(400).json({ error: 'Only student and faculty accounts have an ID.' });
    }

    const isStudent = user.role === 'STUDENT';
    const idCheck = validateId(req.body.idValue, isStudent ? 'STUDENT' : 'EMPLOYEE');
    if (!idCheck.ok) return res.status(400).json({ error: idCheck.error });
    const idValue = idCheck.id;
    const taken = await User.findOne({ [isStudent ? 'schoolId' : 'facultyId']: idValue, _id: { $ne: user._id } });
    if (taken) return res.status(400).json({ error: 'Another account already uses this ID.' });

    if (isStudent) user.schoolId = idValue; else user.facultyId = idValue;
    user.noIdYet = false;
    await user.save();

    res.json({
      message: `${isStudent ? 'School' : 'Faculty'} ID saved for ${user.name}.`,
      user: { _id: user._id, schoolId: user.schoolId, facultyId: user.facultyId, noIdYet: user.noIdYet }
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not save the ID.' });
  }
});

// Admin moves an older account (e.g. registered with a personal Gmail) to the person's school email,
// so their next Google sign-in finds the account with its appointments and ID intact.
router.patch('/users/:id/email', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const newEmail = String(req.body.email || '').trim().toLowerCase();
    const domains = parseList(process.env.ALLOWED_EMAIL_DOMAIN);
    if (!EMAIL_REGEX.test(newEmail) || !domains.includes(newEmail.split('@')[1])) {
      return res.status(400).json({ error: `Use a school email address (${domains.map(d => '@' + d).join(', ') || 'domain not configured'}).` });
    }
    if (req.params.id === req.user.userId) {
      return res.status(400).json({ error: 'You cannot change your own email here.' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const taken = await User.findOne({ email: newEmail, _id: { $ne: user._id } }).select('name role');
    if (taken) {
      return res.status(409).json({ error: `That email already belongs to another account (${taken.name}). If it is an empty duplicate created by signing in, remove it first.` });
    }
    user.email = newEmail;
    user.googleSub = undefined; // the Google identity is re-linked on their next sign-in
    await user.save();
    res.json({ message: `${user.name} can now sign in with ${newEmail}.`, user: { _id: user._id, email: user.email } });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not change the email.' });
  }
});

// Doc 5 F7: the account's Pending and Approved consultation appointments that have not started yet.
async function upcomingOf(user) {
  const today = manilaNow().dateStr;
  const own = user.role === 'STUDENT'
    ? { $or: [{ studentId: user._id }, { studentId: { $exists: false }, studentName: user.name }, { studentId: null, studentName: user.name }] }
    : { facultyId: user._id };
  const rows = await Appointment.find({ ...own, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: today } }).lean();
  const list = upcomingFor(user, rows);
  // The faculty member's name, for the list and for the student's notice.
  const facultyIds = [...new Set(list.map(x => String(x.facultyId)))];
  const names = new Map((await User.find({ _id: { $in: facultyIds } }).select('name').lean()).map(u => [String(u._id), u.name]));
  return list.map(x => ({ ...x, facultyName: names.get(String(x.facultyId)) || '' }));
}

// ADMIN: disable / re-enable a student, faculty or Dean account.
// Disabled = accountStatus RESTRICTED or ARCHIVED: they cannot sign in with Google or use an
// already-open session, and faculty are hidden from the list students request from. Past appointments, ID and records are kept.
// Doc 5 F7: an account with upcoming Pending or Approved consultation appointments is not disabled until the Admin chose
// "Disable and cancel these N" (body: cancelAppointments: true, appointmentIds: the ids the Admin saw, reason). Each one
// becomes CANCELLED BY ADMIN with the reason, and the other person is told. Otherwise 409 HAS_APPOINTMENTS with the list.
router.patch('/users/:id/status', requireAuth(['ADMIN']), async (req, res) => {
  try {
    if (typeof req.body.disabled !== 'boolean') {
      return res.status(400).json({ error: 'Send { "disabled": true } or { "disabled": false }.' });
    }
    if (req.params.id === req.user.userId) {
      return res.status(400).json({ error: 'You cannot disable your own account.' });
    }
    const user = await User.findById(req.params.id).select('name role accountStatus activatedAt');
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!canDisableRole(user.role)) {
      return res.status(400).json({ error: 'Only student, faculty and Dean accounts can be disabled here.' });
    }

    if (req.body.disabled) {
      if (user.accountStatus !== 'ACTIVE' && user.accountStatus !== 'RESTRICTED') {
        return res.status(400).json({ error: 'Only active or restricted accounts can be disabled.' });
      }
      const upcoming = await upcomingOf(user);
      const reason = String(req.body.reason || '').trim().slice(0, 300);
      if (upcoming.length) {
        if (req.body.cancelAppointments !== true || !sameAppointmentIds(req.body.appointmentIds, upcoming.map(x => x._id))) {
          return res.status(409).json({
            code: 'HAS_APPOINTMENTS', appointments: upcoming,
            error: req.body.cancelAppointments === true
              ? 'The list changed since you opened it. Check it again.'
              : `${user.name} has upcoming consultation appointments. They are cancelled when the account is disabled.`,
          });
        }
        if (!reason) return res.status(400).json({ error: 'Please enter a reason. The other person in each consultation appointment sees it.' });
      }
      const previousStatus = user.accountStatus;
      user.accountStatus = 'RESTRICTED';
      await user.save();
      await appendHistoryEvent({
        userId: user._id, eventType: 'ACCOUNT_DISABLED', ...appendActor(req),
        details: { fromStatus: previousStatus, toStatus: 'RESTRICTED', appointmentsCancelled: upcoming.length },
      });
      // After the account is disabled no new request can reach it, so this list is final.
      let cancelled = 0;
      for (const item of upcoming) {
        try {
          const moved = await transition(Appointment, item._id, item.status, { status: 'CANCELLED BY ADMIN', cancelReason: reason });
          if (!moved) continue;
          await appendAppointmentHistory(moved, 'APPOINTMENT_STATUS_CHANGED', {
            ...appendActor(req), details: { fromStatus: item.status, toStatus: moved.status, accountDisabled: user._id },
          });
          const notice = otherPersonNotice({ disabledRole: user.role, item, reason });
          const to = user.role === 'STUDENT' ? moved.facultyId : await resolveStudentId(moved);
          await notify(to, { type: 'APPOINTMENT_UPDATE', ...notice, appointmentId: moved._id });
          cancelled += 1;
        } catch (error) {
          console.error('Disable: cancelling an appointment failed:', error.message);
        }
      }
      const also = upcoming.length ? ` ${cancelled} consultation appointment${cancelled === 1 ? '' : 's'} cancelled; the other person in each was told.` : '';
      return res.json({ message: `${user.name}'s account is disabled.${also}`, cancelled, user: { _id: user._id, accountStatus: 'RESTRICTED' } });
    }

    if (!canEnableAccountStatus(user.accountStatus)) {
      return res.status(400).json({ error: 'This account is not disabled.' });
    }
    const previousStatus = user.accountStatus;
    user.accountStatus = 'ACTIVE';
    await user.save();
    await appendHistoryEvent({
      userId: user._id, eventType: 'ACCOUNT_ENABLED', ...appendActor(req),
      details: { fromStatus: previousStatus, toStatus: 'ACTIVE' },
    });
    res.json({ message: `${user.name}'s account is enabled again.`, user: { _id: user._id, accountStatus: 'ACTIVE' } });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not update the account.' });
  }
});

// ADMIN: edit an account's profile in one save. The same fields a person edits on their own profile (name, gender, School / Faculty ID),
// plus program, year and section for a STUDENT. Not editable here: role, a faculty member's academic position, and the email (its own route).
// Send only what changed. Nothing is saved unless every field that was sent is valid.
router.patch('/users/:id/profile', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role !== 'STUDENT' && user.role !== 'FACULTY' && user.role !== 'DEAN') {
      return res.status(400).json({ error: 'Only student, faculty and Dean accounts can be edited here.' });
    }
    const previousRole = user.role;
    const previousPosition = user.programPosition || '';
    const previousRoleDetails = {
      schoolId: user.schoolId || '',
      facultyId: user.facultyId || '',
      program: user.program || '',
      programPosition: user.programPosition || '',
      employmentType: user.employmentType || '',
    };
    const wasStudent = user.role === 'STUDENT';
    let isStudent = wasStudent;
    const { name, gender, idValue, program, year, section, employmentType, role: newRole, programPosition: newPosition } = req.body || {};

    // Role change (Admin only, this route): Student, Faculty or Dean. The person's current sign-in stops working at once (see
    // requireAuth) and they sign in again with the new role. Switching to Student needs a valid program / year / section and a
    // School ID; switching from Student to Faculty or Dean needs an approved academic position.
    if (newRole !== undefined && newRole !== user.role) {
      if (!['STUDENT', 'FACULTY', 'DEAN'].includes(newRole)) return res.status(400).json({ error: 'Choose Student, Faculty or Dean.' });
      if (String(user._id) === String(req.user.userId)) return res.status(400).json({ error: 'You cannot change your own role.' });
      if (newRole === 'STUDENT') {
        if (!isValidCohort(program, year, section)) return res.status(400).json({ error: 'Choose the program, year and section for the student.' });
        if (!user.schoolId && !idValue) return res.status(400).json({ error: 'Enter the School ID for the student.' });
      } else if (wasStudent && !isApprovedFacultyPosition(newPosition)) {
        return res.status(400).json({ error: 'Choose an academic position for the new role.' });
      }
      console.info(`[admin] role change: ${user.role} -> ${newRole} for account ${user._id} by admin ${req.user.userId}`);
      user.role = newRole;
      isStudent = newRole === 'STUDENT';
    }

    // Academic position (faculty and Dean). A Program Head position also sets the program.
    if (newPosition !== undefined && newPosition !== user.programPosition) {
      if (isStudent) return res.status(400).json({ error: 'Students have no academic position. Their program, year and section are set instead.' });
      if (!isApprovedFacultyPosition(newPosition)) return res.status(400).json({ error: 'Choose one of the approved positions.' });
      user.programPosition = newPosition;
      const headProgram = programOfPosition(newPosition);
      if (headProgram) user.program = headProgram;
    }

    if (name !== undefined) {
      const clean = normalizePersonName(name);
      if (clean.length < 2 || clean.length > 100) return res.status(400).json({ error: 'Name must be 2 to 100 characters.' });
      user.name = clean;
    }

    if (gender !== undefined) {
      if (!['Male', 'Female'].includes(gender)) return res.status(400).json({ error: 'Choose Male or Female.' }); // 'Prefer not to say' was retired; accounts that have it keep it
      user.gender = gender;
    }

    if (idValue !== undefined) {
      const idCheck = validateId(idValue, isStudent ? 'STUDENT' : 'EMPLOYEE');
      if (!idCheck.ok) return res.status(400).json({ error: idCheck.error });
      const id = idCheck.id;
      const taken = await User.findOne({ [isStudent ? 'schoolId' : 'facultyId']: id, _id: { $ne: user._id } }).select('_id');
      if (taken) return res.status(400).json({ error: 'Another account already uses this ID.' });
      if (isStudent) user.schoolId = id; else user.facultyId = id;
      user.noIdYet = false;
    }

    if (!isStudent && (year !== undefined || section !== undefined)) return res.status(400).json({ error: 'Only students have a year and section.' });
    if (!isStudent && (program !== undefined || employmentType !== undefined)) {
      // A faculty member's program (BS INFO / BS COMSCI / BLIS) and employment type. A Program Head's program comes from the position.
      if (program !== undefined) {
        if (programOfPosition(user.programPosition)) return res.status(400).json({ error: "A Program Head's program comes from the position and cannot be changed here." });
        if (!isProgram(program)) return res.status(400).json({ error: 'Program must be BS INFO, BS COMSCI or BLIS.' });
        user.program = program.trim();
      }
      if (employmentType !== undefined) {
        if (!isEmploymentType(employmentType)) return res.status(400).json({ error: 'Choose Full-time or Part-time.' });
        user.employmentType = employmentType;
      }
    }
    if (isStudent && employmentType !== undefined) return res.status(400).json({ error: 'Only faculty have an employment type.' });

    if (isStudent && (program !== undefined || year !== undefined || section !== undefined)) {
      if (!isValidCohort(program, year, section)) return res.status(400).json({ error: 'Choose a valid program, year and section.' });
      user.programPosition = cohortLabel(program, year, section);
    }

    await user.save({ validateModifiedOnly: true });
    const changedProfileFields = Object.keys(req.body || {}).filter(field => field !== 'role' && field !== 'programPosition');
    if (changedProfileFields.length) {
      await appendHistoryEvent({
        userId: user._id, eventType: 'PROFILE_UPDATED', ...appendActor(req),
        details: { fields: changedProfileFields },
      });
    }
    const currentPosition = user.programPosition || '';
    if (user.role !== 'STUDENT' && previousPosition !== currentPosition) {
      await appendHistoryEvent({
        userId: user._id, eventType: 'POSITION_CHANGED', ...appendActor(req),
        details: { fromPosition: previousPosition, toPosition: currentPosition },
      });
    }
    if (previousRole !== user.role) {
      await appendHistoryEvent({
        userId: user._id, eventType: 'ROLE_CHANGED', ...appendActor(req),
        details: { fromRole: previousRole, toRole: user.role, previousRoleDetails },
      });
    }
    res.json({
      message: `${user.name}'s account was updated.`,
      user: { _id: user._id, name: user.name, role: user.role, gender: user.gender, schoolId: user.schoolId, facultyId: user.facultyId, noIdYet: user.noIdYet, programPosition: user.programPosition,
        program: isStudent ? '' : effectiveProgram(user), employmentType: user.employmentType || '' }
    });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ error: 'Another account already uses this ID.' });
    res.status(400).json({ error: error.message || 'Could not save the changes.' });
  }
});

// ADMIN: correct a user's display name (Google names are copied once at account creation).
router.patch('/users/:id/name', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const name = normalizePersonName(req.body.name);
    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: 'Name must be 2 to 100 characters.' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    user.name = name;
    await user.save();
    res.json({ message: `Name updated to ${name}.`, user: { _id: user._id, name: user.name } });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not change the name.' });
  }
});

// 12. GET ROUTE: Fetch appointments for one specific faculty member
router.get('/appointments/me/:facultyId', requireAuth(['FACULTY','ADMIN','DEAN']), ownerOrStaff(r => r.params.facultyId), async (req, res) => {
  try {
    const { facultyId } = req.params;
    const appointments = await Appointment.find({ facultyId }).populate('studentId', 'gender').sort({ createdAt: -1 });

    // Each request still waiting for an answer also carries `availableWindow`: how much uninterrupted bookable time
    // (consultation + vacant hours) there is from its start, up to the next class or approved appointment.
    // Nothing else in the response changes.
    const today = manilaNow().dateStr;
    const isOpen = (a) => a.status === 'PENDING' && a.date >= today;
    if (!appointments.some(isOpen)) return res.json(appointments);
    // Doc 4: each request uses the schedule tab in use on its own date.
    const openDates = appointments.filter(isOpen).map(a => a.date).sort();
    const dated = await loadDatedSchedule(facultyId, { from: openDates[0], to: openDates[openDates.length - 1] });
    // Doc 5: times held by open offers count as taken; a request whose offer waits for the student gets no window
    // (it is answered by the student, not approved).
    const approved = withHeldOffers(appointments).filter(a => a.status === 'APPROVED');
    res.json(appointments.map(a => {
      if (!isOpen(a) || isOfferOpen(a)) return a;
      const { official, added, classes } = dated.forDate(a.date);
      return { ...a.toObject(), availableWindow: openWindow({ date: a.date, time: a.time, official, added, classes, appointments: approved, excludeId: a._id }) };
    }));
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching my appointments' });
  }
});

// 13. PUT ROUTE: Save a Notice
// 13b. Faculty sets their own manual status (used by the My Status card)
// Doc 5 F4: a meeting or leave (posted ahead, or set now) that covers consultation appointments asks first.
// Body fields: covered = 'CANCEL' | 'KEEP' (absent: just check), coveredIds = the ids the faculty member saw,
// cancelReason = the one reason for "… and cancel these N".
// Returns null when the save may go on, otherwise { status, body } to send back. 409 COVERS_APPOINTMENTS carries the list
// (also when the list changed since the faculty member saw it); the screen asks and sends the choice.
async function coveredCheck(req, window, info) {
  const b = req.body || {};
  const list = await coveredFor(req.user.userId, window);
  if (!list.length) return { list, choice: null, reason: '' };
  const choice = b.covered === 'CANCEL' || b.covered === 'KEEP' ? b.covered : null;
  if (!choice || !sameIds(b.coveredIds, idsOf(list))) {
    return {
      stop: {
        status: 409,
        body: {
          code: 'COVERS_APPOINTMENTS', covered: list, defaultReason: defaultReason(info),
          error: choice ? 'The list changed since you opened it. Check it again.' : 'This covers consultation appointments. Choose what happens to them.',
        },
      },
    };
  }
  const reason = String(b.cancelReason || '').trim().slice(0, 300);
  if (choice === 'CANCEL' && list.some(x => x.canCancel) && !reason) return { stop: { status: 400, body: { error: 'Please select or enter a reason.' } } };
  return { list, choice, reason };
}

async function settleAfterSave(req, check, info, entry) {
  if (!check.list.length) return null;
  const me = await User.findById(req.user.userId).select('name').lean();
  const notice = { source: info.source, type: entry.type, startAt: entry.startAt, endAt: entry.endAt, entryId: entry._id };
  return settleCovered({
    list: check.list, choice: check.choice, reason: check.reason, facultyName: me && me.name,
    what: whatText({ ...info, startAt: entry.startAt, endAt: entry.endAt }), notice, actor: appendActor(req),
  });
}

// ---- My Status: manual statuses that always expire ----------------------------------------------
// Body: { type, duration, untilTime? }  duration = 15 | 30 | 60 | 120 | 'UNTIL' | 'EOD'
router.post('/status-entry', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const { type, duration, untilTime } = req.body || {};
    const now = new Date();
    const end = endFromChoice(duration, untilTime, now);
    if (!end.ok) return res.status(400).json({ error: end.error });

    const existing = await FacultyStatusEntry.find({ facultyId: req.user.userId, endAt: { $gt: now } }).lean();
    // A new status replaces the one running right now; only a later, separate notice can clash.
    const running = existing.filter(e => e.startAt <= now);
    const others = existing.filter(e => e.startAt > now);
    const activeNotice = running.find(e => e.isNotice);
    if (activeNotice) {
      return res.status(400).json({ error: 'You have a posted notice running now. Cancel it under Upcoming notices first.' });
    }
    const check = validateEntry({ type, startAt: now, endAt: end.endAt }, others, now, { requireReason: false });
    if (!check.ok) return res.status(400).json({ error: check.error });
    // Doc 5 F4: In a Meeting / On Leave set now asks first when it covers consultation appointments.
    const info = { source: 'STATUS', type };
    const covered = COVERING_TYPES.includes(type) ? await coveredCheck(req, { startAt: now, endAt: end.endAt }, info) : { list: [] };
    if (covered.stop) return res.status(covered.stop.status).json(covered.stop.body);

    // End any status that is running now, so there is only ever one.
    if (running.length) await FacultyStatusEntry.updateMany({ _id: { $in: running.map(e => e._id) } }, { $set: { endAt: now } });

    const entry = await FacultyStatusEntry.create({
      facultyId: req.user.userId, type, startAt: now, endAt: end.endAt,
    });
    await StatusHistory.create({ facultyId: req.user.userId, status: type });
    await appendHistoryEvent({
      userId: req.user.userId, eventType: 'FACULTY_STATUS_SET', ...appendActor(req),
      details: { status: type, startAt: entry.startAt, endAt: entry.endAt },
    });
    const settled = await settleAfterSave(req, covered, info, entry);
    await recheckOffers(req.user.userId, appendActor(req)); // a meeting or leave set now may cover an offered time
    res.status(201).json({ ...entry.toObject(), settled });
  } catch (err) {
    res.status(500).json({ error: 'Error setting status' });
  }
});

// Clear my current manual status early. A scheduled (future) entry is deleted instead.
router.delete('/status-entry/:id', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
    const entry = await FacultyStatusEntry.findById(req.params.id);
    if (!entry || String(entry.facultyId) !== String(req.user.userId)) return res.status(404).json({ error: 'Status not found' });
    const now = new Date();
    if (entry.endAt <= now) return res.json({ ok: true });
    const wasScheduled = entry.startAt > now;
    const cleared = { type: entry.type, isNotice: !!entry.isNotice, startAt: entry.startAt, endAt: entry.endAt };
    if (wasScheduled) await entry.deleteOne();
    else { entry.endAt = now; await entry.save(); }
    await appendHistoryEvent({
      userId: req.user.userId, eventType: entry.isNotice ? 'NOTICE_CANCELLED' : 'FACULTY_STATUS_CLEARED', ...appendActor(req),
      details: { ...cleared, cancelledBeforeStart: wasScheduled },
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error clearing status' });
  }
});

// ---- Post a Notice: a meeting or leave planned ahead (shown to students, closes booking in its window) ----
// Meeting body: { type:'IN_MEETING', startDate, startTime, endTime, reason, reasonOther?, makeUpInfo? }
// Leave body:   { type:'ON_LEAVE', startDate, endDate, reason, reasonOther?, makeUpInfo? }
router.post('/notice-entry', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const b = req.body || {};
    const now = new Date();
    const w = windowFromNotice(b, now);
    if (!w.ok) return res.status(400).json({ error: w.error });

    const existing = await FacultyStatusEntry.find({ facultyId: req.user.userId, endAt: { $gt: now } }).lean();
    const entry = {
      type: b.type, reason: String(b.reason || ''), reasonOther: String(b.reasonOther || '').trim().slice(0, 120),
      startAt: w.startAt, endAt: w.endAt,
    };
    const check = validateEntry(entry, existing, now);
    if (!check.ok) return res.status(400).json({ error: check.error });
    // Doc 5 F4: a notice that covers consultation appointments asks first.
    const info = { source: 'NOTICE', type: entry.type, reason: entry.reason, reasonOther: entry.reasonOther };
    const covered = await coveredCheck(req, { startAt: w.startAt, endAt: w.endAt }, info);
    if (covered.stop) return res.status(covered.stop.status).json(covered.stop.body);

    const saved = await FacultyStatusEntry.create({
      ...entry, facultyId: req.user.userId, isNotice: true,
      makeUpInfo: String(b.makeUpInfo || '').trim().slice(0, 300),
    });
    await appendHistoryEvent({
      userId: req.user.userId, eventType: 'NOTICE_POSTED', ...appendActor(req),
      details: { type: saved.type, startAt: saved.startAt, endAt: saved.endAt, reason: saved.reason },
    });
    const settled = await settleAfterSave(req, covered, info, saved);
    await recheckOffers(req.user.userId, appendActor(req)); // an offered time inside the meeting or leave is withdrawn
    res.status(201).json({ ...saved.toObject(), settled });
  } catch (err) {
    res.status(500).json({ error: 'Error posting notice' });
  }
});

// My notices that have not ended yet, soonest first.
router.get('/notices/mine', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const list = await FacultyStatusEntry.find({ facultyId: req.user.userId, isNotice: true, endAt: { $gt: new Date() } })
      .sort({ startAt: 1 }).lean();
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: 'Error loading notices' });
  }
});

// 15. GET ROUTE: Fetch appointments for one specific student
// NOTE: previously matched by studentName (string), which meant two students sharing the
// same name could see each other's appointments. Now scoped to the actual account's ID.
// ---- Appeals -------------------------------------------------------------------------------
// Students appeal a missed / cancelled consultation to the faculty member; faculty appeal theirs to the Dean.
const APPEALABLE = {
  STUDENT: ['MISSED (STUDENT)', 'CANCELLED BY STUDENT'],
  FACULTY: ['MISSED (FACULTY)', 'CANCELLED BY FACULTY'],
};

// A reason is a record only (no review). A student's reason goes to the professor. The professor's reason (a Dean who takes
// consultations counts as the professor for his own appointments) goes to the STUDENT, so they know why it was cancelled or missed.
router.post('/appointment/:id/appeal', requireAuth(['STUDENT', 'FACULTY', 'DEAN']), async (req, res) => {
  try {
    const apt = await Appointment.findById(req.params.id);
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    const role = req.user.role === 'STUDENT' ? 'STUDENT' : 'FACULTY'; // which side of the consultation this person is on
    const mine = role === 'FACULTY'
      ? String(apt.facultyId) === String(req.user.userId)
      : String(apt.studentId) === String(req.user.userId);
    if (!mine) return res.status(403).json({ error: 'Forbidden' });
    if (!APPEALABLE[role].includes(apt.status)) {
      return res.status(400).json({ error: 'Only a missed or cancelled consultation can have a reason added.' });
    }
    if (apt.appeal && apt.appeal.status) return res.status(400).json({ error: 'You already added a reason for this consultation.' });
    const reason = String(req.body.reason || '').trim().slice(0, 300);
    if (!reason) return res.status(400).json({ error: 'Please select or enter a reason.' });

    apt.appeal = { by: role, reason, status: 'SUBMITTED', submittedAt: new Date() }; // record only: no accept/reject review
    await apt.save();
    await appendAppointmentHistory(apt, 'APPEAL_SUBMITTED', { ...appendActor(req), details: { appealBy: role } });

    const when = `${fmtDate(apt.date)} at ${fmtTime(apt.time)}`;
    if (role === 'STUDENT') {
      await notify(apt.facultyId, { type: 'APPEAL', title: 'Student reason', message: `${apt.studentName} added a reason for the missed or cancelled consultation on ${when}. Reason: ${reason}`, appointmentId: apt._id });
    } else {
      const me = await User.findById(req.user.userId).select('name');
      await notify(await resolveStudentId(apt), { type: 'APPOINTMENT_UPDATE', title: 'Reason from your instructor', message: `${me ? me.name : 'Your instructor'} added a reason for the missed or cancelled consultation on ${when}. Reason: ${reason}`, appointmentId: apt._id });
    }
    res.json({ message: 'Reason submitted.', appointment: apt });
  } catch (error) {
    res.status(500).json({ error: 'Server error submitting the reason.' });
  }
});

// The Dean switches student consultation requests on or off, and sets the weekly limit per student (default 5).
router.get('/dean/consultation-settings', requireAuth(['DEAN']), async (req, res) => {
  try {
    const me = await User.findById(req.user.userId).select('acceptsConsultations weeklyRequestLimit').lean();
    res.json({ acceptsConsultations: !!(me && me.acceptsConsultations), weeklyRequestLimit: (me && me.weeklyRequestLimit) || 5 });
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching your consultation settings.' });
  }
});

router.patch('/dean/consultation-settings', requireAuth(['DEAN']), async (req, res) => {
  try {
    const set = {};
    if (req.body.acceptsConsultations !== undefined) {
      if (typeof req.body.acceptsConsultations !== 'boolean') return res.status(400).json({ error: 'acceptsConsultations must be true or false.' });
      set.acceptsConsultations = req.body.acceptsConsultations;
    }
    if (req.body.weeklyRequestLimit !== undefined) {
      const n = Number(req.body.weeklyRequestLimit);
      if (!Number.isInteger(n) || n < 1 || n > 20) return res.status(400).json({ error: 'The weekly limit must be a whole number from 1 to 20.' });
      set.weeklyRequestLimit = n;
    }
    const me = await User.findById(req.user.userId).select('weeklyRequestLimit');
    if (set.acceptsConsultations === true && !set.weeklyRequestLimit && !me.weeklyRequestLimit) set.weeklyRequestLimit = 5;
    const updated = await User.findByIdAndUpdate(req.user.userId, { $set: set }, { new: true }).select('acceptsConsultations weeklyRequestLimit').lean();
    res.json({ acceptsConsultations: !!updated.acceptsConsultations, weeklyRequestLimit: updated.weeklyRequestLimit || 5 });
  } catch (error) {
    res.status(500).json({ error: 'Server error saving your consultation settings.' });
  }
});

router.get('/appointments/student/:studentId', requireAuth(['STUDENT','ADMIN','DEAN']), ownerOrStaff(r => r.params.studentId), async (req, res) => {
  try {
    const appointments = await Appointment.find({ studentId: req.params.studentId })
      .populate('facultyId', 'name')
      .sort({ createdAt: -1 });
    res.json(appointments);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching student appointments' });
  }
});

// One appointment, for the details drawer that a notification link opens (?apt=<id>).
// Answers 404 both when the id does not exist and when it is not yours, so it cannot be used to find out which ids exist.
router.get('/appointment/:id', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    if (!isObjectIdHex(req.params.id)) return res.status(404).json({ error: 'Appointment not found.' });
    const apt = await Appointment.findById(req.params.id).populate('facultyId', 'name').lean();
    if (!apt || !canViewAppointment(req.user, apt)) return res.status(404).json({ error: 'Appointment not found.' });
    res.json(apt);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching the appointment.' });
  }
});

// Faculty sets/updates their consultation hours
// const timeToMinutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

router.post('/consultation-hours', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const { hours } = req.body; // [{ dayOfWeek, startTime, endTime }, ...]
    const facultyId = req.user.userId; // always the logged-in faculty, never trust the body

    // Consultation hours are Monday to Friday only (a weekend class may exist, a weekend consultation may not).
    if (!Array.isArray(hours) || hours.length > 60 || hours.some(h => !isConsultationDay(parseDay(h && h.dayOfWeek)))) {
      return res.status(400).json({ error: 'Consultation hours are only available Monday to Friday.' });
    }

    // Doc 1: this replaces the official hours of the semester shown today. A semester with Set A / Set B weeks is
    // saved through the batch editor instead (this form has no week sets).
    // Also refused while Set A / Set B is off with a set on standby: replacing every row would delete the standby hours.
    const sem = await editableSemesterFor(facultyId);
    const mode = await semesterModeOf(facultyId, sem.semesterKey);
    if (mode.alternation || mode.keepSet) {
      return res.status(409).json({ error: 'This semester uses Set A / Set B weeks. Save consultation hours in the schedule editor.' });
    }

    // Each block: 30-minute grid, 7:00 AM - 7:00 PM, end after start (the shared rule, utils/scheduleRules.js).
    const clean = [];
    for (const h of hours) {
      const r = validateEntryShape('consultation', { ...h, weekSet: 'ALL' });
      if (!r.ok) return res.status(400).json({ error: r.error });
      clean.push(r.value);
    }

    // 1. Total must be exactly 4 hours (240 minutes)
    const totalMinutes = clean.reduce((sum, h) => sum + (timeToMinutes(h.endTime) - timeToMinutes(h.startTime)), 0);
    const totalError = hoursTotalError(req.user.role, totalMinutes);
    if (totalError) return res.status(400).json({ error: totalError });

    // The blocks may not overlap each other.
    const typed = clean.map(h => ({ ...h, type: 'consultation' }));
    const [pair] = findConflicts(typed);
    if (pair) return res.status(400).json({ error: `${describeEntry(typed[pair[0]])} overlaps ${describeEntry(typed[pair[1]])}.` });
    // Doc 4: this replaces the official hours of the schedule tab in use today.
    const schedule = await loadDatedSchedule(facultyId);
    const setId = schedule.weekFor(manilaNow().dateStr).setId;
    const tab = schedule.forSet(setId);

    // 2. None of these blocks may overlap the faculty's own teaching schedule
    // (same tab; the day is compared as a number now, so a day sent as text can no longer slip past)
    const teachingSchedule = tab.classes;
    for (const block of typed) {
      if (teachingSchedule.some(cls => entriesConflict(cls, block))) {
        return res.status(400).json({ error: `Consultation block on ${DAY_LABELS[block.dayOfWeek]} overlaps your teaching schedule.` });
      }
    }

    const previous = tab.official;
    await ConsultationHours.deleteMany({ facultyId, _id: { $in: previous.map(h => h._id) } });
    const created = await ConsultationHours.insertMany(clean.map(h => ({ ...h, facultyId, ...withSemester(sem.semesterKey), ...withTab(setId) })));
    await touchSemester(facultyId, sem.semesterKey);
    await appendHistoryEvent({
      userId: facultyId, eventType: 'CONSULTATION_HOURS_REPLACED',
      ...appendActor(req),
      details: {
        previous: previous.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime })),
        current: created.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime })),
      },
    });
    await recheckOffers(facultyId, appendActor(req)); // an offered time outside the new hours is withdrawn
    res.json({ message: 'Consultation hours saved.', hours: created });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// =========================================================================
// === CALENDAR NOTES (private, one-off, date-specific) ====================
// =========================================================================
// Body: { date: 'YYYY-MM-DD', startTime: 'HH:MM', endTime: 'HH:MM', text }
// Notes may not overlap that weekday's fixed teaching blocks or consultation hours.
const validateNote = async (facultyId, { date, startTime, endTime, text }) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || isNaN(new Date(date + 'T00:00:00Z')))
    return 'A valid date (YYYY-MM-DD) is required.';
  if (!/^\d{2}:\d{2}$/.test(startTime || '') || !/^\d{2}:\d{2}$/.test(endTime || ''))
    return 'Start and end time (HH:MM) are required.';
  if (timeToMinutes(endTime) <= timeToMinutes(startTime))
    return 'End time must be after start time.';
  if (!text || !String(text).trim()) return 'Note text is required.';
  if (String(text).length > 500) return 'Note must be 500 characters or fewer.';

  // Weekday of the specific date, timezone-safe. 0=Sun ... 6=Sat (matches Schedule/ConsultationHours).
  const dayOfWeek = new Date(date + 'T00:00:00Z').getUTCDay();
  // Doc 4: the schedule tab in use on that date.
  const onDate = await entriesOn(facultyId, date);
  const fixed = [...onDate.classes, ...onDate.official].filter(b => Number(b.dayOfWeek) === dayOfWeek);
  const conflict = fixed.some(b =>
    timeToMinutes(startTime) < timeToMinutes(b.endTime) &&
    timeToMinutes(b.startTime) < timeToMinutes(endTime)
  );
  return conflict ? 'This time overlaps a class or consultation hours block.' : null;
};

// List all notes for a faculty member
router.get('/notes/:facultyId', requireAuth(['FACULTY', 'DEAN']), ownerOnly(r => r.params.facultyId), async (req, res) => {
  try {
    const notes = await CalendarNote.find({ facultyId: req.params.facultyId }).sort({ date: 1, startTime: 1 });
    res.json(notes);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching notes.' });
  }
});

// Create a note
router.post('/notes/:facultyId', requireAuth(['FACULTY', 'DEAN']), ownerOnly(r => r.params.facultyId), async (req, res) => {
  try {
    const { facultyId } = req.params;
    const { date, startTime, endTime, text } = req.body;
    const problem = await validateNote(facultyId, { date, startTime, endTime, text });
    if (problem) return res.status(400).json({ error: problem });

    const note = await CalendarNote.create({ facultyId, date, startTime, endTime, text: String(text).trim() });
    res.json({ message: 'Note added.', note });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Edit a note (:id is the NOTE id here)
router.put('/notes/:id', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const note = await CalendarNote.findOne({ _id: req.params.id, facultyId: req.user.userId });
    if (!note) return res.status(404).json({ error: 'Note not found.' });

    const { date, startTime, endTime, text } = req.body;
    const problem = await validateNote(note.facultyId, { date, startTime, endTime, text });
    if (problem) return res.status(400).json({ error: problem });

    Object.assign(note, { date, startTime, endTime, text: String(text).trim() });
    await note.save();
    res.json({ message: 'Note updated.', note });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Delete a note (:id is the NOTE id)
router.delete('/notes/:id', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    await CalendarNote.findOneAndDelete({ _id: req.params.id, facultyId: req.user.userId });
    res.json({ message: 'Note removed.' });
  } catch (error) {
    res.status(500).json({ error: 'Server error deleting note.' });
  }
});

router.get('/faculty/:id/public-schedule', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const date = readDate(req);
    if (!date) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    // Doc 4: the schedule tab in use in the week of ?date= (default today).
    const { classes, official: consultHours } = await weekPatternOn(req.params.id, date);

    // Class blocks: strip subject/room entirely, just mark the hours as unavailable
    const publicClasses = classes.map(c => ({
      dayOfWeek: c.dayOfWeek,
      startTime: c.startTime,
      endTime: c.endTime,
      weekSet: c.weekSet || 'ALL',
      label: 'Class (Unavailable)'
    }));

    // Consultation blocks: these are exactly what students need to see in full
    const publicConsult = consultHours.map(c => ({
      dayOfWeek: c.dayOfWeek,
      startTime: c.startTime,
      endTime: c.endTime,
      weekSet: c.weekSet || 'ALL',
      label: 'Consultation Hours (Book Here)'
    }));

    res.json([...publicClasses, ...publicConsult]);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching schedule.' });
  }
});

// Complete a consultation and record the log entry (digital sign-off)
router.patch('/appointment/:id/complete', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const interventionValue = String(req.body.interventionTaken ?? '').trim();
    if (!interventionValue) {
      return res.status(400).json({ error: 'Select or enter the intervention / action taken.' });
    }
    const apt = await Appointment.findOne({ _id: req.params.id, facultyId: req.user.userId });
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    // The case presented is the student's Purpose of Meeting and is not editable: the body value is ignored.
    const caseValue = String(apt.reason ?? '').trim();
    if (!caseValue) return res.status(400).json({ error: 'This appointment has no purpose of meeting to record.' });
    // A consultation marked as missed (by the faculty member, the student or the system) can still be signed off as
    // completed if it did take place, but only for CORRECTION_HOURS after the miss was marked.
    const wasMissed = apt.status === 'MISSED (STUDENT)' || apt.status === 'MISSED (FACULTY)';
    // A consultation marked missed (by the student, the faculty member or the system) cannot be saved to the log.
    if (wasMissed) {
      return res.status(400).json({ error: 'A consultation marked as missed cannot be saved to the Consultation Log.' });
    }
    if (apt.status !== 'APPROVED') {
      return res.status(400).json({ error: 'Only approved consultations can be completed.' });
    }
    if (wasMissed && !canCorrectMiss(apt)) {
      return res.status(400).json({ error: `A missed consultation can only be corrected within ${CORRECTION_HOURS} hours of being marked missed.` });
    }
    if (apt.completedAt) {
      return res.status(400).json({ error: 'This consultation has already been signed off and cannot be edited.' });
    }
    // An upcoming consultation cannot be saved to the log before it starts.
    if (!hasStarted(apt)) {
      return res.status(400).json({ error: 'This consultation has not started yet. You can save it once its scheduled time has arrived.' });
    }

    const done = await transition(Appointment, apt._id, ['APPROVED', 'MISSED (STUDENT)', 'MISSED (FACULTY)'], {
      casePresented: caseValue, interventionTaken: interventionValue, status: 'COMPLETED', completedAt: new Date(),
      ...(wasMissed ? { correctedAt: new Date(), correctedFrom: apt.status } : {}),
    }, { completedAt: { $exists: false } });
    if (!done) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(done, 'CONSULTATION_COMPLETED', {
      ...appendActor(req), details: { fromStatus: apt.status, toStatus: done.status },
    });

    await notify(await resolveStudentId(apt), {
      type: 'CONSULTATION_LOGGED',
      title: 'Consultation completed',
      message: wasMissed
        ? `Your consultation on ${fmtDate(apt.date)} was logged and signed off by your instructor. It is no longer counted as ${apt.status === 'MISSED (STUDENT)' ? 'Missed by Student' : 'Missed by Faculty'}.`
        : `Your consultation on ${fmtDate(apt.date)} was logged and signed off by your instructor.`,
      appointmentId: apt._id,
    });

    res.json({ message: 'Consultation logged and signed off.', appointment: done });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Edit the two consultation-log fields after sign-off. Only the owning faculty member may update them.
router.patch('/appointment/:id/consultation-log', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const apt = await Appointment.findOne({
      _id: req.params.id,
      facultyId: req.user.userId,
      status: 'COMPLETED',
    }).populate('studentId', 'gender');
    if (!apt) return res.status(404).json({ error: 'Completed consultation not found.' });

    // Only the intervention can be changed afterwards. The case presented stays as signed off (the Purpose of Meeting).
    const interventionTaken = String(req.body.interventionTaken ?? '').trim();
    if (!interventionTaken) {
      return res.status(400).json({ error: 'Select or enter the intervention / action taken.' });
    }
    apt.casePresented = apt.casePresented || apt.reason;
    apt.interventionTaken = interventionTaken;
    await apt.save();
    await appendAppointmentHistory(apt, 'CONSULTATION_LOG_UPDATED', appendActor(req));

    res.json({ message: 'Consultation log updated.', appointment: apt });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Could not update consultation log.' });
  }
});

// Faculty cancels an APPROVED consultation (counted as "CANCELLED BY FACULTY" in the reports)
router.patch('/appointment/:id/cancel', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const apt = await Appointment.findOne({ _id: req.params.id, facultyId: req.user.userId });
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    if (apt.status !== 'APPROVED') {
      return res.status(400).json({ error: 'Only approved consultations can be cancelled. Use Reject for pending requests.' });
    }
    // Once the day is over it can no longer be cancelled: it is either signed off or missed.
    if (apt.date < manilaNow().dateStr) {
      return res.status(400).json({ error: 'This consultation date has already passed.' });
    }
    if (hoursUntil(apt.date, apt.time) < CANCEL_CUTOFF_HOURS) {
      return res.status(400).json({ error: 'Approved appointments can only be cancelled up to 1 hour before the scheduled time.' });
    }
    const reason = String(req.body.reason || '').trim().slice(0, 300);
    if (!reason) return res.status(400).json({ error: 'Please select or enter a reason.' });
    const cancelled = await transition(Appointment, apt._id, 'APPROVED', { status: 'CANCELLED BY FACULTY', cancelReason: reason });
    if (!cancelled) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(cancelled, 'APPOINTMENT_STATUS_CHANGED', {
      ...appendActor(req), details: { fromStatus: apt.status, toStatus: cancelled.status },
    });

    const faculty = await User.findById(req.user.userId).select('name');
    await notify(await resolveStudentId(apt), {
      type: 'APPOINTMENT_UPDATE',
      title: 'Consultation cancelled by instructor',
      message: `${faculty ? faculty.name : 'Your instructor'} cancelled your consultation on ${fmtDate(apt.date)} at ${fmtTime(apt.time)}.${reason ? ` Reason: ${reason}` : ''}`,
      appointmentId: apt._id,
    });
    res.json({ message: 'Consultation cancelled.', appointment: cancelled });
  } catch (error) {
    res.status(500).json({ error: 'Server error cancelling consultation.' });
  }
});

// Cancel several appointments at once (panelist rule 3.3). Students cancel their own open requests and
// appointments; faculty cancel approved appointments and decline pending requests. One reason covers all.
// Each appointment is checked on its own; the ones that cannot be cancelled are reported back, not failed.
router.post('/appointments/bulk-cancel', requireAuth(['STUDENT', 'FACULTY', 'DEAN']), async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))] : [];
    const reason = String(req.body.reason || '').trim().slice(0, 300);
    if (!ids.length) return res.status(400).json({ error: 'Select at least one appointment.' });
    if (ids.length > MAX_BULK) return res.status(400).json({ error: `You can cancel up to ${MAX_BULK} at a time.` });
    if (!reason) return res.status(400).json({ error: 'Please select or enter a reason.' });

    const me = await User.findById(req.user.userId).select('name');
    const role = req.user.role === 'DEAN' ? 'FACULTY' : req.user.role; // a Dean cancels his own consultations like faculty do
    const cancelled = [];
    const skipped = [];
    for (const id of ids) {
      const apt = mongoose.isValidObjectId(id) ? await Appointment.findById(id) : null;
      const d = bulkCancelDecision({ role, userId: req.user.userId, userName: me && me.name, apt, nowMs: Date.now() });
      if (!d.ok) { skipped.push({ id, reason: d.reason }); continue; }

      const moved = await transition(Appointment, apt._id, apt.status, { status: d.newStatus, cancelReason: reason });
      if (!moved) { skipped.push({ id, reason: 'Just updated by someone else.' }); continue; }
      await appendAppointmentHistory(moved, 'APPOINTMENT_STATUS_CHANGED', {
        ...appendActor(req), details: { fromStatus: apt.status, toStatus: moved.status },
      });
      cancelled.push(id);

      const when = `${fmtDate(apt.date)} at ${fmtTime(apt.time)}`;
      if (role === 'STUDENT') {
        await notify(apt.facultyId, { type: 'APPOINTMENT_UPDATE', title: 'Consultation cancelled by student', message: `${apt.studentName} cancelled the consultation on ${when}. Reason: ${reason}`, appointmentId: apt._id });
      } else {
        const verb = d.newStatus === 'REJECTED' ? 'declined' : 'cancelled';
        await notify(await resolveStudentId(apt), { type: 'APPOINTMENT_UPDATE', title: `Consultation ${verb}`, message: `${me ? me.name : 'Your instructor'} ${verb} your consultation on ${when}. Reason: ${reason}`, appointmentId: apt._id });
      }
    }
    res.json({ message: `${cancelled.length} cancelled${skipped.length ? `, ${skipped.length} could not be cancelled` : ''}.`, cancelled, skipped });
  } catch (error) {
    console.error('Bulk cancel error:', error.message);
    res.status(500).json({ error: 'Server error cancelling the appointments.' });
  }
});

// Faculty marks the consultation as Missed by Student (stored as "MISSED (STUDENT)"; the route name is kept)
router.patch('/appointment/:id/no-show', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const apt = await Appointment.findOne({ _id: req.params.id, facultyId: req.user.userId });
    if (!apt) return res.status(404).json({ error: 'Appointment not found.' });
    if (apt.status !== 'APPROVED') {
      return res.status(400).json({ error: 'Only approved consultations can be marked as Missed by Student.' });
    }
    // Not before the grace period after the start has passed (Philippine time)
    if (!canMarkMissed(apt)) {
      const opens = manilaNow(missOpensAt(apt)).hhmm;
      return res.status(400).json({ error: `A consultation can be marked as missed ${MISS_GRACE_MINUTES} minutes after its start, from ${fmtTime(opens)}.` });
    }
    // Like a cancellation, a miss needs a reason, and the student sees it.
    const reason = cleanReason(req.body && req.body.reason);
    if (!reason) return res.status(400).json({ error: 'Please select or enter a reason.' });
    const marked = await transition(Appointment, apt._id, 'APPROVED', { status: 'MISSED (STUDENT)', missedAt: new Date(), missReason: reason, missedBy: 'FACULTY' });
    if (!marked) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(marked, 'APPOINTMENT_STATUS_CHANGED', {
      ...appendActor(req), details: { fromStatus: apt.status, toStatus: marked.status },
    });

    await notify(await resolveStudentId(apt), {
      type: 'APPOINTMENT_UPDATE',
      title: 'Consultation marked Missed by Student',
      message: `You did not attend your consultation on ${fmtDate(apt.date)} at ${fmtTime(apt.time)}. Reason from your instructor: ${reason} If something prevented you, you can add your own reason in CCIS Sync.`,
      appointmentId: apt._id,
    });
    res.json({ message: 'Marked as Missed by Student.', appointment: marked });
  } catch (error) {
    res.status(500).json({ error: 'Server error marking as Missed by Student.' });
  }
});

// Fetch a faculty member's consultation log (completed entries, oldest first like the paper form)
// The student reports that the instructor did not show up: the consultation becomes Missed by Faculty
// (stored as "MISSED (FACULTY)"). Allowed 30 minutes after the start; a reason is required and the faculty member sees it.
router.patch('/appointment/:id/faculty-missed', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = mongoose.isValidObjectId(req.params.id) ? await Appointment.findById(req.params.id) : null;
    const me = await User.findById(req.user.userId).select('name');
    const d = reportDecision({ apt, userId: req.user.userId, userName: me && me.name, reason: req.body && req.body.reason });
    if (!d.ok) return res.status(d.status).json({ error: d.error });

    const marked = await transition(Appointment, apt._id, 'APPROVED', { status: 'MISSED (FACULTY)', missedAt: new Date(), missReason: d.reason, missedBy: 'STUDENT' });
    if (!marked) return res.status(409).json({ error: CHANGED_MESSAGE });
    await appendAppointmentHistory(marked, 'APPOINTMENT_STATUS_CHANGED', {
      ...appendActor(req), details: { fromStatus: apt.status, toStatus: marked.status },
    });

    await notify(apt.facultyId, {
      type: 'APPOINTMENT_UPDATE',
      title: 'Consultation marked Missed by Faculty',
      message: `${apt.studentName} reported that the consultation on ${fmtDate(apt.date)} at ${fmtTime(apt.time)} did not take place. Reason from the student: ${d.reason}`,
      appointmentId: apt._id,
    });
    res.json({ message: 'Reported as Missed by Faculty.', appointment: marked });
  } catch (error) {
    res.status(500).json({ error: 'Server error reporting the missed consultation.' });
  }
});

router.get('/consultation-log/:facultyId', requireAuth(['FACULTY','ADMIN','DEAN']), ownerOrStaff(r => r.params.facultyId), async (req, res) => {
  try {
    const log = await Appointment.find({ 
      facultyId: req.params.facultyId, 
      status: 'COMPLETED' 
    }).populate('studentId', 'gender').sort({ completedAt: 1 });
    res.json(log);
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching consultation log.' });
  }
});

// Anyone can check a faculty member's declared hours (students need this to book)
// Doc 4: the official hours of the schedule tab in use in the week of ?date= (default today).
router.get('/consultation-hours/:facultyId', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    const date = readDate(req);
    if (!date) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    res.json((await weekPatternOn(req.params.facultyId, date)).official.sort(byDayTime));
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching consultation hours.' });
  }
});

// =========================================================================
// === NOTIFICATIONS (each user only ever sees their own) ==================
// =========================================================================
router.get('/notifications', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const userId = req.user.userId;
    // Doc 3 Q7: "This week only" hours that have ended get their notice here too (the hourly job may have been asleep).
    if (['FACULTY', 'DEAN'].includes(req.user.role)) await notifyEndedAddedHours(userId);
    const [items, unreadCount] = await Promise.all([
      Notification.find({ userId }).sort({ createdAt: -1 }).limit(30),
      Notification.countDocuments({ userId, read: false }),
    ]);
    res.json({ unreadCount, items });
  } catch (error) {
    res.status(500).json({ error: 'Server error fetching notifications.' });
  }
});

router.patch('/notifications/read-all', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    await Notification.updateMany({ userId: req.user.userId, read: false }, { $set: { read: true } });
    res.json({ message: 'All notifications marked as read.' });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating notifications.' });
  }
});

// ======================================================================
// MAILBOX: delete notifications (the bell's X and "Clear all" buttons)
// ======================================================================
router.delete('/notifications/:id', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    await Notification.deleteOne({ _id: req.params.id, userId: req.user.userId });
    res.json({ message: 'Notification deleted.' });
  } catch (error) { res.status(500).json({ error: 'Server error deleting notification.' }); }
});

router.delete('/notifications', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    await Notification.deleteMany({ userId: req.user.userId });
    res.json({ message: 'All notifications deleted.' });
  } catch (error) { res.status(500).json({ error: 'Server error clearing notifications.' }); }
});

router.patch('/notifications/:id/read', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    await Notification.updateOne({ _id: req.params.id, userId: req.user.userId }, { $set: { read: true } });
    res.json({ message: 'Marked as read.' });
  } catch (error) {
    res.status(500).json({ error: 'Server error updating notification.' });
  }
});

// =========================================================================
// === EMAIL VERIFICATION ===
// =========================================================================

// Confirms the token from the verification email and activates the account.
router.get('/verify-email/:token', async (req, res) => {
  try {
    const hashedToken = crypto.createHash('sha256').update(req.params.token).digest('hex');

    const user = await User.findOne({
      verificationToken: hashedToken,
      verificationTokenExpires: { $gt: Date.now() }
    }).select('+verificationToken +verificationTokenExpires');

    if (!user) {
      return res.status(400).json({ error: 'This verification link is invalid or has expired.' });
    }

    user.isVerified = true;
    user.verificationToken = undefined;
    user.verificationTokenExpires = undefined;
    await user.save();

    res.json({ message: 'Email verified! You can now log in.' });
  } catch (error) {
    res.status(500).json({ error: 'Server error verifying email.' });
  }
});

// =========================================================================
// === RESEND VERIFICATION EMAIL ===
// =========================================================================

// For accounts that registered but never got a working link (lost email, SMTP not set up yet,
// link expired). Always replies with the same neutral message whether or not the email belongs
// to an account, so it can't be used to find out who is registered.
const resendVerificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Too many requests. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false
});

router.post('/resend-verification', resendVerificationLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email: (email || '').toLowerCase() })
      .select('+verificationToken +verificationTokenExpires');

    // Accounts still waiting for Admin approval are skipped: they get their email on approval.
    let devLink;
    if (user && !user.isVerified && user.accountStatus !== 'PENDING_APPROVAL') {
      const link = await issueVerificationLink(user); // the old link stops working
      const result = await sendVerificationEmail(user.email, link);
      // Local development only (no SMTP set up): show the link on the page instead of the terminal.
      if (result && result.preview) devLink = link;
    }

    res.json({ message: 'If that account exists and still needs verification, a new link has been sent.', ...(devLink ? { devLink } : {}) });
  } catch (error) {
    res.status(500).json({ error: 'Could not send the email. Please try again later.' });
  }
});

// ======================================================================
// DEAN: EXECUTIVE BROADCAST
// A pinned message pushed to every Student/Faculty dashboard banner
// and their notification mailbox. Only DEAN can create/end them.
// ======================================================================

const broadcastStatus = (b, now = new Date()) =>
  b.endedAt ? 'ENDED' : (new Date(b.expiresAt) <= now ? 'EXPIRED' : 'ACTIVE');

// Dean sends a broadcast
router.post('/broadcasts', requireAuth(['DEAN']), async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const message = String(req.body.message || '').trim();
    const audience = req.body.audience || 'ALL';
    const priority = req.body.priority || 'URGENT';
    const minutes = Number(req.body.durationMinutes);

    if (!title || title.length > 120) return res.status(400).json({ error: 'Title is required (max 120 characters).' });
    if (!message || message.length > 1000) return res.status(400).json({ error: 'Message is required (max 1000 characters).' });
    if (!['ALL', 'STUDENT', 'FACULTY'].includes(audience)) return res.status(400).json({ error: 'Invalid audience.' });
    if (!['URGENT', 'NOTICE'].includes(priority)) return res.status(400).json({ error: 'Invalid priority.' });
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 20160) {
      return res.status(400).json({ error: 'Duration must be between 15 minutes and 14 days.' });
    }

    const dean = await User.findById(req.user.userId).select('name');
    const broadcast = await Broadcast.create({
      title, message, audience, priority,
      expiresAt: new Date(Date.now() + minutes * 60 * 1000),
      createdBy: req.user.userId,
      createdByName: dean ? dean.name : 'Office of the Dean',
    });

    const roles = audience === 'ALL' ? ['STUDENT', 'FACULTY'] : [audience];
    const recipients = await User.countDocuments({ role: { $in: roles }, accountStatus: 'ACTIVE' });
    for (const role of roles) {
      await notifyRole(role, { type: 'DEAN_BROADCAST', title: `Dean's Office: ${title}`, message });
    }

    res.status(201).json({ broadcast, recipients });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error sending broadcast.' });
  }
});

// Active broadcasts for the current user's role (Student/Faculty banner feed)
router.get('/broadcasts/active', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const now = new Date();
    const list = await Broadcast.find({
      audience: { $in: ['ALL', req.user.role] },
      endedAt: null,
      expiresAt: { $gt: now },
    }).sort({ createdAt: -1 });
    const out = list
      .map(b => ({
        _id: b._id, title: b.title, message: b.message, priority: b.priority,
        createdByName: b.createdByName, createdAt: b.createdAt, expiresAt: b.expiresAt,
      }))
      .sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'URGENT' ? -1 : 1));
    res.json(out);
  } catch (error) { res.status(500).json({ error: 'Server error fetching broadcasts.' }); }
});

// Dean: history of all broadcasts
router.get('/broadcasts', requireAuth(['DEAN']), async (req, res) => {
  try {
    const now = new Date();
    const list = await Broadcast.find({}).sort({ createdAt: -1 }).limit(50);
    res.json(list.map(b => ({ ...(b.toObject ? b.toObject() : b), status: broadcastStatus(b, now) })));
  } catch (error) { res.status(500).json({ error: 'Server error fetching broadcast history.' }); }
});

// Dean: end a broadcast early
router.patch('/broadcasts/:id/end', requireAuth(['DEAN']), async (req, res) => {
  try {
    const b = await Broadcast.findById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Broadcast not found.' });
    if (!b.endedAt) { b.endedAt = new Date(); await b.save(); }
    res.json({ message: 'Broadcast ended.' });
  } catch (error) { res.status(500).json({ error: 'Server error ending broadcast.' }); }
});

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'The file exceeds the 2 MB limit.' });
    if (error.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Only .xlsx and .csv files are accepted.' });
  }
  next(error);
});

module.exports = router;
