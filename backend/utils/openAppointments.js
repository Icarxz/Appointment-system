const Appointment = require('../models/Appointment');
const { manilaNow } = require('./manilaTime');

// The consultation appointments a person still has open in their current role: requests waiting for an answer and approved
// ones, from today on (the timed jobs close the older ones). For a student the ones they requested, for faculty and a Dean
// the ones students requested with them.
async function countOpenAppointments({ _id, role }) {
  const side = role === 'STUDENT' ? 'studentId' : 'facultyId';
  const open = await Appointment.find({ [side]: _id, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: manilaNow().dateStr } }).select('status').lean();
  const pending = open.filter((a) => a.status === 'PENDING').length;
  return { pending, approved: open.length - pending };
}

module.exports = { countOpenAppointments };
