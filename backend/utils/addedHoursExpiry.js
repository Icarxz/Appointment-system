// "This week only" added consultation hours (Doc 3 Q2, Q7): when one ends, its owner gets ONE in-app notification.
// The row is never deleted; history and analytics keep it.
//
// Checked lazily (when the owner loads notifications or the schedule editor) and by an hourly sweep
// (jobs/addedHoursExpiry.js), because a free-tier host may be asleep when an hour ends: whichever comes first sends it.
// expiredNotifiedAt is claimed before the notice is sent, so two checks at the same moment send it once.

const AddedConsultationHours = require('../models/AddedConsultationHours');
const { notify, fmtDate, fmtTime } = require('./notify');
const { manilaNow } = require('./manilaTime');

// Pure: has this one-time row ended at `now` ({ dateStr, hhmm } in Manila)? Every-week rows never end.
function hasEnded(row, now) {
  if (!row || row.repeat !== false || !row.date) return false;
  if (row.date < now.dateStr) return true;
  return row.date === now.dateStr && String(row.endTime) <= now.hhmm;
}

// Sends the notice for every ended, not yet notified one-time row (of one faculty member, or of everyone).
// Returns how many notices were sent. Never throws.
async function notifyEndedAddedHours(facultyId = null, now = manilaNow()) {
  try {
    const filter = { repeat: false, expiredNotifiedAt: null, date: { $lte: now.dateStr }, ...(facultyId ? { facultyId } : {}) };
    const rows = await AddedConsultationHours.find(filter).select('facultyId date startTime endTime repeat').limit(500).lean();
    let sent = 0;
    for (const row of rows.filter(r => hasEnded(r, now))) {
      const claim = await AddedConsultationHours.updateOne({ _id: row._id, expiredNotifiedAt: null }, { $set: { expiredNotifiedAt: new Date() } });
      if (!claim.modifiedCount) continue; // another check got it first
      await notify(row.facultyId, {
        type: 'ADDED_HOURS_ENDED',
        title: 'Your "This week only" hours have ended',
        message: `Your added consultation hours on ${fmtDate(row.date)}, ${fmtTime(row.startTime)} - ${fmtTime(row.endTime)}, have ended. They stay in your history.`,
        page: 'schedule',
      }, { email: false });
      sent++;
    }
    return sent;
  } catch (e) {
    console.error('Added hours expiry check failed:', e.message);
    return 0;
  }
}

module.exports = { hasEnded, notifyEndedAddedHours };
