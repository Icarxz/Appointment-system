const cron = require('node-cron');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const { notify, resolveStudentId } = require('../utils/notify');
const { appendAppointmentHistory } = require('../utils/historyEvents');
const { OPEN, messages } = require('../utils/reschedule');

// CCIS Sync 17, owner answer Q3: a new time the student did not answer by its deadline (1 hour before the earlier of the
// old and the new start) lapses. The consultation keeps its old time, the held time is freed, and both people are told.
// Safe to run twice and to catch up after downtime: only offers still OPEN are touched.
async function lapseRescheduleOffers(now = new Date()) {
  const due = await Appointment.find({ status: 'APPROVED', 'reschedule.state': OPEN, 'reschedule.expiresAt': { $lte: now } });
  const names = new Map();
  const facultyName = async (id) => {
    const k = String(id);
    if (!names.has(k)) names.set(k, ((await User.findById(id).select('name').lean()) || {}).name || 'Your faculty member');
    return names.get(k);
  };
  let lapsed = 0;
  for (const apt of due) {
    const offer = apt.reschedule;
    const cleared = await Appointment.findOneAndUpdate(
      { _id: apt._id, status: 'APPROVED', 'reschedule.state': OPEN, 'reschedule.key': offer.key }, // the student may have answered a moment ago
      { $unset: { reschedule: 1 } },
      { new: true },
    );
    if (!cleared) continue;
    lapsed += 1;
    const original = { date: apt.date, time: apt.time };
    const offered = { date: offer.date, time: offer.time };
    // The offer is already cleared: a failed history line or notice is logged and the next offers still run.
    try {
      await appendAppointmentHistory(cleared, 'APPOINTMENT_RESCHEDULED', {
        actorRole: 'SYSTEM', details: { action: 'LAPSED', fromDate: apt.date, fromTime: apt.time, toDate: offer.date, toTime: offer.time },
      });
    } catch (error) { console.error('Reschedule lapse history failed:', error.message); }
    try {
      await notify(await resolveStudentId(apt), {
        type: 'APPOINTMENT_UPDATE', title: 'New time not answered', appointmentId: apt._id,
        message: messages.lapsedStudent({ facultyName: await facultyName(apt.facultyId), original, offered }),
      });
      await notify(apt.facultyId, {
        type: 'APPOINTMENT_UPDATE', title: 'New time not answered', appointmentId: apt._id,
        message: messages.lapsedFaculty({ studentName: apt.studentName, original, offered }),
      });
    } catch (error) { console.error('Reschedule lapse notice failed:', error.message); }
  }
  return lapsed;
}

const startRescheduleExpiry = () => {
  console.log('Reschedule Offer Expiry Job Initialized');
  cron.schedule('* * * * *', async () => {
    try { await lapseRescheduleOffers(); } catch (error) { console.error('Reschedule offer expiry job failed:', error.message); }
  });
};

module.exports = startRescheduleExpiry;
module.exports.lapseRescheduleOffers = lapseRescheduleOffers;
