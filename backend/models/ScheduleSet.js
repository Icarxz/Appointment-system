const mongoose = require('mongoose');

// One schedule tab of a faculty member or Dean (CCIS SYNC Doc 4). Up to 4 per person ("Schedule 1" ... "Schedule 4" by
// default; the owner can rename them). Each tab has its own classes, official consultation hours, weekly added hours
// and PDF imports: Schedule / ConsultationHours / AddedConsultationHours / ScheduleImport rows carry its id.
// Which tab applies on a date is decided by models/ScheduleActivation.js (utils/scheduleSets.js resolveActiveSet).
//   slot      1-4, in creation order; the default name is "Schedule <slot>".
//   nameKey   the name in lower case, unique per person (so "Schedule 1" and "schedule 1" cannot both exist).
//   version   goes up on every change to this tab's entries; the batch save refuses a stale editor with it.
//   deleted   a deleted tab is hidden and frees its slot and name, but it and its rows are kept: the activation log may
//             still point at it for past dates, and History / Analytics for those dates must stay correct.
const MAX_SETS = 4;

const ScheduleSetSchema = new mongoose.Schema({
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 30 },
  nameKey: { type: String, required: true },
  slot: { type: Number, required: true, min: 1, max: MAX_SETS },
  version: { type: Number, default: 0 },
  deleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });

// Unique among the tabs that are not deleted (max 4 slots per person is enforced by these and by the routes).
ScheduleSetSchema.index({ facultyId: 1, nameKey: 1 }, { unique: true, partialFilterExpression: { deleted: false } });
ScheduleSetSchema.index({ facultyId: 1, slot: 1 }, { unique: true, partialFilterExpression: { deleted: false } });

module.exports = mongoose.model('ScheduleSet', ScheduleSetSchema);
module.exports.MAX_SETS = MAX_SETS;
