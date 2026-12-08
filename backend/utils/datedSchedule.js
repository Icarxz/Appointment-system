// Which schedule entries apply on a given date, for ONE faculty member. Pure: the caller loads the rows.
//
// Activation is resolved at read time (Doc 1 section 4): nothing has to run on the semester start date for the right
// schedule to show. For a date:
//   1. the "ceiling" is the date's semester, or on a break the semester that ended before it (utils/semesters.js);
//   2. the faculty's schedule is their latest semester ON OR BEFORE the ceiling (so a semester with nothing prepared
//      keeps showing the previous one: carry-over at read time, before the daily job copies it);
//   3. when that semester alternates, only every-week entries and the entries of that week's set apply; when it does
//      not, standby entries (the set not kept when Set A / Set B was turned off, Doc 3 Q6) do not apply at all;
//   4. "This week only" added hours (repeat false) apply on their own date only (Doc 3 Q2).
// Week parity comes from the date's own semester (or, on a break, from the semester that applies).
//
// Rows written before the migration have no semesterKey ("legacy"). A faculty member with no semester records at all
// keeps getting those rows, so the server works the same before and after scripts/migrateScheduleSemesters.js runs.
//
//   semesters: FacultySemester rows of this faculty [{ semesterKey, alternation, keepSet }]
//   entries:   { classes, official, added } rows of this faculty (any semester; each may carry semesterKey and weekSet)
//   terms:     Admin-defined terms

const { semesterKeyForDate, ceilingKeyForDate, semesterInfo, weekSetForDate } = require('./semesters');
const { appliesInWeek, isOneTime, isStandby } = require('./scheduleRules');

const KINDS = ['classes', 'official', 'added'];

function makeDatedSchedule({ semesters = [], entries = {}, terms = [] } = {}) {
  const keys = semesters.map(s => s.semesterKey).filter(Boolean).sort();
  const alternationOf = new Map(semesters.map(s => [s.semesterKey, Boolean(s.alternation)]));
  const keepSetOf = new Map(semesters.map(s => [s.semesterKey, s.keepSet === 'A' || s.keepSet === 'B' ? s.keepSet : null]));
  const rows = Object.fromEntries(KINDS.map(k => [k, entries[k] || []]));

  function weekFor(date) {
    const own = semesterKeyForDate(date, terms);
    const ceiling = ceilingKeyForDate(date, terms);
    let chosen = null;
    for (const k of keys) if (ceiling && k <= ceiling) chosen = k;
    if (!chosen) return { semesterKey: null, ownSemesterKey: own, set: null, alternation: false, isFallback: false, legacy: true };
    const alternation = alternationOf.get(chosen) || false;
    let set = null;
    if (alternation) {
      const info = semesterInfo(own || chosen, terms);
      set = weekSetForDate(date, info);
    }
    return { semesterKey: chosen, ownSemesterKey: own, set, alternation, keepSet: alternation ? null : keepSetOf.get(chosen) || null, isFallback: chosen !== own, legacy: false };
  }

  const inSemester = (key) => (row) => (key ? row.semesterKey === key : !row.semesterKey);

  function forSemester(key) {
    return Object.fromEntries(KINDS.map(k => [k, rows[k].filter(inSemester(key))]));
  }

  function forDate(date) {
    const week = weekFor(date);
    const sem = { alternation: week.alternation, keepSet: week.keepSet || null };
    const applies = (r) => {
      if (isOneTime(r)) return r.date === date;
      if (r.repeat === false) return false; // a one-time row without a usable date
      return !isStandby(r, sem) && appliesInWeek(r, week.alternation ? week.set : null);
    };
    const pick = (list) => list.filter(inSemester(week.semesterKey)).filter(applies);
    return { week, classes: pick(rows.classes), official: pick(rows.official), added: pick(rows.added) };
  }

  return { weekFor, forDate, forSemester, keys };
}

module.exports = { makeDatedSchedule };
