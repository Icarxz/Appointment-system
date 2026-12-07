// Batch save for one faculty member's semester schedule (Doc 1 section 8). Pure: no Express, no Mongoose.
//
// planBatch() applies the operations to a COPY of the current entries, then checks the whole result. Nothing is
// written unless every operation passes (all-or-nothing). applyWrites() then writes through a small "store" and,
// if a database step fails half way, undoes exactly what it did, the same way utils/scheduleSwap.js does (the
// deployment's MongoDB topology is unconfirmed, so no multi-document transaction is assumed).
//
// Operation: { op: 'create'|'update'|'delete', type: 'class'|'consultation'|'added', id?, tempId?, data? }
//   create needs a tempId (the browser's own id for the unsaved entry); the response maps it to the real id.
//   update / delete need the id of an entry of THIS faculty and semester.

const {
  TYPES, setOf, findConflicts, describe, validateEntryShape, weeklyTotalsError, appliesInWeek, minutes,
  effectiveSet, isOneTime, isExpired,
} = require('./scheduleRules');

const MAX_OPS = 300;
const KIND_OF = { class: 'classes', consultation: 'official', added: 'added' };
const FIELDS = {
  class: ['dayOfWeek', 'startTime', 'endTime', 'weekSet', 'subject', 'room'],
  consultation: ['dayOfWeek', 'startTime', 'endTime', 'weekSet'],
  added: ['dayOfWeek', 'startTime', 'endTime', 'weekSet', 'repeat', 'date'],
};
// Stored value of a field; older added rows have no repeat / date (= every week).
const valueOf = (f, src) => (f === 'weekSet' ? setOf(src) : f === 'repeat' ? src.repeat !== false : f === 'date' ? (src.date || null) : src[f]);
const pick = (type, src) => Object.fromEntries(FIELDS[type].map(f => [f, valueOf(f, src)]));
const same = (type, a, b) => FIELDS[type].every(f => String(valueOf(f, a)) === String(valueOf(f, b)));
const aptRange = (a) => { const s = minutes(a.time); return [s, s + (Number(a.duration) || 60)]; };
const dayOfDate = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const onDate = (entry, apt) => (isOneTime(entry) ? entry.date === apt.date : Number(entry.dayOfWeek) === dayOfDate(apt.date));
const covers = (entry, apt) => {
  if (!entry || !onDate(entry, apt)) return false;
  const [as, ae] = aptRange(apt);
  return minutes(entry.startTime) < ae && as < minutes(entry.endTime) && appliesInWeek(entry, apt.set || null);
};
const fullyInside = (entry, apt) => {
  if (!entry || !onDate(entry, apt) || !appliesInWeek(entry, apt.set || null)) return false;
  const [as, ae] = aptRange(apt);
  return as >= minutes(entry.startTime) && ae <= minutes(entry.endTime);
};

//   current: { classes, official, added } rows of this faculty and semester (each with _id)
//   ctx: {
//     role:              the schedule owner's role ('FACULTY' or 'DEAN'), for the consultation total
//     alternationBefore: the semester's saved alternation flag
//     alternation:       requested flag (true/false), or undefined to keep it
//     keepSetBefore:     the saved kept set ('A' / 'B' / null) while Set A / Set B is off (Doc 3 Q6)
//     keepSet:           requested kept set, or undefined to keep it; required when turning off with tagged entries
//     today:             "YYYY-MM-DD" (Manila): one-time added hours before it are over and take no part in checks
//     oneTimeWindow:     { from, to } dates allowed for new "This week only" hours, null when this semester takes
//                        none (not the current one), undefined to skip the check
//     editableTypes:     which entry types this user may change
//     approved, pending: upcoming appointments in this semester [{ date, time, duration, set }] (set: that date's week set, or null)
//     newId():           makes a database id for a created entry
//   }
// Returns { ok: true, writes, idMap, alternation, keepSet, result } or { ok: false, errors: [{ opIndex, id?, tempId?, field?, message }] }.
function planBatch(current = {}, ops = [], ctx = {}) {
  const errors = [];
  if (!Array.isArray(ops)) return { ok: false, errors: [{ opIndex: null, message: 'Nothing to save.' }] };
  if (ops.length > MAX_OPS) return { ok: false, errors: [{ opIndex: null, message: `Save at most ${MAX_OPS} changes at a time.` }] };
  const editable = new Set(ctx.editableTypes || TYPES);
  const alternationBefore = Boolean(ctx.alternationBefore);
  const alternation = typeof ctx.alternation === 'boolean' ? ctx.alternation : alternationBefore;
  const asKeep = (v) => (v === 'A' || v === 'B' ? v : null);
  const keepSetBefore = alternationBefore ? null : asKeep(ctx.keepSetBefore);
  let keepSet = alternation ? null : (ctx.keepSet === undefined ? keepSetBefore : asKeep(ctx.keepSet));
  const window = ctx.oneTimeWindow;
  const checkOneTime = (value, before, fail) => {
    if (value.repeat !== false || window === undefined) return true;
    if (before && before.repeat === false && before.date === value.date) return true; // same date as saved: no new date chosen
    if (!window) { fail('"This week only" hours can only be added to the current semester.'); return false; }
    if (value.date < window.from || value.date > window.to) { fail(`"This week only" hours must be on a date from ${window.from} to ${window.to}.`); return false; }
    return true;
  };

  // Working copy: key -> { type, id, tempId, before, data, deleted, touchedBy }
  const work = new Map();
  for (const type of TYPES) {
    for (const row of current[KIND_OF[type]] || []) {
      const id = String(row._id);
      work.set(`${type}:${id}`, { type, id, before: { ...pick(type, row), _id: id }, data: pick(type, row), deleted: false, touchedBy: null });
    }
  }
  const tempIds = new Set();

  ops.forEach((op, i) => {
    const fail = (message, extra = {}) => errors.push({ opIndex: i, ...(op && op.id ? { id: String(op.id) } : {}), ...(op && op.tempId ? { tempId: String(op.tempId) } : {}), ...extra, message });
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
      work.set(`${op.type}:tmp:${tempId}`, { type: op.type, tempId, before: null, data: shape.value, deleted: false, touchedBy: i });
      return;
    }
    const entry = work.get(`${op.type}:${String(op.id || '')}`);
    if (!entry || entry.tempId) return fail('That entry no longer exists. Reload the schedule.');
    if (entry.deleted) return fail('That entry was already removed in this save.');
    if (op.op === 'delete') { entry.deleted = true; entry.touchedBy = i; return; }
    const shape = validateEntryShape(op.type, op.data);
    if (!shape.ok) return fail(shape.error);
    if (op.type === 'added' && !checkOneTime(shape.value, entry.before, fail)) return;
    entry.data = shape.value;
    entry.touchedBy = i;
  });

  const alive = () => [...work.values()].filter(e => !e.deleted);

  // Set A / Set B off (Doc 3 Q6): the faculty member picks the set to keep. Its entries apply every week; the other
  // set's entries stay saved on standby (never deleted) until Set A / Set B is turned on again.
  const refOf = (e) => ({ opIndex: typeof e.touchedBy === 'number' ? e.touchedBy : null, ...(e.id ? { id: e.id } : { tempId: e.tempId }) });
  if (!alternation) {
    // Saved entries only: a new entry with a set while it is off gets "Turn on Set A / Set B" below instead.
    const count = (s) => alive().filter(e => e.before && setOf(e.data) === s).length;
    const a = count('A'), b = count('B');
    if (!a && !b) keepSet = null;
    else if (!keepSet) {
      errors.push({ opIndex: null, field: 'keepSet', counts: { A: a, B: b },
        message: `Choose which schedule to keep active, Set A (${a}) or Set B (${b}). The other stays on standby, kept but not used, until you turn Set A / Set B on again.` });
    }
    for (const e of work.values()) {
      if (typeof e.touchedBy !== 'number') continue;
      const was = e.before ? setOf(e.before) : 'ALL';
      const now = setOf(e.data);
      if (e.before && keepSet && was !== 'ALL' && was !== keepSet && !e.deleted) {
        errors.push({ ...refOf(e), message: `This entry is on standby (Set ${was}). Turn on Set A / Set B to change it, or remove it.` });
      } else if (!e.deleted && now !== 'ALL' && now !== was) {
        errors.push({ ...refOf(e), message: 'Turn on Set A / Set B for this semester first.' });
      }
    }
  }
  const semBefore = { alternation: alternationBefore, keepSet: keepSetBefore };
  const semAfter = { alternation, keepSet };
  // An entry as it applies (its effective set), or null while on standby.
  const live = (data, sem) => { const s = effectiveSet(data, sem); return s === null ? null : (s === setOf(data) ? data : { ...data, weekSet: s }); };
  // Turning Set A / Set B on, or changing the kept set, brings standby entries back: they are checked like changes.
  for (const e of alive()) {
    if (e.touchedBy === null && e.before && effectiveSet(e.before, semBefore) !== effectiveSet(e.data, semAfter)) e.touchedBy = 'alternation';
  }
  const today = typeof ctx.today === 'string' ? ctx.today : '';

  // The overlap rule over the entries in effect (standby and finished one-time entries take no part). Only pairs that
  // involve a changed entry are reported (an old clash that nobody touched does not block an unrelated save).
  const list = alive().filter(e => !(today && isExpired(e.data, today))).map(e => ({ ...e, flat: live(e.data, semAfter) }))
    .filter(e => e.flat).map(e => ({ ...e, flat: { ...e.flat, type: e.type } }));
  const reported = new Set();
  for (const [x, y] of findConflicts(list.map(e => e.flat))) {
    const ex = list[x], ey = list[y];
    const [mine, other] = ex.touchedBy !== null ? [ex, ey] : ey.touchedBy !== null ? [ey, ex] : [null, null];
    if (!mine) continue;
    const tag = `${mine.type}:${mine.id || mine.tempId}`;
    if (reported.has(tag)) continue;
    reported.add(tag);
    errors.push({ opIndex: typeof mine.touchedBy === 'number' ? mine.touchedBy : null, ...(mine.id ? { id: mine.id } : { tempId: mine.tempId }), message: `${describe(mine.flat)} overlaps ${describe(other.flat)}.` });
  }

  // Weekly official consultation total, per set week, when consultation hours changed, or when the alternation changed
  // in a semester that already has hours (a semester still being prepared, with no hours yet, can be toggled freely).
  const officialAlive = alive().filter(e => e.type === 'consultation');
  const modeChanged = alternation !== alternationBefore || keepSet !== keepSetBefore;
  const hoursTouched = ops.some(o => o && o.type === 'consultation') || (modeChanged && officialAlive.length > 0);
  if (hoursTouched) {
    const err = weeklyTotalsError(ctx.role, officialAlive.map(e => live(e.data, semAfter)).filter(Boolean), alternation);
    if (err) errors.push({ opIndex: null, field: 'totals', message: err });
  }

  // Appointments: a class may not cover an approved consultation in a week it takes place; added hours with upcoming
  // requests in them may not be removed or shrunk away from those requests.
  const approved = ctx.approved || [];
  const open = [...approved, ...(ctx.pending || [])];
  for (const e of work.values()) {
    if (e.touchedBy === null) continue;
    const ref = refOf(e);
    if (e.type === 'class' && !e.deleted) {
      const hit = approved.find(a => covers(live(e.data, semAfter), a));
      if (hit) errors.push({ ...ref, message: `An approved consultation on ${hit.date} at ${hit.time} falls in this class time. Cancel or move it first.` });
    }
    if (e.type === 'added' && e.before) {
      const after = e.deleted ? null : live(e.data, semAfter);
      const stranded = open.find(a => covers(live(e.before, semBefore), a) && (!after || !fullyInside(after, a)));
      if (stranded) errors.push({ ...ref, message: 'Students have upcoming requests in these added hours. Decline or cancel them first.' });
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
  return { ok: true, writes, idMap, alternation, keepSet, result };
}

// store: {
//   insert(type, docs)        docs: [{ _id, ...data }]
//   update(type, id, data)
//   remove(type, ids)
//   restore(type, docs)       put removed rows back exactly (same _id)
// }
// Writes creates, then updates, then deletes. On a failure, everything already done is undone and an error with
// code 'APPLY_FAILED' is thrown; the schedule is then as it was before the save.
async function applyWrites(store, writes) {
  const undo = [];
  try {
    for (const type of TYPES) {
      const docs = writes.create.filter(w => w.type === type).map(w => ({ _id: w.id, ...w.data }));
      if (!docs.length) continue;
      await store.insert(type, docs);
      undo.push(() => store.remove(type, docs.map(d => d._id)));
    }
    for (const w of writes.update) {
      await store.update(w.type, w.id, w.data);
      undo.push(() => store.update(w.type, w.id, pick(w.type, w.before)));
    }
    for (const type of TYPES) {
      const gone = writes.delete.filter(w => w.type === type);
      if (!gone.length) continue;
      await store.remove(type, gone.map(w => w.id));
      undo.push(() => store.restore(type, gone.map(w => ({ ...w.before, _id: w.id }))));
    }
  } catch (e) {
    for (const step of undo.reverse()) {
      try { await step(); } catch (undoError) { console.error('Schedule batch undo step failed:', undoError.message); }
    }
    throw Object.assign(new Error('Could not save the schedule. Nothing was changed.'), { cause: e, code: 'APPLY_FAILED' });
  }
}

// The writes that undo an already applied save (used when a later semester of the same save fails).
function invertWrites(writes) {
  return {
    create: writes.delete.map(w => ({ type: w.type, id: w.id, data: pick(w.type, w.before) })),
    update: writes.update.map(w => ({ type: w.type, id: w.id, before: { ...w.data }, data: pick(w.type, w.before) })),
    delete: writes.create.map(w => ({ type: w.type, id: w.id, before: { ...w.data } })),
  };
}

module.exports = { planBatch, applyWrites, invertWrites, MAX_OPS, KIND_OF };
