const mongoose = require('mongoose');

const AppointmentSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // older records may not have this
  studentName: { type: String, required: true },
  studentSection: { type: String, required: true },
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true },
  time: { type: String, required: true },
  requestedTime: { type: String },             // set only when the faculty member approved a different start than the student asked for
  duration: { type: Number, default: 60 },     // consultation length in minutes
  reason: { type: String, required: true },
  groupId: { type: mongoose.Schema.Types.ObjectId, index: true }, // shared by the (up to 3) students of one group consultation; equals the first starter's _id
  status: { type: String, default: 'PENDING' }, // PENDING, APPROVED, REJECTED, COMPLETED, CANCELLED BY STUDENT / BY FACULTY, OFFER DECLINED, MISSED (STUDENT) / (FACULTY)
  cancelReason: { type: String, default: '' }, // why the faculty cancelled an approved consultation
  autoRejected: { type: Boolean },             // true when the system rejected an unanswered request at its start time
  missedAt: { type: Date },                    // when it was marked MISSED (STUDENT) / MISSED (FACULTY)
  missReason: { type: String, default: '' },   // why it was marked missed (given by whoever marked it, or the system text); the other person sees it
  missedBy: { type: String, enum: ['FACULTY', 'STUDENT', 'SYSTEM'] }, // who marked the miss
  correctedAt: { type: Date },                 // when a marked miss was corrected by signing the consultation off as completed
  correctedFrom: { type: String },             // the miss it was before: MISSED (STUDENT) or MISSED (FACULTY)
  outcomePromptSent: { type: Boolean, default: false }, // has the "Did this take place?" reminder been sent to both people?
  reminderSent: { type: Boolean, default: false }, // has the 1-hour-before reminder already been sent to faculty?
  studentReminderSent: { type: Boolean, default: false }, // ...and to the student (in-app + email)?

  // CCIS Sync 17: a new time the faculty member offered for this approved consultation (utils/reschedule.js).
  // OPEN: waiting for the student; the new time is held. DECLINED: the student declined and keeps the old time until
  // they choose another time or cancel. Removed once the consultation moves or the offer lapses.
  reschedule: {
    state:      { type: String, enum: ['OPEN', 'DECLINED'] },
    key:        { type: mongoose.Schema.Types.ObjectId }, // shared by the students of one group who got the same offer
    date:       { type: String },
    time:       { type: String },
    duration:   { type: Number },
    reason:     { type: String },
    by:         { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    offeredAt:  { type: Date },
    expiresAt:  { type: Date },   // 1 hour before the earlier of the old and the new start
    answeredAt: { type: Date },
  },

  // An appeal after a missed or cancelled consultation: students appeal to the faculty member,
  // faculty appeal to the Dean. Appeals are a record of the reason only (no review). Older appeals may still carry PENDING/ACCEPTED/REJECTED.
  appeal: {
    by:          { type: String, enum: ['STUDENT', 'FACULTY'] },
    reason:      { type: String },
    status:      { type: String, enum: ['SUBMITTED', 'PENDING', 'ACCEPTED', 'REJECTED'] },
    submittedAt: { type: Date },
    reviewedBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt:  { type: Date },
    reviewNote:  { type: String },
  },

  // === Consultation Log fields (VAA-FM-035), filled AFTER the consultation ===
  casePresented:     { type: String },
  interventionTaken: { type: String },
  remarks:           { type: String },
  completedAt:       { type: Date },
  isDemo:            { type: Boolean } // set only on records made by scripts/demoData.js
}, { timestamps: true });

AppointmentSchema.index({ studentId: 1, createdAt: -1 });
AppointmentSchema.index({ facultyId: 1, createdAt: -1 });
AppointmentSchema.index({ 'reschedule.state': 1, 'reschedule.expiresAt': 1 }, { sparse: true }); // the lapse job

module.exports = mongoose.model('Appointment', AppointmentSchema);
