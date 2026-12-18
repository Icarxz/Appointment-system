// CCIS Sync 10: fill lastStudentCohort / lastStaffPosition on accounts whose role changed before those fields existed,
// from the ROLE_CHANGED History events. The Admin's Edit account form then shows the earlier cohort or position again
// when the role is switched back. See utils/lastRoleDetails.js for the exact rules.
//
// Dry run by default: prints counts and the planned changes, writes nothing.
//   node scripts/fillLastRoleDetails.js              dry run
//   node scripts/fillLastRoleDetails.js --apply      write it
// Run from the backend folder with MONGO_URI in backend/.env.
//
// Database guard: it only runs against ua_sync_dev. For any other database (the live one), take an Atlas export first
// and add --backup-taken; without it the script stops before reading anything.
//
// Re-runnable and safe: it only fills an empty field and never overwrites one, so a second run shows 0 to do.
// It changes nothing else, and no one is signed out.
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const HistoryEvent = require('../models/HistoryEvent');
const { planLastRoleDetails } = require('../utils/lastRoleDetails');

const DEV_DB = 'ua_sync_dev';

(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Configure backend/.env first.');
  const apply = process.argv.includes('--apply');
  const backupTaken = process.argv.includes('--backup-taken');

  await mongoose.connect(process.env.MONGO_URI);
  const dbName = mongoose.connection.name;
  if (dbName !== DEV_DB && !backupTaken) {
    await mongoose.disconnect();
    console.error(`Stopped: this is database "${dbName}", not ${DEV_DB}. Take an Atlas export first, then add --backup-taken.`);
    process.exitCode = 1;
    return;
  }

  const events = await HistoryEvent.find({ eventType: 'ROLE_CHANGED' }).select('userId occurredAt details').lean();
  const ids = [...new Set(events.map(e => String(e.userId)))];
  const users = await User.find({ _id: { $in: ids } }).select('_id lastStudentCohort lastStaffPosition').lean();
  const { updates, counts } = planLastRoleDetails(events, users);

  console.log(`Database: ${dbName}${apply ? '' : ' (dry run, nothing is written)'}`);
  console.log(`Role changes in History: ${counts.events}`);
  console.log(`  used: ${counts.used}   without details: ${counts.noDetails}   staff to staff or not readable: ${counts.notUsable}`
    + `   account deleted: ${counts.accountGone}   field already set: ${counts.alreadySet}`);
  console.log(`Accounts to fill: ${counts.accounts}`);
  for (const u of updates) console.log(`  ${u.userId}  ${Object.entries(u.set).map(([k, v]) => `${k} = "${v}"`).join(', ')}`);

  if (apply && updates.length) {
    let written = 0;
    for (const u of updates) {
      // The filter repeats "still empty", so a value set meanwhile by the Admin's form is never overwritten.
      const empty = Object.fromEntries(Object.keys(u.set).map(k => [k, { $in: [null, ''] }]));
      const r = await User.updateOne({ _id: u.userId, ...empty }, { $set: u.set });
      written += r.modifiedCount;
    }
    console.log(`Written: ${written} account${written === 1 ? '' : 's'}.`);
  }
  await mongoose.disconnect();
})().catch(async (e) => {
  console.error(e.message);
  process.exitCode = 1;
  await mongoose.disconnect().catch(() => {});
});
