// Batch save of ONE schedule tab (Doc 4 step 3; the Edit Schedule "Save Changes" bar). Pure: no Express, no Mongoose.
// The same all-or-nothing approach as utils/scheduleBatch.js (Doc 1), without semesters or Set A / Set B: the operations
// are applied to a COPY of the tab, the whole result is checked, and nothing is written unless every operation passes.
// applyWrites / invertWrites from utils/scheduleBatch.js then write it and undo it on a failure.
//
// Operation: { op: 'create'|'update'|'delete', type: 'class'|'consultation'|'added', id?, tempId?, data? }

const { TYPES, findConflicts, describe, validateEntryShape, weeklyTotalsError, minutes, isOneTime, isExpired } = require('./scheduleRules');
const { MAX_OPS, KIND_OF } = require('./scheduleBatch');

const FIELDS = {
  class: ['dayOfWeek', 'startTime', 'endTime', 'subject', 'room'],
  consultation: ['dayOfWeek', 'startTime', 'endTime'],
  added: ['dayOfWeek', 'startTime', 'endTime', 'repeat', 'date'],
};
// Stored value of a field; older added rows have no repeat / date (= every week).
const valueOf = (f, src) => (f === 'repeat' ? src.repeat !== false : f === 'date' ? (src.date || null) : src[f]);
const pick = (type, src) => Object.fromEntries(FIELDS[type].map(f => [f, valueOf(f, src)]));
const same = (type, a, b) => FIELDS[type].every(f => String(valueOf(f, a)) === String(valueOf(f, b)));
const dayOfDate = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const aptRange = (a) => { const s = minutes(a.time); return [s, s + (Number(a.duration) || 60)]; };
const onDate = (entry, apt) => (isOneTime(entry) ? entry.date === apt.date : Number(entry.dayOfWeek) === dayOfDate(apt.date));
const covers = (entry, apt) => {
  if (!entry || !onDate(entry, apt)) return false;
  const [as, ae] = aptRange(apt);
  return minutes(entry.startTime) < ae && as < minutes(entry.endTime);
};
const fullyInside = (entry, apt) => {
  if (!entry || !onDate(entry, apt)) return false;
  const [as, ae] = aptRange(apt);
  return as >= minutes(entry.startTime) && ae <= minutes(entry.endTime);
};

//   current: { classes, official, added } rows of this tab (each with _id), plus the "This week only" added hours on
//            dates when this tab is in use
//   ctx: {
//     role:           the owner's role, for the weekly consultation total
//     enforceTotals:  true when the tab is in use from today on: its official hours must total 4 hours (a tab not in
//                     use is checked when it is set active)
//     today:          "YYYY-MM-DD" (Manila): one-time hours before it are over and take no part
//     oneTimeWindow:  { from, to } dates allowed for new "This week only" hours, or null when this tab is not the one
//                     in use this week
//     editableTypes:  entry types this user may change
//     approved, pending: upcoming appointments on dates when this tab is in use [{ date, time, duration }]
//     newId():        makes a database id for a created entry
//   }
// Returns { ok: true, writes, idMap, result } or { ok: false, errors: [{ opIndex, id?, tempId?, field?, message }] }.
function planTabBatch(current = {}, ops = [], ctx = {}) {
  const errors = [];
  if (!Array.isArray(ops)) return { ok: false, errors: [{ opIndex: null, message: 'Nothing to save.' }] };
  if (ops.length > MAX_OPS) return { ok: false, errors: [{ opIndex: null, message: `Save at most ${MAX_OPS} changes at a time.` }] };
  const editable = new Set(ctx.editableTypes || TYPES);
  const window = ctx.oneTimeWindow;
  const today = typeof ctx.today === 'string' ? ctx.today : '';
  const checkOneTime = (value, before, fail) => {
    if (value.repeat !== false) return true;
    if (before && before.repeat === false && before.date === value.date) return true; // same date as saved
    if (!window) { fail('"This week only" hours can only be added to the schedule in use this week.'); return false; }
    if (value.date < window.from || value.date > window.to) { fail(`"This week only" hours must be on a date from ${window.from} to ${window.to}.`); return false; }
    return true;
  };

  const work = new Map();
  for (const type of TYPES) {
    for (const row of current[KIND_OF[type]] || []) {
      const id = String(row._id);
      work.set(`${type}:${id}`, { type, id, before: { ...pick(type, row), _id: id }, data: pick(type, row), deleted: false, touchedBy: null });
    }
  }
  const tempIds = new Set();

  ops.forEach((op, i) => {
    const fail = (message) => errors.push({ opIndex: i, ...(op && op.id ? { id: String(op.id) } : {}), ...(op && op.tempId ? { tempId: String(op.tempId) } : {}), message });
    if (!op || !['create', 'update', 'delete'].includes(op.op)) return fail('Unknown change.');
    if (!TYPES.includes(op.type)) return fail('Unknown entry type.');
    if (!editable.has(op.type)) {
      return fail(op.type === 'class' ? 'You can only change your own class schedule.' : 'Only the faculty member can change their own consultation hours.');
    }
    if (op.op === 'create') {
      const tempId = typeof op.tempId === 'string' ? op.tempId.trim() : '';
      if (!tempId || tempId.length > 64) return fail('A new entry needs a temporary id.');
      if (tempIds.has(tempId)) return fail('Two new entries use the same temporary id.');
      tempIds.add(tempId);
      const shape = validateEntryShape(op.type, op.data);
      if (!shape.ok) return fail(shape.error);
      if (op.type === 'added' && !checkOneTime(shape.value, null, fail)) return;
      work.set(`${op.type}:tmp:${tempId}`, { type: op.type, tempId, before: null, data: { ...shape.value, weekSet: 'ALL' }, deleted: false, touchedBy: i });
      return;
    }
    const entry = work.get(`${op.type}:${String(op.id || '')}`);
    if (!entry || entry.tempId) return fail('That entry no longer exists. Reload the schedule.');
    if (entry.deleted) return fail('That entry was already removed in this save.');
    if (op.op === 'delete') { entry.deleted = true; entry.touchedBy = i; return; }
    const shape = validateEntryShape(op.type, op.data);
    if (!shape.ok) return fail(shape.error);
    if (op.type === 'added' && !checkOneTime(shape.value, entry.before, fail)) return;
    entry.data = { ...shape.value, weekSet: 'ALL' };
    entry.touchedBy = i;
  });

  const alive = () => [...work.values()].filter(e => !e.deleted);
  const refOf = (e) => ({ opIndex: typeof e.touchedBy === 'number' ? e.touchedBy : null, ...(e.id ? { id: e.id } : { tempId: e.tempId }) });

  // The overlap rule over the tab (finished one-time hours take no part). Only pairs that involve a changed entry are
  // reported: an old clash nobody touched does not block an unrelated save.
  const list = alive().filter(e => !(today && isExpired(e.data, today))).map(e => ({ ...e, flat: { ...e.data, weekSet: 'ALL', type: e.type } }));
  const reported = new Set();
  for (const [x, y] of findConflicts(list.map(e => e.flat))) {
    const ex = list[x], ey = list[y];
    const [mine, other] = ex.touchedBy !== null ? [ex, ey] : ey.touchedBy !== null ? [ey, ex] : [null, null];
    if (!mine) continue;
    const tag = `${mine.type}:${mine.id || mine.tempId}`;
    if (reported.has(tag)) continue;
    reported.add(tag);
    errors.push({ ...refOf(mine), message: `${describe(mine.flat)} overlaps ${describe(other.flat)}.` });
  }

  // Weekly official total (4 hours) when the official hours change in a tab that is in use.
  if (ctx.enforceTotals && ops.some(o => o && o.type === 'consultation')) {
    const err = weeklyTotalsError(ctx.role, alive().filter(e => e.type === 'consultation').map(e => e.data));
    if (err) errors.push({ opIndex: null, field: 'totals', message: err });
  }

  // Appointments: a class may not cover an approved consultation; added hours with upcoming requests in them may not
  // be removed or shrunk away from those requests.
  const approved = ctx.approved || [];
  const open = [...approved, ...(ctx.pending || [])];
  for (const e of work.values()) {
    if (e.touchedBy === null) continue;
    if (e.type === 'class' && !e.deleted) {
      const hit = approved.find(a => covers(e.data, a));
      if (hit) errors.push({ ...refOf(e), message: `An approved consultation on ${hit.date} at ${hit.time} falls in this class time. Cancel or move it first.` });
    }
    if (e.type === 'added' && e.before) {
      const after = e.deleted ? null : e.data;
      if (open.find(a => covers(e.before, a) && (!after || !fullyInside(after, a)))) {
        errors.push({ ...refOf(e), message: 'Students have upcoming requests in these added hours. Decline or cancel them first.' });
      }
    }
  }

  if (errors.length) return { ok: false, errors };

  const writes = { create: [], update: [], delete: [] };
  const idMap = {};
  for (const e of work.values()) {
    if (e.tempId) {
      const id = String(ctx.newId ? ctx.newId() : `${e.type}-${e.tempId}`);
      idMap[e.tempId] = id;
      writes.create.push({ type: e.type, id, tempId: e.tempId, data: e.data });
    } else if (e.deleted) {
      writes.delete.push({ type: e.type, id: e.id, before: e.before });
    } else if (!same(e.type, e.before, e.data)) {
      writes.update.push({ type: e.type, id: e.id, before: e.before, data: e.data });
    }
  }
  const result = { classes: [], official: [], added: [] };
  for (const e of alive()) result[KIND_OF[e.type]].push({ _id: e.id || idMap[e.tempId], ...e.data });
  return { ok: true, writes, idMap, result };
}

module.exports = { planTabBatch, FIELDS };
