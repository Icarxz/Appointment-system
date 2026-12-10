// Fills History for appointments that have no History events, or whose current status History never
// recorded (records made before History was written per action, Nov 25). See utils/historyBackfill.js.
//
// Run from the backend folder:
//   node scripts/backfillHistoryEvents.js --database=NAME         dry run: counts and a few samples, writes nothing
//                                                                 (--database is optional here; given, it stops unless MONGO_URI opens NAME)
//   node scripts/backfillHistoryEvents.js --apply --database=NAME writes, only if NAME is the database MONGO_URI opens
// Options: --include-demo also fills records made by scripts/demoData.js (skipped by default).
//
// Take a backup before --apply on any shared database. Running it again adds nothing for appointments it already filled.
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const HistoryEvent = require('../models/HistoryEvent');
const { planBackfill } = require('../utils/historyBackfill');

const CHUNK = 500; // events per write; an appointment's events are never split across writes

function argValue(name) {
  const hit = process.argv.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
}

async function backfillHistoryEvents({ apply = false, database = '', includeDemo = false } = {}) {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Configure backend/.env first.');
  await mongoose.connect(process.env.MONGO_URI);
  try {
    const dbName = mongoose.connection.name;
    console.log(`Database: ${dbName}`);
    if (database && database !== dbName) throw new Error(`Stopped before reading: MONGO_URI opens ${dbName}, not ${database}.`);
    if (apply && database !== dbName) {
      throw new Error(`Nothing was written. To write to this database, pass --apply --database=${dbName} (after a backup).`);
    }

    const appointments = await Appointment.find({}).lean();
    const events = await HistoryEvent.find({ 'details.appointmentId': { $exists: true } })
      .select('eventType occurredAt details.appointmentId details.toStatus').lean();
    console.log(`History events now: ${await HistoryEvent.estimatedDocumentCount()} (${events.length} about appointments).`);

    const { groups, summary } = planBackfill(appointments, events, { includeDemo });
    console.log(JSON.stringify(summary, null, 2));
    console.log('Samples (no names):');
    for (const group of groups.slice(0, 5)) {
      for (const doc of group.docs) {
        console.log(`  ${group.appointmentId} ${doc.details.recordRole.padEnd(7)} ${doc.eventType.padEnd(26)} ${doc.occurredAt.toISOString()} ${doc.actorRole.padEnd(7)} ${doc.details.toStatus || doc.details.status} (time from ${doc.details.occurredAtSource})`);
      }
    }

    if (!apply) {
      console.log('Dry run only. Nothing was written.');
      return summary;
    }

    let written = 0;
    let batch = [];
    for (const group of groups) {
      if (batch.length && batch.length + group.docs.length > CHUNK) {
        written += (await HistoryEvent.insertMany(batch, { ordered: true })).length;
        batch = [];
      }
      batch.push(...group.docs);
    }
    if (batch.length) written += (await HistoryEvent.insertMany(batch, { ordered: true })).length;
    console.log(`Wrote ${written} History events for ${groups.length} appointments.`);
    return { ...summary, written };
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  backfillHistoryEvents({
    apply: process.argv.includes('--apply'),
    database: argValue('database'),
    includeDemo: process.argv.includes('--include-demo'),
  }).catch((error) => {
    console.error('History backfill failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { backfillHistoryEvents };
