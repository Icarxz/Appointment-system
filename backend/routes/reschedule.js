// CCIS Sync 17: a faculty member or Dean offers a new time for an approved consultation appointment, and the student
// answers. Rules and wording: utils/reschedule.js. Mounted at /api/faculty (server.js), next to routes/faculty.js.
const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const FacultyStatusEntry = require('../models/FacultyStatusEntry');
const { requireAuth } = require('../middleware/auth');
const { notify, resolveStudentId } = require('../utils/notify');
const { appendAppointmentHistory } = require('../utils/historyEvents');
const { manilaDate } = require('../utils/manilaTime');
const { entriesOn } = require('../utils/scheduleResolver');
const { transition, CHANGED_MESSAGE } = require('../utils/statusTransition');
const { BOOKING_BLOCKING, blocksBooking } = require('../utils/facultyStatus');
const { checkWeeklyLimit, limitMessage, weekBounds, COUNTED_STATUSES } = require('../utils/weeklyLimit');
const { CANCEL_CUTOFF_HOURS } = require('../utils/appointmentTime');
const R = require('../utils/reschedule');
const faculty = require('./faculty'); // loadSlots, isPartTime

const router = express.Router();
const appendActor = (req) => ({ actorId: req.user.userId, actorRole: req.user.role });
const hoursUntil = (date, time) => (manilaDate(date, time).getTime() - Date.now()) / 36e5;
const at = (a) => ({ date: a.date, time: a.time });
const isId = (id) => mongoose.isValidObjectId(id);
// A moved consultation starts over: its reminders and its "Did this take place?" prompt are sent again for the new time.
const MOVED_RESETS = { reminderSent: false, studentReminderSent: false, outcomePromptSent: false };
// History lines and notices come after the change is saved: one that fails is logged, never undoes it or stops the others.
const tell = async (step) => { try { await step(); } catch (error) { console.error('Reschedule notice failed:', error.message); } };
// A group's key is its first student's _id. When that student moves away, the others at the old time get a new key, so
// a student joining the old session is never matched with the moved appointment (join route: { $or: [groupId, _id] }).
async function releaseGroupKey(apt) {
  if (!apt.groupId || String(apt.groupId) !== String(apt._id)) return;
  await Appointment.updateMany({ groupId: apt.groupId, _id: { $ne: apt._id } }, { $set: { groupId: new mongoose.Types.ObjectId() } });
}

const NOT_FOUND = 'Appointment not found.';
const MSG = {
  notApproved: 'Only an approved consultation appointment can be given a new time.',
  tooLate: `It is too late to offer this new time: the student would have less than 1 hour to answer. Choose a later time, or cancel the consultation appointment.`,
  alreadyOffered: 'A new time was already offered for this consultation appointment. Wait for the student to answer.',
  noReason: 'Please enter a reason.',
  notFree: 'That time is not free. Please choose one of the times shown.',
  noOffer: 'There is no new time to answer for this consultation appointment.',
  lapsed: 'The time to answer has passed. Your consultation appointment stays at its old time.',
  takenSince: 'The new time offered is no longer free. Please decline it, then choose another time.',
  clash: 'You already have another consultation appointment or request at the new time offered. Please decline it, then choose another time.',
  noChoice: 'This consultation appointment is not waiting for you to choose another time.',
  tooLateToMove: 'It is too late to move this consultation appointment: it starts in less than 1 hour.',
  tooLateToCancel: 'Approved appointments can only be cancelled up to 1 hour before the scheduled time.',
};

// Leave and meetings the faculty posted close those hours (as for new requests): the whole length must be clear.
const blockedBy = (entries) => (date, time, duration) => {
  const start = manilaDate(date, time);
  return Boolean(blocksBooking(entries, start, new Date(start.getTime() + duration * 6e4)));
};

// The times this consultation can move to. The faculty member may offer consultation, added and vacant hours; the
// student may choose only consultation and added hours (CCIS Sync 15), and a part-time faculty member's class days.
// session: the appointments that move (the student, or a group's approved students); they do not block the times.
// The faculty member is offered only times that leave the student enough time to answer.
async function timesFor(apt, { byStudent, session = [apt] }) {
  const owner = await User.findById(apt.facultyId).select('role flaggedDate employmentType weeklyRequestLimit name');
  if (!owner) return { owner: null, times: [] };
  const { slots, forDate, appointments, blockers } = await faculty.loadSlots(owner._id, owner.flaggedDate, {
    partTime: byStudent && faculty.isPartTime(owner), includeVacant: !byStudent, exclude: session.map(a => String(a._id)),
  });
  const approved = appointments.filter(a => a.status === 'APPROVED');
  const times = R.choicesFor({ apt, slots, forDate, appointments: approved, consultOnly: byStudent, blocked: blockedBy(blockers) })
    .filter(t => byStudent || R.leavesTimeToAnswer(at(apt), t));
  return { owner, times };
}
// The approved students of this consultation's session (a group shares the date, time and group key).
const sessionOf = async (apt) => {
  const members = apt.groupId
    ? await Appointment.find({ groupId: apt.groupId, facultyId: apt.facultyId, status: 'APPROVED', date: apt.date, time: apt.time })
    : [apt];
  return members.some(m => String(m._id) === String(apt._id)) ? members : [...members, apt];
};

// The faculty member's own approved consultation (FACULTY or DEAN), or the student's own one.
const ownAsFaculty = (req) => (isId(req.params.id) ? Appointment.findOne({ _id: req.params.id, facultyId: req.user.userId }) : null);
const ownAsStudent = (req) => (isId(req.params.id) ? Appointment.findOne({ _id: req.params.id, studentId: req.user.userId }) : null);

// The times that can be offered (faculty member) or chosen after declining (student).
router.get('/appointment/:id/reschedule/times', requireAuth(['FACULTY', 'DEAN', 'STUDENT']), async (req, res) => {
  try {
    const byStudent = req.user.role === 'STUDENT';
    const apt = await (byStudent ? ownAsStudent(req) : ownAsFaculty(req));
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (apt.status !== 'APPROVED') return res.status(409).json({ error: MSG.notApproved });
    if (byStudent && !R.awaitsChoice(apt)) return res.status(409).json({ error: MSG.noChoice });
    const { times } = await timesFor(apt, { byStudent, session: byStudent ? [apt] : await sessionOf(apt) });
    res.json({ duration: Number(apt.duration) || 60, times });
  } catch (error) {
    res.status(500).json({ error: 'Server error loading the times.' });
  }
});

// The faculty member offers a new time. A group: every approved student of the session gets the same offer.
router.post('/appointment/:id/reschedule', requireAuth(['FACULTY', 'DEAN']), async (req, res) => {
  try {
    const apt = await ownAsFaculty(req);
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (apt.status !== 'APPROVED') return res.status(409).json({ error: MSG.notApproved });
    const body = req.body || {};
    const reason = R.cleanReason(body.reason);
    if (!reason) return res.status(400).json({ error: MSG.noReason });
    // The earliest the student could answer by is 1 hour before the old start; less than the minimum left: too late.
    if (!R.leavesTimeToAnswer(at(apt), at(apt))) return res.status(409).json({ error: MSG.tooLate });

    const members = await sessionOf(apt);
    if (members.some(m => R.isOfferOpen(m))) return res.status(409).json({ error: MSG.alreadyOffered });

    const { owner, times } = await timesFor(apt, { byStudent: false, session: members });
    const wanted = { date: body.date, time: body.time };
    const pick = times.find(t => t.date === wanted.date && t.time === wanted.time);
    if (!owner || !pick) {
      const tooSoon = typeof wanted.date === 'string' && typeof wanted.time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(wanted.date)
        && /^\d{2}:\d{2}$/.test(wanted.time) && !R.leavesTimeToAnswer(at(apt), wanted);
      return res.status(409).json({ error: tooSoon ? MSG.tooLate : MSG.notFree });
    }
    const expiresAt = R.offerDeadline(at(apt), pick);

    const key = new mongoose.Types.ObjectId();
    const offer = { state: R.OPEN, key, date: pick.date, time: pick.time, duration: pick.duration, reason, by: req.user.userId, offeredAt: new Date(), expiresAt };
    const ids = members.map(m => m._id);
    const written = await Appointment.updateMany(
      // an earlier offer that ran out but is not cleared yet by the lapse job does not stand in the way
      { _id: { $in: ids }, status: 'APPROVED', $or: [{ 'reschedule.state': { $ne: R.OPEN } }, { 'reschedule.expiresAt': { $lte: new Date() } }] },
      { $set: { reschedule: offer } },
    );
    if ((written.modifiedCount ?? written.nModified ?? ids.length) < ids.length) {
      await Appointment.updateMany({ 'reschedule.key': key }, { $unset: { reschedule: 1 } }); // someone changed one: undo all
      return res.status(409).json({ error: CHANGED_MESSAGE });
    }

    const message = R.messages.offered({ facultyName: owner.name || 'Your faculty member', original: at(apt), offered: pick, reason, deadline: expiresAt });
    for (const m of members) {
      await tell(() => appendAppointmentHistory(m, 'APPOINTMENT_RESCHEDULED', {
        ...appendActor(req), details: { action: 'OFFERED', fromDate: m.date, fromTime: m.time, toDate: pick.date, toTime: pick.time },
      }));
      await tell(async () => notify(await resolveStudentId(m), { type: 'APPOINTMENT_UPDATE', title: 'New time offered', message, appointmentId: m._id }));
    }
    // Students still waiting to join the session do not get the offer; their request stays at the old time and they are told.
    if (apt.groupId) {
      await tell(async () => {
        const waiting = await Appointment.find({ groupId: apt.groupId, facultyId: apt.facultyId, status: 'PENDING', date: apt.date, time: apt.time });
        const note = R.messages.pendingJoiner({ facultyName: owner.name || 'Your faculty member', original: at(apt), offered: pick });
        for (const w of waiting) {
          await tell(async () => notify(await resolveStudentId(w), { type: 'APPOINTMENT_UPDATE', title: 'Group session: new time offered', message: note, appointmentId: w._id }));
        }
      });
    }
    res.json({ message: 'New time offered. The student is asked to accept or decline.', offer, students: members.length });
  } catch (error) {
    console.error('Reschedule offer error:', error.message);
    res.status(500).json({ error: 'Server error offering the new time.' });
  }
});

// The student accepts: the consultation moves to the new time (still approved). Students of a group who accept form
// one group at the new time.
router.post('/appointment/:id/reschedule/accept', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownAsStudent(req);
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (!R.isOfferOpen(apt)) return res.status(409).json({ error: R.hasLapsed(apt) ? MSG.lapsed : MSG.noOffer });
    const offer = apt.reschedule;
    const target = { date: offer.date, time: offer.time, duration: Number(offer.duration) || 60 };

    // Still free for the faculty member? Leave out this offer's own hold and its other students (moved or not yet).
    const [day, rows, blockers, mine, owner] = await Promise.all([
      entriesOn(apt.facultyId, target.date),
      Appointment.find({ facultyId: apt.facultyId, status: 'APPROVED', $or: [{ date: target.date }, { 'reschedule.state': R.OPEN, 'reschedule.date': target.date }] }).lean(),
      FacultyStatusEntry.find({ facultyId: apt.facultyId, type: { $in: BOOKING_BLOCKING }, endAt: { $gt: new Date() } }).lean(),
      Appointment.find({ studentId: req.user.userId, status: { $in: ['PENDING', 'APPROVED'] }, date: target.date }).lean(),
      User.findById(apt.facultyId).select('flaggedDate').lean(),
    ]);
    if (owner && owner.flaggedDate === target.date) return res.status(409).json({ error: MSG.takenSince }); // out of office that day
    const others = R.withHeld(rows, { exceptKey: offer.key })
      .filter(a => a.date === target.date && String(a._id) !== String(apt._id) && String(a.groupId || '') !== String(offer.key)
        && String((a.reschedule && a.reschedule.key) || '') !== String(offer.key));
    if (!R.fitsAt({ ...target, day, appointments: others }) || blockedBy(blockers)(target.date, target.time, target.duration)) {
      return res.status(409).json({ error: MSG.takenSince });
    }
    if (R.studentClash(mine, apt, target)) return res.status(409).json({ error: MSG.clash });

    const moved = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'APPROVED', 'reschedule.state': R.OPEN, 'reschedule.key': offer.key },
      {
        $set: { date: target.date, time: target.time, duration: target.duration, ...MOVED_RESETS, ...(apt.groupId ? { groupId: offer.key } : {}) },
        $unset: { reschedule: 1, requestedTime: 1 },
      },
      { new: true },
    );
    if (!moved) return res.status(409).json({ error: CHANGED_MESSAGE });
    await tell(() => releaseGroupKey(apt));
    await tell(() => appendAppointmentHistory(moved, 'APPOINTMENT_RESCHEDULED', {
      ...appendActor(req), details: { action: 'ACCEPTED', fromDate: apt.date, fromTime: apt.time, toDate: moved.date, toTime: moved.time },
    }));
    await tell(() => notify(apt.facultyId, {
      type: 'APPOINTMENT_UPDATE', title: 'New time accepted', appointmentId: apt._id,
      message: R.messages.accepted({ studentName: apt.studentName, original: at(apt), offered: at(moved) }),
    }));
    res.json({ message: 'New time accepted.', appointment: moved });
  } catch (error) {
    console.error('Reschedule accept error:', error.message);
    res.status(500).json({ error: 'Server error accepting the new time.' });
  }
});

// The student declines: the old time stays; the student is then asked to choose another time or to cancel.
router.post('/appointment/:id/reschedule/decline', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownAsStudent(req);
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (!R.isOfferOpen(apt)) return res.status(409).json({ error: R.hasLapsed(apt) ? MSG.lapsed : MSG.noOffer });
    const offer = apt.reschedule;
    const declined = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'APPROVED', 'reschedule.state': R.OPEN, 'reschedule.key': offer.key },
      { $set: { 'reschedule.state': R.DECLINED, 'reschedule.answeredAt': new Date() } },
      { new: true },
    );
    if (!declined) return res.status(409).json({ error: CHANGED_MESSAGE });
    await tell(() => appendAppointmentHistory(declined, 'APPOINTMENT_RESCHEDULED', {
      ...appendActor(req), details: { action: 'DECLINED', fromDate: apt.date, fromTime: apt.time, toDate: offer.date, toTime: offer.time },
    }));
    await tell(() => notify(apt.facultyId, {
      type: 'APPOINTMENT_UPDATE', title: 'Offered time declined', appointmentId: apt._id,
      message: R.messages.declined({ studentName: apt.studentName, original: at(apt), offered: at(offer) }),
    }));
    res.json({ message: 'Offered time declined. Choose another time or cancel the consultation.', appointment: declined });
  } catch (error) {
    console.error('Reschedule decline error:', error.message);
    res.status(500).json({ error: 'Server error declining the offered time.' });
  }
});

// After declining, the student chooses an open time in the consultation hours: the consultation moves at once, still
// approved, and the faculty member is told. The student leaves the group, if there was one (alone at the new time).
router.post('/appointment/:id/reschedule/choose', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownAsStudent(req);
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (!R.awaitsChoice(apt)) return res.status(409).json({ error: MSG.noChoice });
    if (hoursUntil(apt.date, apt.time) < CANCEL_CUTOFF_HOURS) return res.status(409).json({ error: MSG.tooLateToMove });
    const body = req.body || {};
    const { owner, times } = await timesFor(apt, { byStudent: true });
    const pick = times.find(t => t.date === body.date && t.time === body.time);
    if (!owner || !pick) return res.status(409).json({ error: MSG.notFree });

    const mine = await Appointment.find({ studentId: req.user.userId, status: { $in: ['PENDING', 'APPROVED'] }, date: pick.date }).lean();
    if (R.studentClash(mine, apt, pick)) return res.status(409).json({ error: 'You already have another consultation appointment or request at this time. Please choose another time.' });

    // The weekly limit with this person (the Dean) still applies when the consultation moves to another week.
    if (owner.weeklyRequestLimit && weekBounds(pick.date).start !== weekBounds(apt.date).start) {
      const week = weekBounds(pick.date);
      const sameWeek = await Appointment.find({ studentId: req.user.userId, facultyId: apt.facultyId, status: { $in: COUNTED_STATUSES }, date: { $gte: week.start, $lte: week.end } }).select('date status').lean();
      const limit = checkWeeklyLimit(sameWeek.filter(a => String(a._id) !== String(apt._id)), pick.date, owner.weeklyRequestLimit);
      if (!limit.ok) return res.status(429).json({ error: limitMessage(owner.name, limit.limit), code: 'WEEKLY_LIMIT' });
    }

    const moved = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'APPROVED', 'reschedule.state': R.DECLINED, date: apt.date, time: apt.time },
      { $set: { date: pick.date, time: pick.time, duration: pick.duration, ...MOVED_RESETS }, $unset: { reschedule: 1, requestedTime: 1, groupId: 1 } },
      { new: true },
    );
    if (!moved) return res.status(409).json({ error: CHANGED_MESSAGE });
    await tell(() => releaseGroupKey(apt));
    await tell(() => appendAppointmentHistory(moved, 'APPOINTMENT_RESCHEDULED', {
      ...appendActor(req), details: { action: 'CHOSEN', fromDate: apt.date, fromTime: apt.time, toDate: moved.date, toTime: moved.time },
    }));
    await tell(() => notify(apt.facultyId, {
      type: 'APPOINTMENT_UPDATE', title: 'Consultation appointment moved', appointmentId: apt._id,
      message: R.messages.chosen({ studentName: apt.studentName, original: at(apt), chosen: at(moved) }),
    }));
    res.json({ message: 'Consultation appointment moved.', appointment: moved });
  } catch (error) {
    console.error('Reschedule choose error:', error.message);
    res.status(500).json({ error: 'Server error moving the consultation appointment.' });
  }
});

// The student declines and cancels: closed as OFFER DECLINED, counted against neither side.
router.post('/appointment/:id/reschedule/cancel', requireAuth(['STUDENT']), async (req, res) => {
  try {
    const apt = await ownAsStudent(req);
    if (!apt) return res.status(404).json({ error: NOT_FOUND });
    if (!R.awaitsChoice(apt) && !R.isOfferOpen(apt)) return res.status(409).json({ error: MSG.noChoice });
    if (hoursUntil(apt.date, apt.time) < CANCEL_CUTOFF_HOURS) return res.status(409).json({ error: MSG.tooLateToCancel });
    const reason = R.cleanReason((req.body || {}).reason) || R.DEFAULT_CANCEL_REASON;
    const closed = await transition(Appointment, apt._id, 'APPROVED', { status: R.OFFER_DECLINED, cancelReason: reason },
      { 'reschedule.state': { $in: [R.OPEN, R.DECLINED] } });
    if (!closed) return res.status(409).json({ error: CHANGED_MESSAGE });
    await tell(() => appendAppointmentHistory(closed, 'APPOINTMENT_STATUS_CHANGED', {
      ...appendActor(req), details: { fromStatus: 'APPROVED', toStatus: R.OFFER_DECLINED },
    }));
    await tell(() => notify(apt.facultyId, {
      type: 'APPOINTMENT_UPDATE', title: 'Consultation appointment cancelled', appointmentId: apt._id,
      message: R.messages.cancelled({ studentName: apt.studentName, original: at(apt) }),
    }));
    res.json({ message: 'Consultation appointment cancelled.', appointment: closed });
  } catch (error) {
    console.error('Reschedule cancel error:', error.message);
    res.status(500).json({ error: 'Server error cancelling the consultation appointment.' });
  }
});

module.exports = router;
