// CCIS Sync 11: an imported class may not clash with a class in another account's schedule (owner, Dec 19, 2026).
//   A. the same class (course and section) at an overlapping time   -> blocks the import
//   B. the same room at an overlapping time                         -> blocks the import
//   C. the same section at an overlapping time, another course       -> warning only
// Only the other account's tab in use this week counts (not tabs on standby). Disabled accounts and the account
// being imported for are left out. There is no Admin exception: a blocked clash is never imported.
// Privacy: a faculty member or Dean is never told whose schedule it is or what that class is; the Admin is.
//
// findClassConflicts is pure; loadOtherSchedules reads the database.
const User = require('../models/User');
const { loadDatedSchedules } = require('./scheduleResolver');
const { weekPattern } = require('./tabReads');
const { toScheduleRecord } = require('./scheduleDraft');
const { manilaNow } = require('./manilaTime');

const DISABLED = ['RESTRICTED', 'ARCHIVED'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Rooms that do not name a real room, so two classes "in" them never clash.
const NO_ROOM = new Set(['', 'TBA', 'TBD', 'NA', 'NONE', 'ONLINE', 'VIRTUAL', 'ASYNC', 'ASYNCHRONOUS']);

const minutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmt12 = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const at = (r) => `${DAY_NAMES[r.dayOfWeek]} ${fmt12(r.startTime)}`;
const span = (r) => `${DAY_NAMES[r.dayOfWeek]} ${fmt12(r.startTime)} to ${fmt12(r.endTime)}`;
// Compared without case, spaces, dots or dashes: "LIS 6" = "lis6", "BLIS 2-A" = "BLIS2A".
const key = (s) => String(s || '').toUpperCase().replace(/[\s.\-_/]+/g, '');
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// A Schedule row keeps the section inside the subject: "LIS 6 (BLIS 2-A)".
function splitSubject(subject) {
  const text = tidy(subject);
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(text);
  return m ? { course: m[1], section: m[2] } : { course: text, section: '' };
}

function usable(r) {
  return r && Number.isInteger(Number(r.dayOfWeek)) && TIME_RE.test(r.startTime) && TIME_RE.test(r.endTime) && minutes(r.endTime) > minutes(r.startTime);
}
function describe(r) {
  const { course, section } = splitSubject(r.subject);
  const room = tidy(r.room);
  return { ...r, dayOfWeek: Number(r.dayOfWeek), course, section, room, courseKey: key(course), sectionKey: key(section), roomKey: NO_ROOM.has(key(room)) ? '' : key(room) };
}
const overlaps = (a, b) => a.dayOfWeek === b.dayOfWeek && minutes(a.startTime) < minutes(b.endTime) && minutes(b.startTime) < minutes(a.endTime);

function messageFor(kind, mine, theirs, owner, viewerRole) {
  const admin = viewerRole === 'ADMIN';
  if (kind === 'A') {
    return admin
      ? `${at(mine)}: ${tidy(mine.subject)} is already in ${owner.name}'s schedule (${span(theirs)}${theirs.room ? `, room ${theirs.room}` : ''}). A class can be in only one schedule.`
      : `${at(mine)}: ${tidy(mine.subject)} is already in another faculty member's schedule at this time. A class can be in only one schedule. If it is your class, contact the System Administrator.`;
  }
  if (kind === 'B') {
    return admin
      ? `${at(mine)}: room ${mine.room} is already used at this time by ${owner.name} (${tidy(theirs.subject)}, ${span(theirs)}).`
      : `${at(mine)}: room ${mine.room} is already used at this time in another faculty member's schedule. Check the room and time against the scan.`;
  }
  return admin
    ? `${at(mine)}: section ${mine.section} already has ${tidy(theirs.subject)} with ${owner.name} at this time (${span(theirs)}). Check the section and time.`
    : `${at(mine)}: section ${mine.section} already has another class at this time in another faculty member's schedule. Check the section and time against the scan.`;
}

// draftClasses: the import's rows ({ id, dayOfWeek, startTime, endTime, subject, section, room }).
// others: [{ facultyId, name, classes: Schedule rows }] (the other accounts' tab in use).
// Returns { errors, warnings } in validateDraft's shape (code, message, ref). One clash per row: A before B; C only without A or B.
function findClassConflicts(draftClasses = [], others = [], viewerRole = '') {
  const errors = [], warnings = [];
  const theirs = [];
  for (const o of others) for (const c of o.classes || []) if (usable(c)) theirs.push({ owner: o, row: describe(c) });
  for (const c of draftClasses) {
    const record = toScheduleRecord(c);
    if (!usable(record)) continue; // a broken time is already an error of its own
    const mine = describe(record);
    const ref = { type: 'class', id: c.id };
    let a = null, b = null, cc = null;
    for (const t of theirs) {
      if (!overlaps(mine, t.row)) continue;
      const sameSection = !!mine.sectionKey && mine.sectionKey === t.row.sectionKey;
      const sameCourse = !!mine.courseKey && mine.courseKey === t.row.courseKey;
      if (sameSection && sameCourse) { if (!a) a = t; } else if (sameSection && !cc) cc = t;
      if (mine.roomKey && mine.roomKey === t.row.roomKey && !b) b = t;
    }
    if (a) errors.push({ code: 'CLASS_IN_OTHER_SCHEDULE', message: messageFor('A', mine, a.row, a.owner, viewerRole), ref });
    else if (b) errors.push({ code: 'ROOM_IN_USE', message: messageFor('B', mine, b.row, b.owner, viewerRole), ref });
    else if (cc) warnings.push({ code: 'SECTION_BUSY', message: messageFor('C', mine, cc.row, cc.owner, viewerRole), ref });
  }
  return { errors, warnings };
}

// The classes of every other enabled Faculty and Dean account, from the tab each one uses this week.
async function loadOtherSchedules(facultyId, date = manilaNow().dateStr) {
  const users = await User.find({ _id: { $ne: facultyId }, role: { $in: ['FACULTY', 'DEAN'] }, accountStatus: { $nin: DISABLED } }).select('name').lean();
  if (!users.length) return [];
  const schedules = await loadDatedSchedules(users.map(u => u._id));
  return users.map(u => ({ facultyId: String(u._id), name: u.name, classes: weekPattern(schedules.get(String(u._id)), date).classes || [] }));
}

async function classConflicts(facultyId, draftClasses, viewerRole) {
  if (!draftClasses || !draftClasses.length) return { errors: [], warnings: [] };
  return findClassConflicts(draftClasses, await loadOtherSchedules(facultyId), viewerRole);
}

// Adds the clashes to a validateDraft report (in place) and returns it.
function withConflicts(report, found) {
  if (!found.errors.length && !found.warnings.length) return report;
  report.errors.push(...found.errors);
  report.warnings.push(...found.warnings);
  report.ok = report.errors.length === 0;
  if (report.summary) report.summary = { ...report.summary, errorCount: report.errors.length, warningCount: report.warnings.length };
  return report;
}

module.exports = { findClassConflicts, loadOtherSchedules, classConflicts, withConflicts, splitSubject };
