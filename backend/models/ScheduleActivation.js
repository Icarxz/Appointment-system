const mongoose = require('mongoose');

// Dated log of which schedule tab(s) applied when (CCIS SYNC Doc 4, section 2.4). Every "Set active", Alternate weekly
// on/off and delete closes the open row (to = the day before) and opens a new one (from = today, to = null). Reads for
// any date, past or future, go through this log (utils/scheduleSets.js resolveActiveSet), so History and Analytics for
// past periods keep the schedule that was in use then.
//   mode SINGLE:    setIds [activeSetId]
//   mode ALTERNATE: setIds [setAId, setBId], anchorWeekStart = the Monday of a Set A week
const ScheduleActivationSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  mode: { type: String, enum: ['SINGLE', 'ALTERNATE'], required: true },
  setIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSet' }],
  anchorWeekStart: { type: String, default: null, match: /^\d{4}-\d{2}-\d{2}$/ },
  from: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // Manila date, first day it applies
  to: { type: String, default: null, match: /^\d{4}-\d{2}-\d{2}$/ },    // last day it applies; null = still open
}, { timestamps: true });

ScheduleActivationSchema.index({ facultyId: 1, from: 1 });

module.exports = mongoose.model('ScheduleActivation', ScheduleActivationSchema);
