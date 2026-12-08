const mongoose = require('mongoose');

// Which schedule tab is in use now, one row per faculty member or Dean (CCIS SYNC Doc 4, section 2.3).
//   activeSetId    the one active tab while Alternate weekly is off.
//   alternate      { enabled, setAId, setBId, anchorWeekStart }: with Alternate weekly on, two tabs are active; the week
//                  starting anchorWeekStart (a Monday, Manila, YYYY-MM-DD) is a Set A week, the next a Set B week, and so on.
//   version        goes up on every change here (set active, alternate on/off), so two tabs cannot both win.
// The current state is also written to the dated log models/ScheduleActivation.js, which is what reads use, so past
// dates keep the schedule that was active then.
const ScheduleStateSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  activeSetId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSet', default: null },
  alternate: {
    enabled: { type: Boolean, default: false },
    setAId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSet', default: null },
    setBId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduleSet', default: null },
    anchorWeekStart: { type: String, default: null, match: /^\d{4}-\d{2}-\d{2}$/ },
  },
  version: { type: Number, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('ScheduleState', ScheduleStateSchema);
