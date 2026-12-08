const cron = require('node-cron');
const Appointment = require('../models/Appointment');
const { notify, resolveStudentId, fmtDate, fmtTime } = require('../utils/notify');
const { manilaNow } = require('../utils/manilaTime');
const { isPendingExpired, expiryReason, EXPIRY_REASON_TAKEN } = require('../utils/appointmentTime');
const { appendAppointmentHistory } = require('../utils/historyEvents');
const { hasOffer, isOfferExpired, expiredNotices, expiredReason, OFFER_STATUS } = require('../utils/offers');

// Doc 5 (owner decisions Q2 A and expiry A): an offered time the student did not answer by its deadline (1 hour before
// the offered start) closes the request as OFFER DECLINED, marked offerExpired and recorded as done by the system.
// Both people are told. Counted against neither side.
async function closeExpiredOffer(apt) {
  const updated = await Appointment.findOneAndUpdate(
    { _id: apt._id, status: 'PENDING', 'offer.expiresAt': { $lte: new Date() } }, // the student may have answered a moment ago
    { status: OFFER_STATUS, cancelReason: expiredReason(apt), offerExpired: true },
    { new: true }
  );
  if (!updated) return false;
  await appendAppointmentHistory(updated, 'APPOINTMENT_STATUS_CHANGED', {
    actorRole: 'SYSTEM', details: { fromStatus: 'PENDING', toStatus: OFFER_STATUS, offerExpired: true },
  });
  const [toStudent, toFaculty] = expiredNotices(apt);
  await notify(await resolveStudentId(updated), { type: 'APPOINTMENT_UPDATE', ...toStudent, appointmentId: updated._id });
  await notify(updated.facultyId, { type: 'APPOINTMENT_UPDATE', ...toFaculty, appointmentId: updated._id });
  return true;
}

// Every minute: a request still PENDING when its start time is reached is rejected automatically,
// and the student is told (in-app message plus email; APPOINTMENT_UPDATE is an emailed type).
// Safe to run twice and to catch up after downtime: the update only touches rows that are still PENDING.
async function expirePendingRequests(nowMs = Date.now()) {
  const candidates = await Appointment.find({ status: 'PENDING', date: { $lte: manilaNow().dateStr } });
  let expired = 0;
  for (const apt of candidates) {
    // A request with an offered time follows the offer's deadline, not its own start time.
    if (hasOffer(apt)) {
      if (isOfferExpired(apt, nowMs) && await closeExpiredOffer(apt)) expired += 1;
      continue;
    }
    if (!isPendingExpired(apt, nowMs)) continue;
    const approved = await Appointment.find({ facultyId: apt.facultyId, date: apt.date, status: 'APPROVED' }).select('time duration').lean();
    const reason = expiryReason(apt, approved);
    const updated = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'PENDING' }, // the faculty member may have answered a moment ago
      { status: 'REJECTED', cancelReason: reason, autoRejected: true },
      { new: true }
    );
    if (!updated) continue;
    expired += 1;
    await appendAppointmentHistory(updated, 'APPOINTMENT_STATUS_CHANGED', {
      actorRole: 'SYSTEM', details: { fromStatus: apt.status, toStatus: updated.status },
    });
    await notify(await resolveStudentId(updated), {
      type: 'APPOINTMENT_UPDATE',
      title: reason === EXPIRY_REASON_TAKEN ? 'Consultation request declined' : 'Consultation request expired',
      message: reason === EXPIRY_REASON_TAKEN
        ? `Your request for ${fmtDate(updated.date)} at ${fmtTime(updated.time)} was declined because that time went to another student. Please choose another slot.`
        : `Your request for ${fmtDate(updated.date)} at ${fmtTime(updated.time)} was automatically rejected because the faculty member did not respond before the requested time. Please choose another slot.`,
      appointmentId: updated._id,
    });
  }
  return expired;
}

const startPendingExpiry = () => {
  console.log('Pending Request Expiry Job Initialized');
  cron.schedule('* * * * *', async () => {
    try { await expirePendingRequests(); } catch (error) { console.error('Pending expiry job failed:', error.message); }
  });
};

module.exports = startPendingExpiry;
module.exports.expirePendingRequests = expirePendingRequests;
module.exports.closeExpiredOffer = closeExpiredOffer; // for tests / manual runs
