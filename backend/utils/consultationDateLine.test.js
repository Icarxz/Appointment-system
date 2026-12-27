// CCIS Sync 18 (owner, Dec 27, 2026): request and approval notices label the day of the consultation like the screens.
const test = require('node:test');
const assert = require('node:assert/strict');
const { consultationDay, consultationDateLine } = require('./notify');

test('"Consultation date: Tue, Jan 12, 2027, 9:00 AM", the day as written (no time zone shift)', () => {
  assert.equal(consultationDay('2027-01-12'), 'Tue, Jan 12, 2027');
  assert.equal(consultationDateLine('2027-01-12', '09:00'), 'Consultation date: Tue, Jan 12, 2027, 9:00 AM');
  assert.equal(consultationDateLine('2026-12-30', '14:30'), 'Consultation date: Wed, Dec 30, 2026, 2:30 PM');
  assert.equal(consultationDateLine('2026-12-31', '00:15'), 'Consultation date: Thu, Dec 31, 2026, 12:15 AM');
});

test('the request and approval notices use it (read from the route file)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'routes', 'faculty.js'), 'utf8');
  // the saved request, not the request body: a group join takes the session's date, time and Purpose
  assert.match(src, /requested a consultation appointment\. \$\{consultationDateLine\(newAppointment\.date, newAppointment\.time\)\}\. Purpose: \$\{String\(newAppointment\.reason\)/);
  assert.match(src, /was \$\{verb\}\. \$\{consultationDateLine\(targetApt\.date, targetApt\.time\)\}\./);
  assert.match(src, /was approved at a different time\. \$\{consultationDateLine\(targetApt\.date, targetApt\.time\)\} \(/);
  assert.match(src, /at a different time\. \$\{consultationDateLine\(first\.date, plan\.time\)\}/);
  assert.match(src, /`\. \$\{consultationDateLine\(first\.date, first\.time\)\}\.`/);
});
