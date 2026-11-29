// READ-ONLY audit: how do the accounts already in a database fare under the new account rules?
// It only runs find(). It never saves, updates or deletes anything, and it prints no emails or names (ids and counts only).
//
// Run from the backend folder (it uses MONGO_URI from the environment or from backend/.env):
//   node scripts/auditLegacyAccounts.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const { validateId } = require('../utils/idValidator');
const { requiresCredentialConfirmation, isProfileComplete } = require('../utils/signInPolicy');

const bump = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };

async function main() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set.');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  console.log('Connected to database:', mongoose.connection.name, '(read-only audit)');

  const users = await User.find({}).lean();
  const byRole = {}; const byStatus = {};
  const problems = { badStudentId: [], badEmployeeId: [], futureIdYear: [], missingPositionButRequired: [], studentWithoutId: [] };
  let needsConfirm = 0; let missingActivatedAt = 0; let incompleteProfile = 0; let neverConfirmed = 0;

  for (const u of users) {
    bump(byRole, u.role || '(none)');
    bump(byStatus, u.accountStatus || '(none)');
    if (!u.activatedAt) missingActivatedAt++;
    if (!u.credentialsConfirmedAt) neverConfirmed++;
    if (requiresCredentialConfirmation(u)) needsConfirm++;
    if (!isProfileComplete(u)) incompleteProfile++;

    if (u.role === 'STUDENT') {
      if (!u.schoolId) problems.studentWithoutId.push(String(u._id));
      else {
        const r = validateId(u.schoolId, 'STUDENT');
        if (!r.ok) (/year in this ID/.test(r.error) ? problems.futureIdYear : problems.badStudentId).push(String(u._id));
      }
    }
    if (u.role === 'FACULTY' || u.role === 'DEAN') {
      if (u.facultyId) {
        const r = validateId(u.facultyId, 'EMPLOYEE');
        if (!r.ok) (/year in this ID/.test(r.error) ? problems.futureIdYear : problems.badEmployeeId).push(`${u.role}:${u._id}`);
      }
    }
    if (u.onboardingComplete !== false && !u.programPosition) problems.missingPositionButRequired.push(`${u.role}:${u._id}`);
  }

  console.log('\nTotal accounts:', users.length);
  console.log('By role:', byRole);
  console.log('By account status:', byStatus);
  console.log('\nWithout activatedAt (History shows "Not available"):', missingActivatedAt);
  console.log('Never confirmed credentials (harmless for finished accounts):', neverConfirmed);
  console.log('Would be asked to confirm credentials at next sign-in:', needsConfirm);
  console.log('Profile incomplete (read-only until an Admin adds the ID or they finish onboarding):', incompleteProfile);
  console.log('\nPossible save() failures after the new rules (ids only, first 15 each):');
  for (const [k, list] of Object.entries(problems)) {
    console.log(`- ${k}: ${list.length}`, list.slice(0, 15));
  }
  console.log('\nNothing was changed in the database.');
}

main().catch(e => { console.error('Audit failed:', e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
