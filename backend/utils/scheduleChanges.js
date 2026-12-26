// "What changed" in a schedule, and from when (comment 4). Pure: no database.
//   changesFromWrites  a saved batch of the editor (utils/scheduleBatch.js writes)
//   changesBetween     an import compared with the schedule it replaces (an import has no entry ids, so its rows are
//                      paired: the same subject first, then the same day and time)
//   firstUse           the first day, from a date on, that uses a schedule tab (null while it is on standby)
// A change is { kind: 'added' | 'removed' | 'changed', type: 'class' | 'consultation' | 'added', before?, after? }. The list
// is kept in the history event as details.scheduleChanges, with details.effectiveFrom ("YYYY-MM-DD", or null: not until the
// schedule is set active).
// The browser has the same words in frontend/src/utils/scheduleChanges.ts; both run scheduleChanges.fixtures.json.

const { setOf } = require('./scheduleRules');

const KINDS = ['added', 'removed', 'changed'];
const TYPES = ['class', 'consultation', 'added'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TYPE_NAMES = { class: 'Class', consultation: 'Consultation hours', added: 'Added consultation hours' };
const KIND_NAMES = { added: 'Added', removed: 'Removed', changed: 'Changed' };
const tidy = (value) => String(value || '').replace(/\s+/g, ' ').trim();

// ---- words ---------------------------------------------------------------------------------------------------------
const clock = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : '?';
};
const shortDate = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const nameText = (e) => (e.type === 'class' ? tidy(e.subject) || 'Class' : TYPE_NAMES[e.type] || 'Entry');
function whenText(e) {
  const parts = [`${DAY_NAMES[Number(e.dayOfWeek)] || ''} ${clock(e.startTime)} - ${clock(e.endTime)}`.trim()];
  if (e.type === 'class' && tidy(e.room)) parts.push(tidy(e.room));
  if (e.type === 'added') parts.push(e.repeat === false && e.date ? `${shortDate(e.date)} only` : 'every week');
  if (setOf(e) !== 'ALL') parts.push(`Set ${setOf(e)}`);
  return parts.join(', ');
}
const entryText = (e) => `${nameText(e)}, ${whenText(e)}`;

function changeText(change) {
  const before = change.before && { type: change.type, ...change.before };
  const after = change.after && { type: change.type, ...change.after };
  if (!before || !after) return `${KIND_NAMES[change.kind]}: ${entryText(after || before)}`;
  // "Old" / "New", the words the screens use for the two sides of a change (owner, Dec 27 2026).
  return nameText(before) === nameText(after)
    ? `Changed: ${nameText(after)}. Old: ${whenText(before)}. New: ${whenText(after)}`
    : `Changed: Old: ${entryText(before)}. New: ${entryText(after)}`;
}

// ---- comparing -----------------------------------------------------------------------------------------------------
const dataOf = (type, r) => ({
  dayOfWeek: Number(r.dayOfWeek), startTime: r.startTime, endTime: r.endTime,
  ...(setOf(r) === 'ALL' ? {} : { weekSet: setOf(r) }),
  ...(type === 'class' ? { subject: tidy(r.subject), room: tidy(r.room) } : {}),
  ...(type === 'added' ? { repeat: r.repeat !== false, date: r.repeat === false ? r.date || null : null } : {}),
});
const weekOrder = (e) => `${(Number(e.dayOfWeek) + 6) % 7} ${e.startTime} ${e.subject || ''}`;
const inOrder = (changes) => [...changes].sort((a, b) =>
  (KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)) || (TYPES.indexOf(a.type) - TYPES.indexOf(b.type))
  || weekOrder(a.before || a.after).localeCompare(weekOrder(b.before || b.after)));

function changesFromWrites(writes = {}) {
  return inOrder([
    ...(writes.create || []).map((w) => ({ kind: 'added', type: w.type, after: dataOf(w.type, w.data) })),
    ...(writes.delete || []).map((w) => ({ kind: 'removed', type: w.type, before: dataOf(w.type, w.before) })),
    ...(writes.update || []).map((w) => ({ kind: 'changed', type: w.type, before: dataOf(w.type, w.before), after: dataOf(w.type, w.data) })),
  ]);
}

const sameDay = (a, b) => a.dayOfWeek === b.dayOfWeek;
const sameTime = (a, b) => a.startTime === b.startTime && a.endTime === b.endTime;
const sameSubject = (a, b) => a.subject.toLowerCase() === b.subject.toLowerCase();
const sameRow = (a, b) => sameDay(a, b) && sameTime(a, b) && a.subject === b.subject && a.room === b.room;
// Which two rows are the same entry, the surest first. Rows that match none were removed or added.
const PAIRINGS = {
  class: [sameRow, (a, b) => sameSubject(a, b) && sameDay(a, b), (a, b) => sameSubject(a, b) && sameTime(a, b), sameSubject, (a, b) => sameDay(a, b) && sameTime(a, b)],
  consultation: [sameRow, sameDay],
};

function compareRows(type, oldRows, newRows) {
  const before = (oldRows || []).map((r) => dataOf(type, r)).sort((a, b) => weekOrder(a).localeCompare(weekOrder(b)));
  const after = (newRows || []).map((r) => dataOf(type, r)).sort((a, b) => weekOrder(a).localeCompare(weekOrder(b)));
  const changes = [];
  for (const matches of PAIRINGS[type]) {
    for (let i = 0; i < before.length; i++) {
      const j = after.findIndex((row) => matches(before[i], row));
      if (j < 0) continue;
      const [was] = before.splice(i, 1);
      const [now] = after.splice(j, 1);
      i -= 1;
      if (!sameRow(was, now)) changes.push({ kind: 'changed', type, before: was, after: now });
    }
  }
  return [...after.map((row) => ({ kind: 'added', type, after: row })), ...before.map((row) => ({ kind: 'removed', type, before: row })), ...changes];
}

// before, after: { classes, hours } (an import fills classes and official consultation hours; added hours are not touched)
const changesBetween = (before = {}, after = {}) =>
  inOrder([...compareRows('class', before.classes, after.classes), ...compareRows('consultation', before.hours, after.hours)]);

// ---- from when -----------------------------------------------------------------------------------------------------
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// schedule: utils/scheduleSets.js makeTabSchedule(). With Alternate weekly on, the other week starts next Monday.
function firstUse(schedule, setId, from) {
  const id = String(setId || '');
  const nextMonday = addDays(from, (8 - new Date(`${from}T00:00:00Z`).getUTCDay()) % 7 || 7);
  return [from, nextMonday].find((day) => schedule.weekFor(day).setId === id) || null;
}

// ---- showing -------------------------------------------------------------------------------------------------------
// Consultation hours are shown to the faculty member only (Doc 3): others get the class changes and the fact that hours changed.
function staffDetails(details = {}) {
  if (!Array.isArray(details.scheduleChanges)) return details;
  const classes = details.scheduleChanges.filter((c) => c.type === 'class');
  return { ...details, scheduleChanges: classes, ...(classes.length < details.scheduleChanges.length ? { hoursChanged: true } : {}) };
}

const STARTS = ['SCHEDULE_TAB_ACTIVATED', 'SCHEDULE_ALTERNATE_ON', 'SCHEDULE_ALTERNATE_CHANGED', 'SCHEDULE_ALTERNATE_OFF'];
function changeLines(eventType, details = {}) {
  const schedule = details.scheduleName ? [`Schedule: ${details.scheduleName}`] : [];
  if (STARTS.includes(eventType)) return details.from ? [...schedule, `Effective from: ${shortDate(details.from)}`] : [];
  if (!Array.isArray(details.scheduleChanges)) return [];
  const lines = [...schedule];
  if (details.effectiveFrom) lines.push(`Effective from: ${shortDate(details.effectiveFrom)}`);
  else if (details.effectiveFrom === null) lines.push(`Effective from: when ${details.scheduleName || 'this schedule'} is set active`);
  lines.push(...details.scheduleChanges.map(changeText));
  if (details.hoursChanged) lines.push('Consultation hours also changed. Only the faculty member can see them.');
  else if (!details.scheduleChanges.length) lines.push('Nothing changed: the same schedule was imported again.');
  return lines;
}

module.exports = { entryText, changeText, changesFromWrites, changesBetween, firstUse, staffDetails, changeLines, shortDate };
