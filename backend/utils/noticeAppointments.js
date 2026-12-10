// Doc 5 F4: the database side of "a meeting or leave covers consultation appointments" (rules and wording:
// utils/noticeCoverage.js). Used by POST /notice-entry and POST /status-entry (In a Meeting / On Leave).
const Appointment = require('../models/Appointment');
const { notify, resolveStudentId } = require('./notify');
const { appendAppointmentHistory } = require('./historyEvents');
const { transition } = require('./statusTransition');
const { coveredAppointments, keptNotice, cancelledNotice } = require('./noticeCoverage');

const manilaDay = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

/** The faculty member's Pending and Approved consultation appointments the window covers, soonest first. */
async function coveredFor(facultyId, window, nowMs = Date.now()) {
  const from = manilaDay(Math.max(new Date(window.startAt).getTime(), nowMs));
  const to = manilaDay(new Date(window.endAt).getTime());
  const rows = await Appointment.find({
    facultyId, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: from, $lte: to },
  }).lean();
  return coveredAppointments(rows, window, facultyId, nowMs);
}

/**
 * Carries out the faculty member's choice for the listed appointments, then tells each student.
 *   choice 'CANCEL': the ones that can be cancelled become CANCELLED BY FACULTY (Approved) or REJECTED (Pending), with
 *                    the one reason; the rest (less than 1 hour before the start) are kept and told.
 *   choice 'KEEP':   all are kept and told. An open offer inside the window is left to recheckOffers, which withdraws it
 *                    and tells both people, so that student is not told twice.
 * Every step writes a History event. A failure for one appointment is logged and the others go on.
 * Returns { cancelled, kept, offersLeft, skipped } (counts).
 */
async function settleCovered({ list, choice, reason, facultyName, what, notice, actor }) {
  const out = { cancelled: 0, kept: 0, offersLeft: 0, skipped: 0 };
  for (const item of list) {
    try {
      if (choice === 'CANCEL' && item.canCancel) {
        const moved = await transition(Appointment, item._id, item.status, { status: item.newStatus, cancelReason: reason });
        if (!moved) { out.skipped += 1; continue; }
        await appendAppointmentHistory(moved, 'APPOINTMENT_STATUS_CHANGED', {
          ...actor, details: { fromStatus: item.status, toStatus: moved.status, notice },
        });
        await notify(await resolveStudentId(moved), { type: 'APPOINTMENT_UPDATE', ...cancelledNotice({ facultyName, item, reason }), appointmentId: moved._id });
        out.cancelled += 1;
        continue;
      }
      if (choice === 'KEEP' && item.offered) { out.offersLeft += 1; continue; }
      const apt = await Appointment.findById(item._id).lean();
      if (!apt || apt.status !== item.status) { out.skipped += 1; continue; }
      await appendAppointmentHistory(apt, 'APPOINTMENT_NOTICE_KEPT', {
        ...actor, details: { notice, choice, ...(item.canCancel ? {} : { cannotCancel: item.cannotCancel }) },
      });
      await notify(await resolveStudentId(apt), { type: 'APPOINTMENT_UPDATE', ...keptNotice({ facultyName, what, item }), appointmentId: apt._id });
      out.kept += 1;
    } catch (error) {
      console.error('Notice appointment error:', error.message);
      out.skipped += 1;
    }
  }
  return out;
}

module.exports = { coveredFor, settleCovered };
