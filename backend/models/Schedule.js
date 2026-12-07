const mongoose = require('mongoose');

const ScheduleSchema = new mongoose.Schema({
  facultyId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User',
    required: true 
  },
  subject: { type: String, required: true },
  room: { type: String, required: true },
  dayOfWeek: { type: Number, required: true },
  startTime: { type: String, required: true },
  endTime: { type: String, required: true },
  // Doc 1: the semester (e.g. 2026-2027-S1) and the Set A / Set B week of the row.
  semesterKey: { type: String, default: null },
  weekSet: { type: String, enum: ['ALL', 'A', 'B'], default: 'ALL' },
  isDemo: { type: Boolean } // set only by scripts/demoData.js so demo rows can be removed
});

ScheduleSchema.index({ facultyId: 1, semesterKey: 1 });

module.exports = mongoose.model('Schedule', ScheduleSchema);