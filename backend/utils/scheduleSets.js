// Schedule tabs and Alternate weekly (CCIS SYNC Doc 4). Pure: the caller loads the rows.
//
// A faculty member or Dean has up to 4 schedule tabs (models/ScheduleSet.js). Each tab holds its own classes, official
// consultation hours and "Every week" added hours. Which tab applies on a date comes from the dated activation log
// (models/ScheduleActivation.js):
//   SINGLE     one tab, every week ("Set active").
//   ALTERNATE  two tabs, Set A and Set B; the week starting anchorWeekStart (a Monday) is a Set A week, the next one a
//              Set B week, and so on. Weeks keep counting through holidays and breaks.
// "This week only" added hours (repeat false) belong to their date, not to a tab: they apply on that date whichever
// tab is in use.
//
// Rows written before scripts/migrateScheduleSets.js have no scheduleSetId; they are read as the faculty member's
// first tab (defaultSetId). With no tabs at all (defaultSetId null), every such row applies, as before Doc 4.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const isDate = (d) => typeof d === 'string' && DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const toMs = (d) => Date.parse(`${d}T00:00:00Z`);
const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d, n) => fromMs(toMs(d) + n * DAY_MS);
const dayOfDate = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const idOf = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
const isOneTime = (r) => Boolean(r) && r.repeat === false && isDate(r.date);

// The Monday of a date's week (Monday to Sunday weeks).
function mondayOf(date) {
  const dow = dayOfDate(date);
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

// Whole weeks from the week of `from` to the week of `to` (negative when `to` is earlier).
const weeksBetween = (from, to) => Math.round((toMs(mondayOf(to)) - toMs(mondayOf(from))) / (7 * DAY_MS));

// 'A' or 'B': the set of the week a date falls in, counted from the Set A week anchorWeekStart.
function weekSetFor(date, anchorWeekStart) {
  const n = weeksBetween(anchorWeekStart, date);
  return ((n % 2) + 2) % 2 === 0 ? 'A' : 'B';
}

// The anchor for "Set A is this week" ('this') or "Set A is next week" ('next'), from today.
function anchorFor(today, which) {
  return which === 'next' ? addDays(mondayOf(today), 7) : mondayOf(today);
}

const sortLog = (log = []) => [...log].filter(r => r && isDate(r.from)).sort((a, b) => a.from.localeCompare(b.from));

// The activation row in force on a date. Before the first row: the first row (what was in use before anything changed).
function activationOn(log = [], date) {
  const rows = sortLog(log);
  if (!rows.length) return null;
  let found = null;
  for (const r of rows) {
    if (r.from <= date && (!r.to || r.to >= date)) found = r;
  }
  if (found) return found;
  if (date < rows[0].from) return rows[0];
  // A gap in the log (should not happen): the latest row that started before the date.
  return rows.filter(r => r.from <= date).pop() || rows[0];
}

// Which tab applies on a date: { setId, mode, weekSet ('A' / 'B', or null when not alternating) }.
function resolveActiveSet(log, date, defaultSetId = null) {
  const row = activationOn(log, date);
  if (!row || !Array.isArray(row.setIds) || !row.setIds.length) return { setId: idOf(defaultSetId), mode: 'SINGLE', weekSet: null };
  if (row.mode === 'ALTERNATE' && row.setIds.length >= 2 && isDate(row.anchorWeekStart)) {
    const weekSet = weekSetFor(date, row.anchorWeekStart);
    return { setId: idOf(weekSet === 'A' ? row.setIds[0] : row.setIds[1]), mode: 'ALTERNATE', weekSet };
  }
  return { setId: idOf(row.setIds[0]), mode: 'SINGLE', weekSet: null };
}

// The state written to the log for a ScheduleState row.
function activationOfState(state) {
  if (state && state.alternate && state.alternate.enabled) {
    return { mode: 'ALTERNATE', setIds: [idOf(state.alternate.setAId), idOf(state.alternate.setBId)], anchorWeekStart: state.alternate.anchorWeekStart || null };
  }
  return { mode: 'SINGLE', setIds: [idOf(state && state.activeSetId)], anchorWeekStart: null };
}

const sameActivation = (a, b) => Boolean(a) && Boolean(b) && a.mode === b.mode && (a.anchorWeekStart || null) === (b.anchorWeekStart || null)
  && a.setIds.map(idOf).join(',') === b.setIds.map(idOf).join(',');

// The log change for a new activation from `today` on: { close: { id, to } | null, remove: id | null, insert | null }.
// The open row is closed the day before; a row that only started today is replaced (it never applied to a past date).
function planActivation(log = [], next, today) {
  const open = sortLog(log).filter(r => !r.to).pop() || null;
  if (open && sameActivation(open, next)) return { close: null, remove: null, insert: null };
  const insert = { mode: next.mode, setIds: next.setIds.map(idOf), anchorWeekStart: next.mode === 'ALTERNATE' ? next.anchorWeekStart : null, from: today, to: null };
  if (!open) return { close: null, remove: null, insert };
  if (open.from >= today) return { close: null, remove: idOf(open._id), insert };
  return { close: { id: idOf(open._id), to: addDays(today, -1) }, remove: null, insert };
}

// Tab ids that are in use from `today` on (by the open log row): the active tab, or both alternating tabs.
function setsInUse(state) {
  return activationOfState(state).setIds.filter(Boolean);
}

// The schedule of one faculty member by date.
//   log:          ScheduleActivation rows
//   defaultSetId: the first tab (rows without scheduleSetId belong to it); null when there are no tabs yet
//   entries:      { classes, official, added } rows of any tab
function makeTabSchedule({ log = [], defaultSetId = null, entries = {} } = {}) {
  const fallback = idOf(defaultSetId);
  const setOfRow = (r) => idOf(r.scheduleSetId) || fallback;
  const rows = { classes: entries.classes || [], official: entries.official || [], added: entries.added || [] };

  const weekFor = (date) => resolveActiveSet(log, date, defaultSetId);

  // Rows of one tab ("Every week" rows only; "This week only" hours are not in any tab).
  function forSet(setId) {
    const id = idOf(setId);
    const mine = (r) => !fallback || setOfRow(r) === id; // no tabs at all: every row is the one schedule
    return {
      classes: rows.classes.filter(mine),
      official: rows.official.filter(mine),
      added: rows.added.filter(r => r.repeat !== false && mine(r)),
    };
  }

  // What applies on a date: { week, classes, official, added }.
  function forDate(date) {
    const week = weekFor(date);
    const tab = forSet(week.setId);
    return { week, ...tab, added: [...tab.added, ...rows.added.filter(r => isOneTime(r) && r.date === date)] };
  }

  // defaultSetId / setOfRow: the first tab, and the tab a row belongs to (rows without one read as the first tab).
  // oneTimeAdded: every "This week only" row (they belong to their date, not to a tab).
  return { weekFor, forSet, forDate, defaultSetId: fallback, setOfRow, oneTimeAdded: rows.added.filter(isOneTime) };
}

// --- Upcoming appointments affected by a change of tab ---------------------------------------------------------------

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t) => (typeof t === 'string' && TIME_RE.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
const span = (a) => { const s = minutes(a.time); return [s, s + (Number(a.duration) || 60)]; };
const onDay = (row, date) => (isOneTime(row) ? row.date === date : Number(row.dayOfWeek) === dayOfDate(date));

// Does the appointment still fit the schedule of its date: inside official or added hours, and not over a class?
function fitsSchedule(apt, onDate) {
  const [s, e] = span(apt);
  if (Number.isNaN(s)) return true; // nothing to check
  const day = onDate(apt.date);
  const clash = day.classes.some(c => onDay(c, apt.date) && minutes(c.startTime) < e && s < minutes(c.endTime));
  if (clash) return false;
  return [...day.official, ...day.added].some(h => onDay(h, apt.date) && s >= minutes(h.startTime) && e <= minutes(h.endTime));
}

// Appointments (pending or approved, from today on) whose date would use a different tab after the change and that do
// not fit that tab's schedule. before / after: date -> { week, classes, official, added } (makeTabSchedule().forDate).
function affectedAppointments(appointments = [], before, after) {
  return appointments.filter(a => {
    if (!isDate(a.date)) return false;
    const was = before(a.date), now = after(a.date);
    if (was.week.setId === now.week.setId) return false;
    return !fitsSchedule(a, () => now);
  });
}

// --- Tab names ---------------------------------------------------------------------------------------------------------

const MAX_NAME = 30;
const cleanName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const nameKey = (v) => cleanName(v).toLowerCase();

// null when the name is fine, otherwise the message. others: the names of the person's other tabs.
function nameError(name, others = []) {
  const n = cleanName(name);
  if (!n) return 'Enter a name for the schedule.';
  if (n.length > MAX_NAME) return `Use at most ${MAX_NAME} characters.`;
  if (others.some(o => nameKey(o) === nameKey(n))) return 'You already have a schedule with that name.';
  return null;
}

// The lowest free slot (1-4) and a default name that is not taken: "Schedule <slot>".
function nextSlot(sets = [], max = 4) {
  const used = new Set(sets.map(s => Number(s.slot)));
  for (let slot = 1; slot <= max; slot++) {
    if (used.has(slot)) continue;
    const names = sets.map(s => s.name);
    let name = `Schedule ${slot}`;
    for (let k = 2; names.some(o => nameKey(o) === nameKey(name)); k++) name = `Schedule ${slot} (${k})`;
    return { slot, name };
  }
  return null;
}

module.exports = {
  isDate, addDays, mondayOf, weeksBetween, weekSetFor, anchorFor, activationOn, resolveActiveSet, activationOfState,
  sameActivation, planActivation, setsInUse, makeTabSchedule, fitsSchedule, affectedAppointments,
  MAX_NAME, cleanName, nameKey, nameError, nextSlot,
};
