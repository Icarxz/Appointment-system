const mongoose = require('mongoose');

// One row per faculty member (or Dean) per semester they have a schedule for (Doc 1). The entries themselves stay in
// Schedule, ConsultationHours and AddedConsultationHours, tagged with the same semesterKey.
//   alternation   Set A / Set B weeks are on for this semester (off by default).
//   keepSet       with Set A / Set B off: the set the faculty member chose to keep active ('A' / 'B'). Its entries apply
//                 every week; the other set's entries stay saved on standby until Set A / Set B is on again (Doc 3 Q6).
//                 null when nothing is tagged A or B.
//   version       goes up on every change to this semester's schedule; the batch save refuses a stale editor with it.
//   carriedFrom   set when the daily job made this record because nothing was prepared: the semester whose schedule stays in use (jobs/semesterCarryOver.js).
//   reviewNotifiedAt / reviewedAt   the "please review your schedule" notice was sent / the faculty saved since.
const FacultySemesterSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  semesterKey: { type: String, required: true, match: /^\d{4}-\d{4}-S[12]$/ },
  alternation: { type: Boolean, default: false },
  keepSet: { type: String, enum: ['A', 'B', null], default: null },
  version: { type: Number, default: 0 },
  carriedFrom: { type: String, default: null },
  reviewNotifiedAt: { type: Date, default: null },
  reviewedAt: { type: Date, default: null },
}, { timestamps: true });

FacultySemesterSchema.index({ facultyId: 1, semesterKey: 1 }, { unique: true });

module.exports = mongoose.model('FacultySemester', FacultySemesterSchema);
