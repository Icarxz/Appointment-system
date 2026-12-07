const mongoose = require('mongoose');

const ConsultationHoursSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dayOfWeek: { type: Number, required: true }, // 0=Sun ... 6=Sat
  startTime: { type: String, required: true }, // "13:00"
  endTime:   { type: String, required: true },  // "15:00"
  // Doc 1: the semester (e.g. 2026-2027-S1) and the Set A / Set B week of the row.
  semesterKey: { type: String, default: null },
  weekSet: { type: String, enum: ['ALL', 'A', 'B'], default: 'ALL' },
  isDemo:    { type: Boolean }
});

ConsultationHoursSchema.index({ facultyId: 1, semesterKey: 1 });

module.exports = mongoose.model('ConsultationHours', ConsultationHoursSchema);