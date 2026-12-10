// Doc 5 F6: the database side of "a class saved over a Pending request" (rules and wording: utils/classOverPending.js).
// Every place that saves classes (single class add / edit, the editor's batch save, a schedule import applied now or
// by the activation job) does:
//   const before = await pendingCovered(facultyId);   // before writing
//   ...write the classes...
//   const result = await tellCovered(facultyId, before, { actorId, actorRole, many });
// and puts result.pendingCovered / result.pendingMessage in its response. A failure here is logged and never undoes
// the save (the schedule is already written).
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const { loadDatedSchedule } = require('./scheduleResolver');
const { manilaNow } = require('./manilaTime');
const { notify, resolveStudentId } = require('./notify');
const { appendAppointmentHistory } = require('./historyEvents');
const { coveredRequests, newlyCovered, resultLine, studentNotice, facultyNotice, listed } = require('./classOverPending');

const NONE = Object.freeze({ pendingCovered: [], pendingMessage: '' });

/** The faculty member's upcoming Pending requests that a class in use on their date covers right now. */
async function pendingCovered(facultyId) {
  const pending = await Appointment.find({ facultyId, status: 'PENDING', date: { $gte: manilaNow().dateStr } }).lean();
  if (!pending.length) return [];
  const schedule = await loadDatedSchedule(facultyId); // the schedule tab and week set in use are worked out per date
  return coveredRequests(pending, (date) => schedule.forDate(date).classes);
}

/**
 * Tells the students whose requests the save newly covers, records it in History (by whoever saved, with the reason),
 * and tells the faculty member when someone else saved. Returns { pendingCovered: [{ _id, date, time, studentName }], pendingMessage }.
 */
async function tellCovered(facultyId, before, { actorId = null, actorRole = 'SYSTEM', many = false } = {}) {
  try {
    const fresh = newlyCovered(before || [], await pendingCovered(facultyId));
    if (!fresh.length) return NONE;
    const faculty = await User.findById(facultyId).select('name').lean();
    for (const apt of fresh) {
      await appendAppointmentHistory(apt, 'APPOINTMENT_CLASS_OVER_PENDING', {
        actorId, actorRole, details: { reason: 'A class was saved over this requested time.' },
      });
      await notify(await resolveStudentId(apt), { type: 'APPOINTMENT_UPDATE', ...studentNotice({ facultyName: faculty && faculty.name, apt }), appointmentId: apt._id });
    }
    if (String(actorId || '') !== String(facultyId)) {
      await notify(facultyId, { type: 'APPOINTMENT_UPDATE', ...facultyNotice(fresh.length, many), page: 'requests' });
    }
    return { pendingCovered: fresh.map(listed), pendingMessage: resultLine(fresh.length, many) };
  } catch (error) {
    console.error('Class-over-pending notice error:', error.message);
    return NONE;
  }
}

module.exports = { pendingCovered, tellCovered };
