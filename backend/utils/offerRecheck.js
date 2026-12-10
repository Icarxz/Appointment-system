// An offered time that stops being free is withdrawn at once (owner decision Dec 10 2026). The request stays Pending and
// both people are told (utils/offers.js: offerProblem, withdrawnNotices).
//
// Every change that can take time away calls recheckOffers(facultyId, actor) after it is written:
//   routes/faculty.js       class add / edit (also the drag edits), the older batch save, replacing consultation hours,
//                           removing added hours, setting a status now, posting a meeting or leave
//   routes/scheduleSets.js  Save Changes of a schedule tab, Set active, Alternate weekly on / off / changed
//   routes/scheduleImport.js  an import applied now, undoing an import
//   jobs/scheduleImportActivation.js  an import applied on its date
// and the student's Accept checks the one offer with offerProblemFor() before approving it.
// A failure here is logged and never undoes the change that triggered it.
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const FacultyStatusEntry = require('../models/FacultyStatusEntry');
const { loadDatedSchedule } = require('./scheduleResolver');
const { manilaNow } = require('./manilaTime');
const { notify, resolveStudentId } = require('./notify');
const { appendAppointmentHistory } = require('./historyEvents');
const { BOOKING_BLOCKING } = require('./facultyStatus');
const { isOfferOpen, withHeldOffers, offerProblem, withdrawnNotices, withdrawnReason } = require('./offers');

// What the check needs for one faculty member: the schedule by date, approved and held times, and posted meetings / leave.
async function loadContext(facultyId) {
  const now = new Date();
  const rows = await Appointment.find({
    facultyId, date: { $gte: manilaNow().dateStr },
    $or: [{ status: 'APPROVED' }, { status: 'PENDING', 'offer.time': { $exists: true } }],
  }).lean();
  const [schedule, notices] = await Promise.all([
    loadDatedSchedule(facultyId),
    FacultyStatusEntry.find({ facultyId, type: { $in: BOOKING_BLOCKING }, endAt: { $gt: now } }).lean(),
  ]);
  return { rows, schedule, notices, taken: withHeldOffers(rows, now.getTime()) };
}
const problemIn = (ctx, apt) => {
  const onDate = ctx.schedule.forDate(apt.date);
  return offerProblem(apt, { official: onDate.official, added: onDate.added, classes: onDate.classes, taken: ctx.taken, notices: ctx.notices });
};

/** Why this request's open offer is no longer free ('CLASS' | 'NOTICE' | 'TAKEN' | 'HOURS'), or null. */
async function offerProblemFor(apt) {
  return problemIn(await loadContext(apt.facultyId), apt);
}

/** Takes the offer back (only the very offer that was checked), records it and tells both people. */
async function withdrawOffer(apt, problem, { actorId = null, actorRole = 'SYSTEM' } = {}) {
  const r = await Appointment.updateOne({ _id: apt._id, status: 'PENDING', 'offer.offeredAt': apt.offer.offeredAt }, { $unset: { offer: 1 } });
  if (!r.modifiedCount) return false; // answered, cancelled or changed a moment ago
  await appendAppointmentHistory(apt, 'APPOINTMENT_OFFER_WITHDRAWN', {
    actorId, actorRole,
    details: { offeredTime: apt.offer.time, offeredDuration: Number(apt.offer.duration) || 60, cause: problem, reason: withdrawnReason(problem) },
  });
  const faculty = await User.findById(apt.facultyId).select('name').lean();
  const [toStudent, toFaculty] = withdrawnNotices(apt, faculty && faculty.name, problem);
  await notify(await resolveStudentId(apt), { type: 'APPOINTMENT_UPDATE', ...toStudent, appointmentId: apt._id });
  await notify(apt.facultyId, { type: 'APPOINTMENT_UPDATE', ...toFaculty, appointmentId: apt._id });
  return true;
}

/**
 * Checks every open offer of a faculty member and withdraws the ones that are no longer free.
 * actor: who made the change ({ actorId, actorRole }; a job passes nothing and is recorded as SYSTEM).
 * Returns [{ _id, problem }] of the offers withdrawn.
 */
async function recheckOffers(facultyId, actor = {}) {
  try {
    const nowMs = Date.now();
    const ctx = await loadContext(facultyId);
    const withdrawn = [];
    for (const apt of ctx.rows.filter(a => isOfferOpen(a, nowMs))) {
      const problem = problemIn(ctx, apt);
      if (problem && await withdrawOffer(apt, problem, actor)) withdrawn.push({ _id: apt._id, problem });
    }
    return withdrawn;
  } catch (error) {
    console.error('Offer recheck error:', error.message);
    return [];
  }
}

module.exports = { recheckOffers, offerProblemFor, withdrawOffer };
