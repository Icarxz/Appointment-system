// The ONE overlap rule and entry check for schedule entries (Doc 1 section 7). Pure: no database.
// The browser copy will be frontend/src/utils/scheduleRules.ts; both run utils/scheduleRules.fixtures.json in their
// tests, so the two copies cannot silently drift apart. Change the fixture first, then both copies.
//
// Entry types: 'class' (Schedule), 'consultation' (official ConsultationHours), 'added' (AddedConsultationHours).
// Every entry has a weekSet: 'ALL' (every week), 'A' (Set A weeks only) or 'B' (Set B weeks only).
//
// Two entries CONFLICT only if all three hold:
//   1. same day of the week,
//   2. their times overlap (back-to-back is fine: one ending 10:00 and one starting 10:00 do not conflict),
//   3. their sets meet: A with A, B with B, ALL with anything. A and B never conflict.
// This applies to every pair of types (class/class, class/consultation, consultation/consultation, added/...).
//
// Added hours (Doc 3 Q2, Q4) may be on any day, Saturday and Sunday included, and are either "Every week"
// (repeat: true, the default and what every older row is) or "This week only" (repeat: false, with a date
// "YYYY-MM-DD"; the day of the week comes from the date). Two one-time entries on different dates never conflict.
// A one-time entry is checked against weekly entries of its day in every set (the rule has no calendar, so it
// cannot tell whether its date is a Set A or a Set B week; this errs on the safe side).
//
// Set A / Set B turned off (Doc 3 Q6): the faculty member picks the set to keep (keepSet). Its entries then apply
// every week and the other set's entries stay saved "on standby": they take no part in anything until Set A / Set B
// is turned on again. effectiveSet() / inEffect() give the entries as they apply.

const { isClassDay, isConsultationDay, parseDay } = require('./daySettings');
const { hoursTotalError } = require('./consultationHoursRule');

const TYPES = ['class', 'consultation', 'added'];
const WEEK_SETS = ['ALL', 'A', 'B'];
const STEP = 30;
const FIRST_MINUTE = 7 * 60;       // 7:00 AM (classes and official hours)
const LAST_MINUTE = 19 * 60;       // 7:00 PM
const ADDED_FIRST_MINUTE = 450;    // 7:30 AM: added hours keep the booking window they always had (utils/slots.js)
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TYPE_LABEL = { class: 'class', consultation: 'consultation hours', added: 'added consultation hours' };

const minutes = (t) => (typeof t === 'string' && TIME_RE.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
const fmt12 = (t) => { const m = minutes(t); const h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const setOf = (e) => (e && WEEK_SETS.includes(e.weekSet) ? e.weekSet : 'ALL');

function setsIntersect(a = 'ALL', b = 'ALL') {
  if (a === 'ALL' || b === 'ALL') return true;
  return a === b;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (d) => typeof d === 'string' && DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const dayOfDate = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
// "This week only" added hours: repeat false with a date.
const isOneTime = (e) => Boolean(e) && e.repeat === false && isDate(e.date);

function entriesConflict(x, y) {
  if (!x || !y) return false;
  if (isOneTime(x) && isOneTime(y) && x.date !== y.date) return false;
  if (Number(x.dayOfWeek) !== Number(y.dayOfWeek)) return false;
  const xs = minutes(x.startTime), xe = minutes(x.endTime), ys = minutes(y.startTime), ye = minutes(y.endTime);
  if ([xs, xe, ys, ye].some(Number.isNaN) || xe <= xs || ye <= ys) return false;
  if (!(xs < ye && ys < xe)) return false;
  if (isOneTime(x) || isOneTime(y)) return true;
  return setsIntersect(setOf(x), setOf(y));
}

// The set an entry applies in for a semester { alternation, keepSet }: its own set while Set A / Set B is on; with it
// off, 'ALL' for every-week entries and the kept set, and null for the other set (on standby, not in effect).
// Off with no keepSet (older data) reads every entry as every week, as before.
function effectiveSet(entry, semester = {}) {
  const s = setOf(entry);
  if (semester.alternation) return s;
  if (s === 'ALL' || !semester.keepSet || s === semester.keepSet) return 'ALL';
  return null;
}
// The entries in effect for a semester, each with its effective weekSet. Standby entries are left out.
function inEffect(entries = [], semester = {}) {
  const out = [];
  for (const e of entries) {
    const set = effectiveSet(e, semester);
    if (set) out.push(set === setOf(e) ? e : { ...e, weekSet: set });
  }
  return out;
}
const isStandby = (entry, semester = {}) => effectiveSet(entry, semester) === null;
// A one-time entry whose date is before `today` ("YYYY-MM-DD") is over; it stays in the history only.
const isExpired = (entry, today) => isOneTime(entry) && entry.date < today;

// Every conflicting pair in a list: [[i, j], ...] by index (i < j).
function findConflicts(entries = []) {
  const pairs = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (entriesConflict(entries[i], entries[j])) pairs.push([i, j]);
    }
  }
  return pairs;
}

const describe = (e) => {
  const what = e.type === 'class' ? (e.subject || 'a class') : TYPE_LABEL[e.type] || 'another entry';
  const set = setOf(e) === 'ALL' || isOneTime(e) ? '' : ` (Set ${setOf(e)})`;
  const when = isOneTime(e) ? `${DAY_NAMES[Number(e.dayOfWeek)] || ''} ${e.date} only` : DAY_NAMES[Number(e.dayOfWeek)] || '';
  return `${what}${set}, ${when} ${fmt12(e.startTime)} - ${fmt12(e.endTime)}`;
};
const conflictMessage = (a, b) => `Overlaps ${describe(b)}.`;

// Checks one entry on its own and returns a cleaned copy. raw.weekSet defaults to 'ALL'.
//   { ok: true, value } or { ok: false, error }
function validateEntryShape(type, raw) {
  if (!TYPES.includes(type)) return { ok: false, error: 'Unknown entry type.' };
  const dayOfWeek = parseDay(raw && raw.dayOfWeek);
  const startTime = raw && raw.startTime;
  const endTime = raw && raw.endTime;
  const weekSet = raw && raw.weekSet !== undefined && raw.weekSet !== null && raw.weekSet !== '' ? raw.weekSet : 'ALL';
  if (!WEEK_SETS.includes(weekSet)) return { ok: false, error: 'Choose Every week, Set A or Set B.' };

  const value = { dayOfWeek, startTime, endTime, weekSet };
  if (type === 'class') {
    value.subject = text(raw && raw.subject, 100);
    value.room = text(raw && raw.room, 60);
    if (!value.subject) return { ok: false, error: 'Subject is required.' };
    if (!value.room) return { ok: false, error: 'Room is required.' };
    if (!isClassDay(dayOfWeek)) return { ok: false, error: 'Day must be Sunday to Saturday.' };
  } else if (type === 'added') {
    // Every week (default) or This week only (a date; its day of the week is used, and it has no week set).
    value.repeat = !(raw && (raw.repeat === false || raw.repeat === 'false'));
    value.date = null;
    if (!value.repeat) {
      if (!isDate(raw && raw.date)) return { ok: false, error: 'Choose the date for "This week only" hours.' };
      value.date = raw.date;
      value.dayOfWeek = dayOfDate(raw.date);
      value.weekSet = 'ALL';
    } else if (!isClassDay(dayOfWeek)) {
      return { ok: false, error: 'Day must be Sunday to Saturday.' };
    }
  } else if (!isConsultationDay(dayOfWeek)) {
    return { ok: false, error: 'Consultation hours are only available Monday to Friday.' };
  }
  const s = minutes(startTime), e = minutes(endTime);
  if (Number.isNaN(s) || Number.isNaN(e)) return { ok: false, error: 'Start and end must be times like 09:30.' };
  if (s % STEP || e % STEP) return { ok: false, error: 'Times must be on the hour or half hour.' };
  if (e <= s) return { ok: false, error: 'The end time must be after the start time.' };
  const first = type === 'added' ? ADDED_FIRST_MINUTE : FIRST_MINUTE;
  if (s < first || e > LAST_MINUTE) {
    return { ok: false, error: type === 'added' ? 'Added hours must fall between 7:30 AM and 7:00 PM.' : `${type === 'class' ? 'Classes' : 'Consultation hours'} must fall between 7:00 AM and 7:00 PM.` };
  }
  return { ok: true, value };
}

const length = (h) => Math.max(0, minutes(h.endTime) - minutes(h.startTime)) || 0;

// Weekly official consultation total. Without alternation: one week. With alternation: a Set A week (every-week + A)
// and a Set B week (every-week + B) must EACH meet the rule (240 minutes for everyone, utils/consultationHoursRule.js).
// Pass the entries in effect (inEffect()), so standby entries are not counted.
// Returns an error message or null.
function weeklyTotalsError(role, hours = [], alternation = false) {
  const sum = (pred) => hours.filter(pred).reduce((t, h) => t + length(h), 0);
  if (!alternation) return hoursTotalError(role, sum(() => true));
  for (const set of ['A', 'B']) {
    const err = hoursTotalError(role, sum(h => setOf(h) === 'ALL' || setOf(h) === set));
    if (err) return `In Set ${set} weeks: ${err}`;
  }
  return null;
}

// Does an entry take place in a week whose set is weekSetOfDate ('A', 'B', or null when the semester does not alternate)?
function appliesInWeek(entry, weekSetOfDate) {
  if (!weekSetOfDate || isOneTime(entry)) return true; // a one-time entry is matched by its date instead
  return setOf(entry) === 'ALL' || setOf(entry) === weekSetOfDate;
}

module.exports = {
  TYPES, WEEK_SETS, STEP, FIRST_MINUTE, LAST_MINUTE, ADDED_FIRST_MINUTE,
  minutes, setOf, setsIntersect, entriesConflict, findConflicts, conflictMessage, describe,
  validateEntryShape, weeklyTotalsError, appliesInWeek,
  isDate, dayOfDate, isOneTime, isExpired, effectiveSet, inEffect, isStandby,
};
