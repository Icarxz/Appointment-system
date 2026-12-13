// Semester keys and Set A / Set B week parity. Pure functions (no database). Dates are Manila calendar days 'YYYY-MM-DD'.
//
// A semester key looks like "2026-2027-S1" (First Semester) or "2026-2027-S2" (Second Semester). Keys sort in time order
// as plain strings, which the schedule code relies on ("latest semester on or before ..." is a string comparison).
//
// Which semester a date belongs to comes from utils/termCalendar.js (an Admin-defined term wins over the default calendar).
// Only First and Second Semester have schedules. A Summer term and the May-July default gap are breaks: on a break the
// schedule of the most recent semester keeps applying (owner decision, Dec 4 2026), the same rule as carry-over.
//
// Week parity: weeks run Monday to Sunday. The week that contains the semester's start date (or the next week, when it
// starts on a weekend) is the "first week set" (Admin setting on the term, default A); the next week is the other set. Dates before the start count
// backwards the same way, so a break that falls back to the previous semester keeps alternating without a jump.

const { isValidDateString, termForDate } = require('./termCalendar');

const KEY_RE = /^(\d{4})-(\d{4})-S([12])$/;
const SETS = ['A', 'B'];

function isSemesterKey(key) {
  const m = KEY_RE.exec(String(key || ''));
  return Boolean(m) && Number(m[2]) === Number(m[1]) + 1;
}

function parseKey(key) {
  if (!isSemesterKey(key)) return null;
  const m = KEY_RE.exec(key);
  return { academicYear: `${m[1]}-${m[2]}`, startYear: Number(m[1]), semester: Number(m[3]) };
}

const makeKey = (academicYear, semester) => `${academicYear}-S${semester}`;

function previousSemesterKey(key) {
  const p = parseKey(key);
  if (!p) return null;
  return p.semester === 2 ? makeKey(p.academicYear, 1) : makeKey(`${p.startYear - 1}-${p.startYear}`, 2);
}

function nextSemesterKey(key) {
  const p = parseKey(key);
  if (!p) return null;
  return p.semester === 1 ? makeKey(p.academicYear, 2) : makeKey(`${p.startYear + 1}-${p.startYear + 2}`, 1);
}

// 1, 2 or null for an Admin term: the explicit `semester` field wins, otherwise the name ("First Semester", "1st Sem", ...).
function semesterNumberOfTerm(term) {
  if (!term) return null;
  if (term.semester === 1 || term.semester === 2) return term.semester;
  const name = String(term.name || '').toLowerCase();
  if (/\b(first|1st)\b/.test(name)) return 1;
  if (/\b(second|2nd)\b/.test(name)) return 2;
  return null;
}

// The semester key of a date, or null on a break (Summer term, or May-July with no Admin term).
function semesterKeyForDate(dateString, terms = []) {
  const info = termForDate(dateString, terms);
  if (!info) return null;
  const hit = info.source === 'admin'
    ? terms.find(t => t.academicYear === info.academicYear && t.name === info.name && t.startDate <= dateString && dateString <= t.endDate)
    : null;
  const n = semesterNumberOfTerm(hit || info);
  return n ? makeKey(info.academicYear, n) : null;
}

// The semester whose schedule applies on a date: the date's own semester, or on a break the semester that ended before it.
function ceilingKeyForDate(dateString, terms = []) {
  if (!isValidDateString(dateString)) return null;
  const own = semesterKeyForDate(dateString, terms);
  if (own) return own;
  const info = termForDate(dateString, terms);
  if (info && info.academicYear) return makeKey(info.academicYear, 2); // a Summer term belongs to the academic year that is ending
  const year = Number(dateString.slice(0, 4));                      // May-July default gap
  return makeKey(`${year - 1}-${year}`, 2);
}

// Start date and first week set of a semester. An Admin term for it wins; otherwise Aug 1 / Jan 1 and Set A.
function semesterInfo(key, terms = []) {
  const p = parseKey(key);
  if (!p) return null;
  const admin = terms
    .filter(t => t.academicYear === p.academicYear && semesterNumberOfTerm(t) === p.semester && isValidDateString(t.startDate))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (admin) {
    return { key, startDate: admin.startDate, endDate: admin.endDate, firstWeekSet: admin.firstWeekSet === 'B' ? 'B' : 'A', source: 'admin' };
  }
  return p.semester === 1
    ? { key, startDate: `${p.startYear}-08-01`, endDate: `${p.startYear}-12-31`, firstWeekSet: 'A', source: 'default' }
    : { key, startDate: `${p.startYear + 1}-01-01`, endDate: `${p.startYear + 1}-04-30`, firstWeekSet: 'A', source: 'default' };
}

const DAY_MS = 86400000;
const utcDays = (d) => Date.parse(`${d}T00:00:00Z`) / DAY_MS;
// Monday of the week containing the date (weeks start Monday), as a day number.
const mondayDays = (d) => { const n = utcDays(d); const dow = new Date(n * DAY_MS).getUTCDay(); return n - ((dow + 6) % 7); };

// The first week of a semester: the week of its start date, or the next week when it starts on a Saturday or Sunday
// (the default First Semester starts Aug 1, which can be a weekend; its first teaching week must be the first set).
const anchorMondayDays = (start) => {
  const dow = new Date(utcDays(start) * DAY_MS).getUTCDay();
  return dow === 6 || dow === 0 ? mondayDays(start) + 7 : mondayDays(start);
};

function mondayOf(dateString) {
  if (!isValidDateString(dateString)) throw new Error(`Not a date: ${dateString}`);
  return new Date(mondayDays(dateString) * DAY_MS).toISOString().slice(0, 10);
}

// 'A' or 'B' for the week that contains dateString.
function weekSetForDate(dateString, { startDate, firstWeekSet = 'A' } = {}) {
  if (!isValidDateString(dateString)) throw new Error(`Not a date: ${dateString}`);
  if (!isValidDateString(startDate)) throw new Error(`Not a semester start date: ${startDate}`);
  const first = firstWeekSet === 'B' ? 'B' : 'A';
  const weeks = Math.round((mondayDays(dateString) - anchorMondayDays(startDate)) / 7);
  const even = ((weeks % 2) + 2) % 2 === 0;
  return even ? first : (first === 'A' ? 'B' : 'A');
}

// "2026-2027-S1" -> "1st Semester 2026-2027" (the same words as semesterLabel in frontend/src/utils/scheduleEditorState.ts).
function semesterLabel(key) {
  const p = parseKey(key);
  return p ? `${p.semester === 1 ? '1st' : '2nd'} Semester ${p.academicYear}` : 'this semester';
}

module.exports = {
  SETS, isSemesterKey, parseKey, makeKey, previousSemesterKey, nextSemesterKey, semesterNumberOfTerm,
  semesterKeyForDate, ceilingKeyForDate, semesterInfo, mondayOf, weekSetForDate, semesterLabel,
};
