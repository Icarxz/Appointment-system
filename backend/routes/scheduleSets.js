// Schedule tabs (CCIS SYNC Doc 4 section 4, build step 3): list, add, rename, delete, "Set active", and the Edit
// Schedule editor's read and batch save of ONE tab. Mounted at /api/faculty.
//
// Permissions (section 4: unchanged): the faculty member or Dean manages their own tabs; the Admin may manage anyone's
// (pass facultyId). In the batch save the owner may change everything, while the Admin, and the Dean for another
// person, may change classes only (as POST /schedule/batch did).
//
// Tabs are soft-deleted (models/ScheduleSet.js): their rows stay on file because the activation log may still point
// at them for past dates (History, Analytics). A deleted tab is never in use from today on, so no reader shows it again.

const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

const User = require('../models/User');
const Appointment = require('../models/Appointment');
const ScheduleSet = require('../models/ScheduleSet');
const ScheduleState = require('../models/ScheduleState');
const ScheduleActivation = require('../models/ScheduleActivation');
const ScheduleImport = require('../models/ScheduleImport');
const { requireAuth } = require('../middleware/auth');
const { notify } = require('../utils/notify');
const { appendScheduleEvent } = require('../utils/scheduleSnapshotStore'); // history events with a schedule snapshot
const { manilaNow } = require('../utils/manilaTime');
const { addDays, dayOfWeekOf } = require('../utils/slots');
const { isExpired } = require('../utils/scheduleRules');
const { applyWrites } = require('../utils/scheduleBatch');
const { MODEL_OF } = require('../utils/scheduleResolver');
const { ensureScheduleSets, loadTabContexts } = require('../utils/scheduleSetStore');
const { makeTabSchedule, setsInUse, cleanName, nameKey, nameError, nextSlot, anchorFor } = require('../utils/scheduleSets');
const { onDatesUsingTab } = require('../utils/tabReads');
const { planTabBatch } = require('../utils/tabBatch');
const { changesFromWrites, firstUse, shortDate } = require('../utils/scheduleChanges');
const { checkSwitch, checkDelete } = require('../utils/tabSwitch');
const { tabAddedNotice, tabRenamedNotice, tabDeletedNotice } = require('../utils/tabNotices');

const MAX_SETS = ScheduleSet.MAX_SETS;
const EDITORS = ['FACULTY', 'DEAN', 'ADMIN'];
const TYPES = ['class', 'consultation', 'added'];
const appendActor = (req) => ({ actorId: req.user.userId, actorRole: req.user.role });
const hasSignedIn = (u) => Boolean(u && (u.googleSub || u.privacyAcceptedAt));
// Tell the owner about a change someone else (the Admin) made to their tabs. A failed notice does not undo the change.
async function tellOwner({ owner, isOwner }, notice) {
  if (!hasSignedIn(owner) || isOwner) return;
  await notify(owner._id, notice).catch((e) => console.error('Schedule tab notice failed:', e.message));
}
const idStr = (v) => (v === null || v === undefined ? '' : String(v));
const today = () => manilaNow().dateStr;
// "This week only" added hours may be set from today to the Sunday of this week (Manila), as in routes/faculty.js.
const thisWeekWindow = (d = today()) => ({ from: d, to: addDays(d, (7 - dayOfWeekOf(d)) % 7) });

// Whose tabs a request is about. manage: add / rename / delete / Set active (owner or Admin). Otherwise (read, batch
// save) a Dean may also open another person's tabs, for their classes. Returns { owner, isOwner } or { status, error }.
async function targetOf(req, { manage = false } = {}) {
  const asked = (req.query && req.query.facultyId) || (req.body && req.body.facultyId) || '';
  const self = String(req.user.userId);
  let id;
  if (req.user.role === 'ADMIN') id = asked;
  else if (req.user.role === 'DEAN' && !manage) id = asked || self;
  else {
    if (asked && String(asked) !== self) return { status: 403, error: 'You can only change your own schedules.' };
    id = self;
  }
  if (!mongoose.isValidObjectId(id)) return { status: 400, error: 'Choose a faculty member.' };
  const owner = await User.findOne({ _id: id, role: { $in: ['FACULTY', 'DEAN'] } }).select('name role googleSub privacyAcceptedAt');
  if (!owner) return { status: 404, error: 'Faculty member not found.' };
  return { owner, isOwner: String(owner._id) === self };
}

// Every row of a person (all tabs: a date may use any of them).
async function loadRows(facultyId) {
  const [classes, official, added] = await Promise.all(TYPES.map(t => MODEL_OF[t].find({ facultyId }).lean()));
  return { classes, official, added };
}

// Everything the routes below need about one person's tabs.
async function loadTabs(facultyId) {
  const { sets, state } = await ensureScheduleSets(facultyId);
  const [contexts, entries] = await Promise.all([loadTabContexts([facultyId]), loadRows(facultyId)]);
  const { log, defaultSetId } = contexts.get(String(facultyId));
  return { sets, state, log, defaultSetId, entries, schedule: makeTabSchedule({ log, defaultSetId, entries }) };
}

const upcoming = (facultyId) => Appointment.find({ facultyId, status: { $in: ['PENDING', 'APPROVED'] }, date: { $gte: today() } })
  .select('date time duration status studentName').sort({ date: 1, time: 1 }).lean();
const listed = (apts) => apts.map(a => ({ _id: a._id, date: a.date, time: a.time, duration: a.duration || 60, status: a.status, studentName: a.studentName }));

function overview(t) {
  const now = t.schedule.weekFor(today());
  const state = t.state || {};
  return {
    sets: t.sets.map(s => ({ _id: String(s._id), name: s.name, slot: s.slot, version: s.version || 0 })),
    activeSetId: idStr(state.activeSetId),
    alternate: {
      enabled: Boolean(state.alternate && state.alternate.enabled),
      setAId: idStr(state.alternate && state.alternate.setAId),
      setBId: idStr(state.alternate && state.alternate.setBId),
      anchorWeekStart: (state.alternate && state.alternate.anchorWeekStart) || null,
    },
    inUse: setsInUse(state).map(idStr),
    today: { date: today(), setId: now.setId, mode: now.mode, weekSet: now.weekSet },
    stateVersion: state.version || 0,
    maxSets: MAX_SETS,
  };
}
const sendList = async (res, facultyId, extra = {}) => res.json({ ...overview(await loadTabs(facultyId)), ...extra });

async function findSet(facultyId, id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return ScheduleSet.findOne({ _id: id, facultyId, deleted: false }).lean();
}

const strip = (list) => list.map(({ facultyId: _f, __v, createdAt: _c, updatedAt: _u, ...r }) => r)
  .sort((a, b) => (Number(a.dayOfWeek) - Number(b.dayOfWeek)) || String(a.startTime).localeCompare(String(b.startTime)));

// The rows of one tab as the editor sees them: its "Every week" rows, plus the "This week only" added hours on dates
// when this tab is in use (they belong to their date, not to a tab).
function tabRows(schedule, setId, day = today()) {
  const tab = schedule.forSet(setId);
  const oneTime = schedule.oneTimeAdded.filter(r => !isExpired(r, day) && schedule.weekFor(r.date).setId === String(setId));
  return { classes: tab.classes, official: tab.official, added: [...tab.added, ...oneTime] };
}

// Store for applyWrites(): rows are written for this person and tab. "This week only" added hours get no tab.
function tabStore(facultyId, setId) {
  const tabOf = (type, d) => (type === 'added' && d.repeat === false ? null : setId);
  const docs = (type, list) => list.map(d => ({ ...d, facultyId, scheduleSetId: tabOf(type, d) }));
  return {
    insert: (type, list) => MODEL_OF[type].insertMany(docs(type, list)),
    update: (type, id, data) => MODEL_OF[type].updateOne({ _id: id, facultyId }, { $set: { ...data, scheduleSetId: tabOf(type, data) } }),
    remove: (type, ids) => MODEL_OF[type].deleteMany({ _id: { $in: ids }, facultyId }),
    restore: (type, list) => MODEL_OF[type].insertMany(docs(type, list), { ordered: false }),
  };
}

// GET /schedule-sets?facultyId=  the tabs, which one is active (or the alternating pair) and the tab in use today.
router.get('/schedule-sets', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req);
    if (t.error) return res.status(t.status).json({ error: t.error });
    await sendList(res, t.owner._id, { facultyId: String(t.owner._id), isOwner: t.isOwner });
  } catch (error) {
    console.error('Schedule tabs error:', error.message);
    res.status(500).json({ error: 'Server error loading the schedules.' });
  }
});

// GET /schedule-sets/:id/entries  one tab for the editor, with its version for the save.
router.get('/schedule-sets/:id/entries', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req);
    if (t.error) return res.status(t.status).json({ error: t.error });
    const tabs = await loadTabs(t.owner._id);
    const set = await findSet(t.owner._id, req.params.id);
    if (!set) return res.status(404).json({ error: 'Schedule not found.' });
    const id = String(set._id);
    const rows = tabRows(tabs.schedule, id);
    const usedThisWeek = tabs.schedule.weekFor(today()).setId === id;
    res.json({
      setId: id, name: set.name, version: set.version || 0, inUse: setsInUse(tabs.state).map(idStr).includes(id),
      oneTimeWindow: usedThisWeek ? thisWeekWindow() : null,
      classes: strip(rows.classes), official: strip(rows.official),
      added: strip(rows.added.map(h => ({ ...h, repeat: h.repeat !== false, date: h.date || null }))),
    });
  } catch (error) {
    console.error('Schedule tab entries error:', error.message);
    res.status(500).json({ error: 'Server error loading the schedule.' });
  }
});

// POST /schedule-sets/:id/batch  { baseVersion, ops, facultyId? }: every pending change of one tab, all or nothing.
//   409 { code: 'STALE', liveVersion }   422 { errors }   200 { version, idMap, entries, counts }
router.post('/schedule-sets/:id/batch', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req);
    if (t.error) return res.status(t.status).json({ error: t.error });
    const { owner, isOwner } = t;
    const body = req.body || {};
    const baseVersion = Number(body.baseVersion);
    if (!Number.isInteger(baseVersion) || baseVersion < 0) return res.status(400).json({ error: 'Reload the schedule before saving.' });
    const tabs = await loadTabs(owner._id);
    const set = await findSet(owner._id, req.params.id);
    if (!set) return res.status(404).json({ error: 'Schedule not found.' });
    const id = String(set._id);
    const stale = (v) => res.status(409).json({ code: 'STALE', liveVersion: v, error: 'This schedule was changed somewhere else (another tab or an import). Reload it and make your changes again.' });
    if ((set.version || 0) !== baseVersion) return stale(set.version || 0);

    const day = today();
    const onTab = onDatesUsingTab(await upcoming(owner._id), tabs.schedule, id);
    const plan = planTabBatch(tabRows(tabs.schedule, id, day), body.ops, {
      role: owner.role, today: day,
      enforceTotals: setsInUse(tabs.state).map(idStr).includes(id),
      oneTimeWindow: tabs.schedule.weekFor(day).setId === id ? thisWeekWindow(day) : null,
      editableTypes: isOwner ? TYPES : ['class'],
      approved: onTab.filter(a => a.status === 'APPROVED'), pending: onTab.filter(a => a.status === 'PENDING'),
      newId: () => new mongoose.Types.ObjectId().toString(),
    });
    if (!plan.ok) return res.status(422).json({ error: 'Nothing was saved. Fix the marked changes and try again.', errors: plan.errors });

    // Claim the version first: of two saves made from the same version, only one gets past this point.
    const claimed = await ScheduleSet.findOneAndUpdate({ _id: id, version: set.version || 0, deleted: false }, { $inc: { version: 1 } }, { returnDocument: 'after' }).lean();
    if (!claimed) {
      const now = await ScheduleSet.findById(id).select('version').lean();
      return stale(now ? now.version : 0);
    }
    try {
      await applyWrites(tabStore(owner._id, id), plan.writes);
    } catch (e) {
      console.error('Schedule tab save failed:', e.cause ? e.cause.message : e.message);
      return res.status(500).json({ error: 'Could not save the schedule. Nothing was changed.' });
    }

    const counts = { created: plan.writes.create.length, updated: plan.writes.update.length, removed: plan.writes.delete.length };
    if (counts.created + counts.updated + counts.removed > 0) {
      const effectiveFrom = firstUse(tabs.schedule, id, day); // null: on standby until it is set active
      await appendScheduleEvent({
        userId: owner._id, eventType: 'SCHEDULE_BATCH_SAVED', ...appendActor(req),
        details: { scheduleSetId: id, scheduleName: set.name, ...counts, effectiveFrom, scheduleChanges: changesFromWrites(plan.writes) },
      });
      if (hasSignedIn(owner) && !isOwner) {
        await notify(owner._id, { type: 'SCHEDULE_CHANGED', title: 'Your class schedule was changed', message: `${counts.created} added, ${counts.updated} changed, ${counts.removed} removed in ${set.name}. Effective ${effectiveFrom ? `from ${shortDate(effectiveFrom)}` : `when ${set.name} is set active`}.`, page: 'schedule' });
      }
    }
    res.json({ message: 'Schedule saved.', setId: id, version: claimed.version, idMap: plan.idMap, entries: plan.result, counts });
  } catch (error) {
    console.error('Schedule tab batch error:', error.message);
    res.status(500).json({ error: 'Server error saving the schedule. Nothing was changed.' });
  }
});

// POST /schedule-sets  { name?, copyFromId?, facultyId? }: "+ Add schedule", blank or a copy of another tab.
router.post('/schedule-sets', requireAuth(EDITORS), async (req, res) => {
  let created = null;
  try {
    const t = await targetOf(req, { manage: true });
    if (t.error) return res.status(t.status).json({ error: t.error });
    const { owner } = t;
    const body = req.body || {};
    const tabs = await loadTabs(owner._id);
    if (tabs.sets.length >= MAX_SETS) return res.status(400).json({ error: `You can have at most ${MAX_SETS} schedules.` });
    const free = nextSlot(tabs.sets, MAX_SETS);
    const name = body.name === undefined || body.name === null || body.name === '' ? free.name : cleanName(body.name);
    const bad = nameError(name, tabs.sets.map(s => s.name));
    if (bad) return res.status(400).json({ error: bad });
    let source = null;
    if (body.copyFromId) {
      source = tabs.sets.find(s => String(s._id) === String(body.copyFromId));
      if (!source) return res.status(400).json({ error: 'Choose one of your schedules to copy.' });
    }

    try {
      created = await ScheduleSet.create({ facultyId: owner._id, name, nameKey: nameKey(name), slot: free.slot });
    } catch (e) {
      if (e && e.code === 11000) return res.status(409).json({ error: 'That name or slot was just taken. Reload and try again.' });
      throw e;
    }
    if (source) {
      // Classes, official hours and "Every week" added hours of the source tab ("This week only" hours stay with their date).
      const rows = tabs.schedule.forSet(String(source._id));
      const copy = (list) => list.map(({ _id, __v, createdAt: _c, updatedAt: _u, ...r }) => ({ ...r, facultyId: owner._id, scheduleSetId: created._id }));
      const kinds = { class: rows.classes, consultation: rows.official, added: rows.added };
      for (const type of TYPES) if (kinds[type].length) await MODEL_OF[type].insertMany(copy(kinds[type]));
    }
    await appendScheduleEvent({ userId: owner._id, eventType: 'SCHEDULE_TAB_ADDED', ...appendActor(req), details: { scheduleSetId: String(created._id), scheduleName: name, copiedFrom: source ? source.name : null } });
    await tellOwner(t, tabAddedNotice(name, source ? source.name : null));
    await sendList(res, owner._id, { message: source ? `${name} added as a copy of ${source.name}.` : `${name} added.`, setId: String(created._id) });
  } catch (error) {
    if (created) {
      // Undo a half-made copy: the new tab and any rows already copied into it.
      await Promise.all(TYPES.map(type => MODEL_OF[type].deleteMany({ scheduleSetId: created._id }).catch(() => {})));
      await ScheduleSet.deleteOne({ _id: created._id }).catch(() => {});
    }
    console.error('Add schedule error:', error.message);
    res.status(500).json({ error: 'Server error adding the schedule.' });
  }
});

// PUT /schedule-sets/alternate  Alternate weekly (decisions 6 and 7). Declared before PUT /schedule-sets/:id.
//   On (or changed): { enabled: true, setAId, setBId, firstWeek: 'this' | 'next' }  both tabs are active; the week
//     chosen as Set A uses setAId, the next week setBId, and so on (weeks keep counting through breaks and holidays).
//   Off: { enabled: false, keepSetId }  the schedule kept active is used every week; the other stays on standby.
router.put('/schedule-sets/alternate', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req, { manage: true });
    if (t.error) return res.status(t.status).json({ error: t.error });
    const body = req.body || {};
    if (typeof body.enabled !== 'boolean') return res.status(400).json({ error: 'Turn Alternate weekly on or off.' });
    const tabs = await loadTabs(t.owner._id);
    const tabOf = (id) => tabs.sets.find(s => String(s._id) === String(id || '')) || null;
    const wasOn = Boolean(tabs.state.alternate && tabs.state.alternate.enabled);

    if (!body.enabled) {
      if (!wasOn) return res.status(400).json({ error: 'Alternate weekly is already off.' });
      const keep = tabOf(body.keepSetId);
      if (!keep) return res.status(400).json({ error: 'Choose which schedule stays active.' });
      const id = String(keep._id);
      return await switchTo(req, res, t, tabs, { mode: 'SINGLE', setIds: [id] }, { activeSetId: keep._id, 'alternate.enabled': false }, {
        unchanged: 'Alternate weekly is already off.',
        blocked: `These upcoming appointments do not fit ${keep.name}. Cancel or move them first.`,
        done: `Alternate weekly is off. ${keep.name} is now the active schedule.`,
        event: 'SCHEDULE_ALTERNATE_OFF', details: { scheduleSetId: id, scheduleName: keep.name },
        notice: `Alternate weekly was turned off. ${keep.name} is now your active schedule.`,
      });
    }

    const a = tabOf(body.setAId), b = tabOf(body.setBId);
    if (!a || !b) return res.status(400).json({ error: 'Choose a schedule for Set A and one for Set B.' });
    if (String(a._id) === String(b._id)) return res.status(400).json({ error: 'Set A and Set B must be different schedules.' });
    if (!['this', 'next'].includes(body.firstWeek)) return res.status(400).json({ error: 'Choose which week is Set A: this week or next week.' });
    const anchorWeekStart = anchorFor(today(), body.firstWeek);
    const setIds = [String(a._id), String(b._id)];
    await switchTo(req, res, t, tabs, { mode: 'ALTERNATE', setIds, anchorWeekStart },
      { activeSetId: a._id, alternate: { enabled: true, setAId: a._id, setBId: b._id, anchorWeekStart } }, {
        unchanged: 'Alternate weekly already uses these schedules and weeks.',
        blocked: 'These upcoming appointments do not fit the schedule of their week. Cancel or move them first.',
        done: `Alternate weekly is on: ${a.name} in Set A weeks, ${b.name} in Set B weeks.`,
        event: wasOn ? 'SCHEDULE_ALTERNATE_CHANGED' : 'SCHEDULE_ALTERNATE_ON',
        details: { setAId: setIds[0], setAName: a.name, setBId: setIds[1], setBName: b.name, anchorWeekStart },
        notice: `Alternate weekly is on: ${a.name} in Set A weeks, ${b.name} in Set B weeks.`,
      });
  } catch (error) {
    console.error('Alternate weekly error:', error.message);
    res.status(500).json({ error: 'Server error changing Alternate weekly.' });
  }
});

// PUT /schedule-sets/:id  { name }: rename.
router.put('/schedule-sets/:id', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req, { manage: true });
    if (t.error) return res.status(t.status).json({ error: t.error });
    const { owner } = t;
    const set = await findSet(owner._id, req.params.id);
    if (!set) return res.status(404).json({ error: 'Schedule not found.' });
    const name = cleanName(req.body && req.body.name);
    const others = await ScheduleSet.find({ facultyId: owner._id, deleted: false, _id: { $ne: set._id } }).select('name').lean();
    const bad = nameError(name, others.map(s => s.name));
    if (bad) return res.status(400).json({ error: bad });
    if (name !== set.name) {
      try {
        await ScheduleSet.updateOne({ _id: set._id }, { $set: { name, nameKey: nameKey(name) } });
      } catch (e) {
        if (e && e.code === 11000) return res.status(409).json({ error: 'You already have a schedule with that name.' });
        throw e;
      }
      await appendScheduleEvent({ userId: owner._id, eventType: 'SCHEDULE_TAB_RENAMED', ...appendActor(req), details: { scheduleSetId: String(set._id), from: set.name, to: name } });
      await tellOwner(t, tabRenamedNotice(set.name, name));
    }
    await sendList(res, owner._id, { message: 'Schedule renamed.' });
  } catch (error) {
    console.error('Rename schedule error:', error.message);
    res.status(500).json({ error: 'Server error renaming the schedule.' });
  }
});

// DELETE /schedule-sets/:id  a tab that is not in use (decision 3; decision 9 blocks it with a list when upcoming
// appointments depend on it). Its future-dated imports are cancelled.
router.delete('/schedule-sets/:id', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req, { manage: true });
    if (t.error) return res.status(t.status).json({ error: t.error });
    const { owner } = t;
    const tabs = await loadTabs(owner._id);
    const set = await findSet(owner._id, req.params.id);
    if (!set) return res.status(404).json({ error: 'Schedule not found.' });
    const id = String(set._id);
    const check = checkDelete(tabs.state, id, { log: tabs.log, defaultSetId: tabs.defaultSetId, entries: tabs.entries, today: today(), appointments: await upcoming(owner._id) });
    if (check.reason === 'IN_USE') return res.status(409).json({ code: 'IN_USE', error: 'The active schedule cannot be deleted. Set another schedule active first.' });
    if (check.reason === 'AFFECTED') {
      return res.status(409).json({ code: 'AFFECTED', error: 'These upcoming appointments use this schedule. Cancel or move them first.', appointments: listed(check.affected) });
    }
    // Rows from before the migration read as the first tab. When that tab goes, give them its id so they stay with it
    // (and do not show up in a new "Schedule 1" made later).
    if (String(tabs.defaultSetId) === id) {
      await Promise.all(TYPES.map(type => MODEL_OF[type].updateMany({ facultyId: owner._id, scheduleSetId: null, repeat: { $ne: false } }, { $set: { scheduleSetId: set._id } })));
    }
    await ScheduleSet.updateOne({ _id: set._id }, { $set: { deleted: true, deletedAt: new Date() }, $inc: { version: 1 } });
    const cancelled = await ScheduleImport.updateMany({ facultyId: owner._id, scheduleSetId: set._id, status: 'SCHEDULED' }, { $set: { status: 'CANCELLED' } });
    await appendScheduleEvent({ userId: owner._id, eventType: 'SCHEDULE_TAB_DELETED', ...appendActor(req), details: { scheduleSetId: id, scheduleName: set.name, importsCancelled: cancelled.modifiedCount || 0 } });
    await tellOwner(t, tabDeletedNotice(set.name, cancelled.modifiedCount || 0));
    await sendList(res, owner._id, { message: `${set.name} deleted.` });
  } catch (error) {
    console.error('Delete schedule error:', error.message);
    res.status(500).json({ error: 'Server error deleting the schedule.' });
  }
});

// Changes which tab(s) are in use from today on: "Set active", and Alternate weekly on / off / changed. Needs 4 hours
// of official consultation hours in every tab that becomes active; blocked with a list when upcoming Pending or
// Approved appointments would no longer fit the schedule of their date (decision 9). Claims the state version, then
// closes the open log row and opens one from today (past dates keep what was in use then).
//   next:     { mode, setIds, anchorWeekStart? } for the log
//   stateSet: the $set for models/ScheduleState.js
//   say:      { unchanged, blocked, done, event, details, notice } messages and the history event
async function switchTo(req, res, { owner, isOwner }, tabs, next, stateSet, say) {
  const day = today();
  const check = checkSwitch({
    role: owner.role, log: tabs.log, defaultSetId: tabs.defaultSetId, entries: tabs.entries, today: day,
    appointments: await upcoming(owner._id), names: new Map(tabs.sets.map(s => [String(s._id), s.name])),
  }, next);
  if (!check.plan.insert) return sendList(res, owner._id, { message: say.unchanged });
  if (check.hoursErrors.length) return res.status(400).json({ code: 'HOURS', error: check.hoursErrors.map(e => e.message).join(' ') });
  if (check.affected.length) return res.status(409).json({ code: 'AFFECTED', error: say.blocked, appointments: listed(check.affected) });

  const state = tabs.state;
  const before = { activeSetId: state.activeSetId, alternate: state.alternate };
  const claimed = await ScheduleState.findOneAndUpdate(
    { _id: state._id, version: state.version || 0 },
    { $inc: { version: 1 }, $set: stateSet },
    { returnDocument: 'after' },
  ).lean();
  if (!claimed) return res.status(409).json({ code: 'STALE', error: 'Your schedules were changed somewhere else. Reload and try again.' });

  const { close, remove, insert } = check.plan;
  let closed = false;
  try {
    if (remove) await ScheduleActivation.deleteOne({ _id: remove, facultyId: owner._id });
    if (close) { await ScheduleActivation.updateOne({ _id: close.id, facultyId: owner._id }, { $set: { to: close.to } }); closed = true; }
    await ScheduleActivation.create({ facultyId: owner._id, ...insert });
  } catch (e) {
    if (closed) await ScheduleActivation.updateOne({ _id: close.id }, { $set: { to: null } }).catch(() => {});
    await ScheduleState.updateOne({ _id: state._id }, { $set: before }).catch(() => {});
    console.error('Schedule switch failed:', e.message);
    return res.status(500).json({ error: 'Could not change the schedule in use. Nothing was changed.' });
  }

  await appendScheduleEvent({ userId: owner._id, eventType: say.event, ...appendActor(req), details: { ...say.details, from: day } });
  if (hasSignedIn(owner) && !isOwner) {
    await notify(owner._id, { type: 'SCHEDULE_CHANGED', title: 'Your active schedule was changed', message: say.notice, page: 'schedule' });
  }
  return sendList(res, owner._id, { message: say.done });
}

// POST /schedule-sets/:id/activate  "Set active": this tab is used every week from today on (Alternate weekly, if on,
// is turned off).
router.post('/schedule-sets/:id/activate', requireAuth(EDITORS), async (req, res) => {
  try {
    const t = await targetOf(req, { manage: true });
    if (t.error) return res.status(t.status).json({ error: t.error });
    const tabs = await loadTabs(t.owner._id);
    const set = await findSet(t.owner._id, req.params.id);
    if (!set) return res.status(404).json({ error: 'Schedule not found.' });
    const id = String(set._id);
    await switchTo(req, res, t, tabs, { mode: 'SINGLE', setIds: [id] }, { activeSetId: set._id, 'alternate.enabled': false }, {
      unchanged: `${set.name} is already the active schedule.`,
      blocked: `These upcoming appointments do not fit ${set.name}. Cancel or move them first.`,
      done: `${set.name} is now the active schedule.`,
      event: 'SCHEDULE_TAB_ACTIVATED', details: { scheduleSetId: id, scheduleName: set.name },
      notice: `${set.name} is now your active schedule.`,
    });
  } catch (error) {
    console.error('Set active error:', error.message);
    res.status(500).json({ error: 'Server error setting the schedule active.' });
  }
});

module.exports = router;
module.exports.tabRows = tabRows;
