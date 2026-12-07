const mongoose = require('mongoose');

const ConsultationHoursSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dayOfWeek: { type: Number, required: true }, // 0=Sun ... 6=Sat
  startTime: { type: String, required: true }, // "13:00"
  endTime:   { type: String, required: true },  // "15:00"
  // Doc 4: the schedule tab this row belongs to (models/ScheduleSet.js). Rows written before
  // scripts/migrateScheduleSets.js have none and are read as the faculty's "Schedule 1".
  scheduleSetId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSet', default: null },
  // Doc 1-3 (in use until Doc 4's callers move to tabs): the semester and Set A / Set B week of the row.
  semesterKey: { type: String, default: null },
  weekSet: { type: String, enum: ['ALL', 'A', 'B'], default: 'ALL' },
  isDemo:    { type: Boolean }
});

ConsultationHoursSchema.index({ facultyId: 1, scheduleSetId: 1 });
ConsultationHoursSchema.index({ facultyId: 1, semesterKey: 1 });

module.exports = mongoose.model('ConsultationHours', ConsultationHoursSchema);