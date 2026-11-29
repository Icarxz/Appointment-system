// LOCAL TEST HELPER. Reshapes YOUR OWN test accounts so they look like the old live accounts, to test login.
// It only works on the database named "ua_sync_dev" and refuses anything else (including the live "test" database).
// Run from the backend folder. Dry run by default; nothing is written without --apply.
//
//   node scripts\legacyShapesLocal.js C:\path\legacy-plan.json            (dry run: shows what would change)
//   node scripts\legacyShapesLocal.js C:\path\legacy-plan.json --apply    (changes the accounts, saves a backup file)
//   node scripts\legacyShapesLocal.js C:\path\legacy-plan.json --restore  (puts the accounts back from the backup file)
//
// legacy-plan.json (keep it OUTSIDE the repo, it holds email addresses):
//   { "accounts": [ { "email": "test1@school.edu.ph", "shape": "OLD" }, { "email": "test2@school.edu.ph", "shape": "NEEDS_CONFIRM" } ] }
//
// Shapes: OLD, NEEDS_CONFIRM, STUDENT_NO_ID, FUTURE_ID, RESTRICTED, MODERN (MODERN = a healthy account under the new rules).
// The account must already exist in ua_sync_dev (sign in with it once first).
const path = require('path');
const fs = require('fs');

const SHAPES = ['OLD', 'NEEDS_CONFIRM', 'STUDENT_NO_ID', 'FUTURE_ID', 'RESTRICTED', 'MODERN'];
const TOUCHED = ['accountStatus', 'onboardingComplete', 'activatedAt', 'credentialsConfirmedAt', 'schoolId', 'facultyId', 'noIdYet'];
const DATE_FIELDS = ['activatedAt', 'credentialsConfirmedAt'];
const UNSET = '__UNSET__';

// Pure: what to change for one account. doc = the stored account.
function planAccount(doc, shape, now = new Date()) {
  const set = {};
  const unset = {};
  const year = now.getFullYear();
  const idField = doc.role === 'STUDENT' ? 'schoolId' : 'facultyId';
  switch (shape) {
    case 'OLD':
      Object.assign(set, { accountStatus: 'ACTIVE', onboardingComplete: true, activatedAt: null, credentialsConfirmedAt: null });
      break;
    case 'NEEDS_CONFIRM':
      if (!['STUDENT', 'FACULTY', 'DEAN'].includes(doc.role)) return { skip: 'only Student, Faculty and Dean accounts are asked to confirm' };
      if (!doc.programPosition || !doc[idField]) return { skip: 'needs a position and an ID first (set them in the Admin screen)' };
      Object.assign(set, { accountStatus: 'ACTIVE', onboardingComplete: false, credentialsConfirmedAt: null });
      break;
    case 'STUDENT_NO_ID':
      if (doc.role !== 'STUDENT') return { skip: 'only for a Student account' };
      unset.schoolId = true;
      Object.assign(set, { noIdYet: true, onboardingComplete: true, accountStatus: 'ACTIVE' });
      break;
    case 'FUTURE_ID': {
      const n = String(Math.floor(10000 + Math.random() * 90000));
      if (doc.role === 'STUDENT') set.schoolId = `${year + 1}-S${n}`;
      else if (doc.role === 'FACULTY' || doc.role === 'DEAN') set.facultyId = `${year + 1}S-${n}`;
      else return { skip: 'Admin accounts have no ID' };
      Object.assign(set, { onboardingComplete: true, accountStatus: 'ACTIVE' });
      break;
    }
    case 'RESTRICTED':
      set.accountStatus = 'RESTRICTED';
      break;
    case 'MODERN':
      Object.assign(set, { accountStatus: 'ACTIVE', onboardingComplete: true, activatedAt: now, credentialsConfirmedAt: now });
      break;
    default:
      return { skip: `unknown shape "${shape}" (use one of ${SHAPES.join(', ')})` };
  }
  return { set, unset };
}

// Pure: the values the touched fields have now, so they can be put back.
function backupOf(doc) {
  const before = {};
  for (const f of TOUCHED) before[f] = Object.prototype.hasOwnProperty.call(doc, f) ? doc[f] : UNSET;
  return before;
}

// Pure: turns a saved "before" into an update that restores it.
function restoreOps(before) {
  const set = {};
  const unset = {};
  for (const f of TOUCHED) {
    if (!(f in before)) continue;
    if (before[f] === UNSET) unset[f] = true;
    else set[f] = DATE_FIELDS.includes(f) && before[f] ? new Date(before[f]) : before[f];
  }
  return { set, unset };
}

const mask = (email) => String(email).replace(/^(.{2}).*(@.*)$/, '$1***$2');
const update = (ops) => ({ ...(Object.keys(ops.set).length ? { $set: ops.set } : {}), ...(Object.keys(ops.unset).length ? { $unset: ops.unset } : {}) });

async function main(argv = process.argv.slice(2)) {
  const [planFile, ...flags] = argv;
  if (!planFile) throw new Error('Give the plan file path. See the comments at the top of this file.');
  const apply = flags.includes('--apply');
  const restore = flags.includes('--restore');
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  const backupFile = `${planFile}.backup.json`;

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mongoose = require('mongoose');
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set.');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const dbName = mongoose.connection.name;
  console.log('Connected to database:', dbName);
  if (dbName !== 'ua_sync_dev') throw new Error(`Refusing to run: connected to "${dbName}", not "ua_sync_dev". Nothing was changed.`);
  const users = mongoose.connection.collection('users');

  if (restore) {
    const saved = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    for (const entry of saved) {
      const ops = restoreOps(entry.before);
      await users.updateOne({ _id: new mongoose.Types.ObjectId(entry.id) }, update(ops));
      console.log('restored', mask(entry.email));
    }
    console.log('Done. Accounts are back as they were before --apply.');
    return;
  }

  const saved = fs.existsSync(backupFile) ? JSON.parse(fs.readFileSync(backupFile, 'utf8')) : [];
  for (const item of plan.accounts || []) {
    const email = String(item.email || '').trim();
    const doc = await users.findOne({ email: { $in: [email.toLowerCase(), email] } });
    if (!doc) { console.log(`- ${mask(email)}: not found in ${dbName} (sign in with it once first)`); continue; }
    const result = planAccount(doc, item.shape);
    if (result.skip) { console.log(`- ${mask(email)} (${doc.role}): skipped, ${result.skip}`); continue; }
    console.log(`- ${mask(email)} (${doc.role}) -> ${item.shape}: set ${Object.keys(result.set).join(', ') || 'nothing'}${Object.keys(result.unset).length ? '; remove ' + Object.keys(result.unset).join(', ') : ''}`);
    if (!apply) continue;
    if (!saved.some(s => s.id === String(doc._id))) saved.push({ id: String(doc._id), email, before: backupOf(doc) }); // first state is kept
    await users.updateOne({ _id: doc._id }, update(result));
  }
  if (apply) {
    fs.writeFileSync(backupFile, JSON.stringify(saved, null, 2));
    console.log(`Applied. Backup saved to ${backupFile}. Undo with --restore.`);
  } else {
    console.log('Dry run: nothing was changed. Add --apply to make these changes.');
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => { console.error('Failed:', e.message); process.exit(1); });
}

module.exports = { planAccount, backupOf, restoreOps, main, SHAPES };
