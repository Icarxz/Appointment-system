const mongoose = require('mongoose');

// Extra consultation hours a faculty member adds in their vacant time, on top of the 4 official weekly hours (which
// live in ConsultationHours and are not affected by these). Doc 3 (Dec 6 2026):
//   - "Every week" (repeat: true) recurs on dayOfWeek; "This week only" (repeat: false) applies on `date` only and the
//     owner gets one in-app notice when it ends (expiredNotifiedAt). The row stays for the history and analytics.
//   - Any day of the week, Saturday and Sunday included (official hours stay Monday to Friday).
// Migration: none needed. Rows written before this have no repeat field and read as repeat: true (every week).
const AddedConsultationHoursSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dayOfWeek: { type: Number, required: true, min: 0, max: 6 }, // 0=Sun ... 6=Sat; for a one-time entry, its date's day
  startTime: { type: String, required: true }, // "13:00"
  endTime:   { type: String, required: true }, // "15:00"
  // Doc 1: the semester (e.g. 2026-2027-S1) and the Set A / Set B week of the row.
  semesterKey: { type: String, default: null },
  weekSet: { type: String, enum: ['ALL', 'A', 'B'], default: 'ALL' },
  repeat: { type: Boolean, default: true },
  date: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, required: function requiredWhenOneTime() { return this.repeat === false; } }, // Manila date
  expiredNotifiedAt: { type: Date, default: null },
}, { timestamps: true });

AddedConsultationHoursSchema.index({ facultyId: 1, dayOfWeek: 1 });

AddedConsultationHoursSchema.index({ facultyId: 1, semesterKey: 1 });
AddedConsultationHoursSchema.index({ repeat: 1, expiredNotifiedAt: 1, date: 1 }); // the expiry notice sweep

module.exports = mongoose.model('AddedConsultationHours', AddedConsultationHoursSchema);
