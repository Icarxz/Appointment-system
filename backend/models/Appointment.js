const mongoose = require('mongoose');

const AppointmentSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // older records may not have this
  studentName: { type: String, required: true },
  studentSection: { type: String, required: true },
  facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true },
  time: { type: String, required: true },
  requestedTime: { type: String },             // the start the student asked for, set only when the approved start differs
  duration: { type: Number, default: 60 },     // consultation length in minutes
  requestedDuration: { type: Number },         // the length the student asked for, set only when the approved length differs (Doc 5)
  // Doc 5 (owner decisions F1/F2): a different start or length is never approved directly. The faculty member offers it;
  // the request stays PENDING and the offered time is held until the student accepts or declines, or the offer expires
  // 1 hour before the offered start. Kept on the record afterwards so the details show what was offered.
  offer: {
    time:      { type: String },               // offered start "HH:MM" (same date as the request)
    duration:  { type: Number },               // offered length in minutes
    offeredAt: { type: Date },
    expiresAt: { type: Date },                 // 1 hour before the offered start
    by:        { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  offerExpired: { type: Boolean },             // true when the offer ran out unanswered (status OFFER DECLINED, closed by the system)
  reason: { type: String, required: true },
  groupId: { type: mongoose.Schema.Types.ObjectId, index: true }, // shared by the (up to 3) students of one group consultation; equals the first starter's _id
  status: { type: String, default: 'PENDING' }, // PENDING, APPROVED, REJECTED, COMPLETED, CANCELLED BY STUDENT / BY FACULTY / BY ADMIN, OFFER DECLINED, MISSED (STUDENT) / (FACULTY)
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

module.exports = mongoose.model('Appointment', AppointmentSchema);
