// What each kind of schedule read takes from the tab schedule (Doc 4 step 2). Pure: the routes load the rows with
// utils/scheduleResolver.js (makeTabSchedule underneath) and pass the result here, so every read decides "which tab
// applies on this date" the same way, through resolveActiveSet. One test per kind of call site is in
// utils/tabReads.test.js.

const { addDays, mondayOf } = require('./scheduleSets');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t) => (typeof t === 'string' && TIME_RE.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
const dayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const id = (v) => (v === null || v === undefined ? '' : String(v));

// The weekly pattern shown for the week of `date`: the rows of the tab in use that week (one tab per week, since a
// tab changes only between weeks or by an owner's action that applies from that day). "This week only" added hours
// are not part of the weekly pattern. Used by my-schedule, consultation-hours/:id, added-hours/of/:id,
// public-schedule and History's "My schedule".
function weekPattern(schedule, date) {
  const week = schedule.weekFor(date);
  return { week, ...schedule.forSet(week.setId) };
}

// The rows a row filter selects as one tab: its own rows, plus rows without a tab when it is the first tab (rows from
// before the migration read as Schedule 1). With no tabs at all (setId ''), every row.
function inTab(setId, defaultSetId) {
  const want = id(setId), fallback = id(defaultSetId);
  return (row) => !want || (id(row.scheduleSetId) || fallback) === want;
}

// The same, as a MongoDB filter (the importer's store loads and replaces exactly these rows).
function tabRowFilter(facultyId, setId, defaultSetId) {
  if (!id(setId)) return { facultyId };
  if (id(setId) === id(defaultSetId)) return { facultyId, $or: [{ scheduleSetId: setId }, { scheduleSetId: null }] };
  return { facultyId, scheduleSetId: setId };
}

// Appointments on dates when the given tab is the one in use (a class or hours of that tab can only affect those).
// classBlockCheck and the remove-added-hours check use this.
function onDatesUsingTab(appointments, schedule, setId) {
  const want = id(setId);
  return appointments.filter(a => typeof a.date === 'string' && schedule.weekFor(a.date).setId === want);
}

// Analytics, "hours this week": the official and every-week added hours of the tab in use this week, plus "This week
// only" hours dated Monday to Sunday of this week.
function weekHours(schedule, today) {
  const monday = mondayOf(today);
  const d = schedule.forDate(today);
  const official = [...d.official];
  const added = d.added.filter(r => r.repeat !== false);
  for (let i = 0; i < 7; i++) added.push(...schedule.forDate(addDays(monday, i)).added.filter(r => r.repeat === false));
  return { official, added };
}

// Group offers: an approved session is offered to join only while its time does not run into a class of the tab in
// use on that date.
function offersClearOfClasses(offers, onDate, date) {
  const dow = dayOf(date);
  const classes = onDate.classes.filter(c => Number(c.dayOfWeek) === dow);
  return offers.filter(o => {
    const s = minutes(o.time), e = s + (Number(o.duration) || 60);
    return !classes.some(c => minutes(c.startTime) < e && s < minutes(c.endTime));
  });
}

module.exports = { weekPattern, inTab, tabRowFilter, onDatesUsingTab, weekHours, offersClearOfClasses };
