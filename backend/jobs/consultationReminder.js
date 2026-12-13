const cron = require('node-cron');
const Appointment = require('../models/Appointment');
const { notify, resolveStudentId, fmtTime } = require('../utils/notify');
const { inReminderWindow, REMINDER_MINUTES } = require('../utils/appointmentTime');

// All appointment date/time strings in this system ('YYYY-MM-DD' / 'HH:MM') are entered,
// shown, and meant to be read as Philippine local time (UTC+8) — the school is in the
// Philippines and nothing in the booking form ever asks for a timezone. A naive combine
// like `${date}T${time}:00Z` treats that local wall-clock reading as if it were UTC; on a
// server actually running in UTC (the normal case for most hosts, including most free-tier
// deploys) that silently pushes every reminder 8 hours off from the real appointment time.
// Appending '+08:00' instead tells JS "this clock reading is Philippine time," so the
// resulting Date is the correct real-world instant regardless of what timezone the server
// process itself runs in.
function phMoment(dateStr, timeStr) {
  return new Date(`${dateStr}T${timeStr}:00+08:00`);
}

// Today's / tomorrow's / yesterday's date as the Philippines would call it right now — not
// the server's own local date, and not UTC's date. Used only to narrow the Mongo query
// before the precise phMoment() check below; a one-day window on each side keeps this safe
// across the UTC/PH day-boundary gap no matter which direction the server's clock is off.
function phDateString(offsetDays = 0) {
  const phMs = Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  return new Date(phMs).toISOString().slice(0, 10);
}

const startConsultationReminder = () => {
  console.log('Consultation Reminder Job Initialized');

  // Every minute, so the 30-minute reminder is on time (every 5 minutes could be up to 5 minutes late).
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date(); // a real instant — correct to compare against regardless of server TZ

      // Only APPROVED, upcoming, not-yet-reminded appointments are candidates. date/time
      // are strings, so we can't query the combined real-world moment directly in Mongo —
      // narrow by date first, then filter precisely in JS with phMoment().
      const candidates = await Appointment.find({
        status: 'APPROVED',
        $or: [{ reminderSent: false }, { studentReminderSent: { $ne: true } }],
        date: { $in: [phDateString(-1), phDateString(0), phDateString(1)] },
      }).populate('facultyId', '_id name');

      for (const apt of candidates) {
        if (inReminderWindow(apt, now.getTime())) {
          if (!apt.facultyId) continue; // orphaned record safety check

          if (!apt.reminderSent) {
            await notify(apt.facultyId._id, {
              type: 'CONSULTATION_UPCOMING',
              title: `Consultation appointment in ${REMINDER_MINUTES} minutes`,
              message: `With ${apt.studentName} (${apt.studentSection}) at ${fmtTime(apt.time)} today. Purpose: ${apt.reason}`,
              appointmentId: apt._id,
            });
            apt.reminderSent = true;
          }

          if (!apt.studentReminderSent) {
            // Mark it first so a failure can never cause a second reminder next run. The email copy is sent by notify().
            apt.studentReminderSent = true;
            await apt.save();
            const studentId = await resolveStudentId(apt);
            await notify(studentId, {
              type: 'CONSULTATION_UPCOMING',
              title: `Your consultation appointment starts in ${REMINDER_MINUTES} minutes`,
              message: `With ${apt.facultyId.name} at ${fmtTime(apt.time)} today. Purpose: ${apt.reason}`,
              appointmentId: apt._id,
            });
          }
          await apt.save();
        }
      }
    } catch (error) {
      console.error('Error in Consultation Reminder Job:', error);
    }
  });
};

module.exports = startConsultationReminder;
