const express = require('express');
const mongoose = require('mongoose');
const { requireAuth } = require('../middleware/auth');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const HistoryEvent = require('../models/HistoryEvent');
const Term = require('../models/Term');
const { loadDatedSchedule } = require('../utils/scheduleResolver');
const { weekPattern } = require('../utils/tabReads');
const ScheduleImport = require('../models/ScheduleImport');
const StatusHistory = require('../models/StatusHistory');
const FacultyStatusEntry = require('../models/FacultyStatusEntry');
const { statusTimeline } = require('../utils/statusTimeline');
const { personalAppointmentFilter, personalHistoryFilter, personalHistoryCsv, filterPersonalHistory, historyForSelf, historyForStaff } = require('../utils/personalHistory');
const { SIDES } = require('../utils/consultationSides');
const { monthlyCounts } = require('../utils/monthlyCounts');
const { isValidDateString, matchesTermFilter, termForDate } = require('../utils/termCalendar');
const { buildCsv } = require('../utils/csvExport');
const { endTimeOf } = require('../utils/timeMath');
const { parseDateRange } = require('../utils/dateRange');
const { purposeKey, purposeOptions } = require('../utils/purposes');
const { ACTIVITY_GROUPS, presentEvent } = require('../utils/eventGroups');
const { activityPipeline, activityRow } = require('../utils/activityFeed');
const { formatManilaDateTime, manilaNow } = require('../utils/manilaTime');
const { scheduleForWeek } = require('../utils/scheduleSnapshotStore');

const byDayTime = (a, b) => (a.dayOfWeek - b.dayOfWeek) || String(a.startTime).localeCompare(String(b.startTime));

const router = express.Router();
const ALL_ROLES = ['STUDENT', 'FACULTY', 'DEAN', 'ADMIN'];

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parsePagination(query, defaultLimit, maxLimit) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    return { error: `Page must be positive and limit must be between 1 and ${maxLimit}.` };
  }
  return { page, limit, skip: (page - 1) * limit };
}

function consultationFilters(query) {
  const dates = parseDateRange(query);
  if (dates.error) return dates;
  const academicYear = query.academicYear === undefined ? '' : String(query.academicYear).trim();
  const term = query.term === undefined ? '' : String(query.term).trim();
  if (academicYear && academicYear !== 'ALL' && !/^\d{4}-\d{4}$/.test(academicYear)) {
    return { error: 'Academic year must look like 2025-2026.' };
  }
  if (term.length > 60) return { error: 'Term filter is too long.' };
  // CCIS Sync 12: As student (STUDENT) or As employee (FACULTY); empty = both.
  const side = query.side === undefined ? '' : String(query.side).trim().toUpperCase();
  if (side && !SIDES.includes(side)) return { error: 'Side must be STUDENT or FACULTY.' };
  return {
    dates,
    side,
    academicYear,
    term,
    status: query.status === undefined ? '' : String(query.status).trim().toUpperCase(),
    purpose: query.purpose === undefined ? '' : purposeKey(query.purpose),
  };
}

// The person's own view leaves out a side the Admin hid at a role change (CCIS Sync 12); the Admin's view never does.
async function hiddenSidesOf(userId) {
  const user = await User.findById(userId).select('hiddenConsultationSides').lean();
  return (user && user.hiddenConsultationSides) || [];
}

async function loadConsultations(userId, query, { own = true } = {}) {
  const filters = consultationFilters(query);
  if (filters.error) return filters;
  const chosen = await hiddenSidesOf(userId);
  const hidden = own ? chosen : [];
  const appointmentFilter = personalAppointmentFilter(userId, { side: filters.side, hidden });
  if (filters.dates.from || filters.dates.to) {
    appointmentFilter.date = {
      ...(filters.dates.from ? { $gte: filters.dates.from } : {}),
      ...(filters.dates.to ? { $lte: filters.dates.to } : {}),
    };
  }
  const [terms, reasons, appointments, asStudent, asFaculty] = await Promise.all([
    Term.find().select('academicYear name startDate endDate').lean(),
    // The Purpose choices come from the whole history, so the chosen one stays in the list when the period changes.
    Appointment.distinct('reason', personalAppointmentFilter(userId, { side: filters.side, hidden })),
    Appointment.find(appointmentFilter)
      .select('studentId facultyId studentName studentSection date time requestedTime duration reason status autoRejected cancelReason missReason missedAt missedBy casePresented interventionTaken remarks completedAt createdAt updatedAt')
      .populate('facultyId', 'name role')
      .populate('studentId', 'name role')
      .sort({ date: -1, time: -1, createdAt: -1 }).lean(),
    // How many records each side has over the whole history, so the screen knows whether to offer the switch.
    Appointment.countDocuments(personalAppointmentFilter(userId, { side: 'STUDENT', hidden })),
    Appointment.countDocuments(personalAppointmentFilter(userId, { side: 'FACULTY', hidden })),
  ]);
  const termFiltered = appointments.map((appointment) => {
    const isStudent = String(appointment.studentId && appointment.studentId._id || appointment.studentId) === String(userId);
    const termInfo = termForDate(appointment.date, terms);
    return {
      ...appointment,
      academicYear: termInfo ? termInfo.academicYear : null,
      term: termInfo ? termInfo.name : null,
      historyRole: isStudent ? 'STUDENT' : 'FACULTY',
    };
  }).filter((appointment) => matchesTermFilter(
    appointment.academicYear && appointment.term
      ? { academicYear: appointment.academicYear, name: appointment.term }
      : null,
    { academicYear: filters.academicYear, term: filters.term },
  )).filter((appointment) => !filters.purpose || purposeKey(appointment.reason) === filters.purpose);
  const statusCounts = termFiltered.reduce((counts, appointment) => {
    counts[appointment.status] = (counts[appointment.status] || 0) + 1;
    return counts;
  }, {});
  // CCIS Sync 13: the count per month follows the period, the side and the Purpose, not the Status filter (like statusCounts).
  const months = monthlyCounts(termFiltered, { from: filters.dates.from || '', to: filters.dates.to || '' });
  const records = filters.status
    ? termFiltered.filter((appointment) => appointment.status === filters.status)
    : termFiltered;
  const academicYears = [...new Set(termFiltered.map((appointment) => appointment.academicYear).filter(Boolean))].sort().reverse();
  return { records, statusCounts, academicYears, purposes: purposeOptions(reasons), monthlyCounts: months, sides: { STUDENT: asStudent, FACULTY: asFaculty }, hidden: chosen };
}

async function resolveUserIds(value) {
  const needle = String(value || '').trim();
  if (mongoose.isValidObjectId(needle)) return [new mongoose.Types.ObjectId(needle)];
  const regex = new RegExp(escapeRegex(needle), 'i');
  const users = await User.find({ $or: [{ name: regex }, { email: regex }] }).select('_id').lean();
  return users.map((user) => user._id);
}

async function activityFilter(query) {
  const dates = parseDateRange(query);
  if (dates.error) return dates;
  const filter = {};
  if (Object.keys(dates.manilaRange).length) filter.occurredAt = dates.manilaRange;

  const group = query.group === undefined ? '' : String(query.group).trim().toUpperCase();
  if (group && !ACTIVITY_GROUPS[group]) return { error: `Group must be one of ${Object.keys(ACTIVITY_GROUPS).join(', ')}.` };
  // Log ins would crowd out everything else, so they are listed only when asked for.
  filter.eventType = group ? { $in: ACTIVITY_GROUPS[group] } : { $nin: ACTIVITY_GROUPS.LOGIN };

  const and = [];
  const actor = query.actor === undefined ? '' : String(query.actor).trim();
  if (actor) {
    if (actor.toUpperCase() === 'SYSTEM') filter.actorRole = 'SYSTEM';
    else {
      const actorIds = await resolveUserIds(actor);
      filter.actorId = { $in: actorIds };
    }
  }

  const subject = query.subjectUser === undefined
    ? (query.subject === undefined ? '' : String(query.subject).trim())
    : String(query.subjectUser).trim();
  if (subject) filter.userId = { $in: await resolveUserIds(subject) };

  const text = query.text === undefined ? '' : String(query.text).trim();
  if (text) {
    if (text.length > 100) return { error: 'Text search must be 100 characters or fewer.' };
    const regex = new RegExp(escapeRegex(text), 'i');
    const textMatches = [
      { eventType: regex },
      { actorRole: regex },
      { 'details.accountStatus': regex },
      { 'details.fromStatus': regex },
      { 'details.toStatus': regex },
      { 'details.status': regex },
      { 'details.fromRole': regex },
      { 'details.toRole': regex },
      { 'details.fromPosition': regex },
      { 'details.toPosition': regex },
      { 'details.term': regex },
      { 'details.academicYear': regex },
      { 'details.effectivityDate': regex },
      { 'details.type': regex },
      { 'details.source': regex },
      { 'details.fields': regex },
      { 'details.changes.from': regex },
      { 'details.changes.to': regex },
    ];
    const textUserIds = await resolveUserIds(text);
    if (textUserIds.length) {
      textMatches.push({ userId: { $in: textUserIds } }, { actorId: { $in: textUserIds } });
    }
    and.push({ $or: textMatches });
  }
  if (and.length) filter.$and = and;
  return { filter };
}

async function loadActivity(query, pagination) {
  const built = await activityFilter(query);
  if (built.error) return built;
  const result = await HistoryEvent.aggregate(activityPipeline(built.filter, pagination)).allowDiskUse(true);
  const events = pagination ? result[0].rows : result;
  const total = pagination ? (result[0].total[0] ? result[0].total[0].count : 0) : events.length;
  await HistoryEvent.populate(events, { path: 'actorId', select: 'name' });
  const peopleIds = [...new Set(events.flatMap((event) => (event.people || []).map(String)))];
  const people = await User.find({ _id: { $in: peopleIds } }).select('name role').lean();
  const byId = new Map(people.map((person) => [String(person._id), { name: person.name, role: person.role }]));
  return { rows: events.map((event) => activityRow(event, byId)), total };
}

async function loadPersonalHistory(userId, { own = true } = {}) {
  // Doc 4: the schedule shown is the tab in use this week (resolveActiveSet), plus every "This week only" entry.
  const today = manilaNow().dateStr;
  const semesterRows = (async () => {
    const schedule = await loadDatedSchedule(userId);
    const week = weekPattern(schedule, today);
    const rows = { ...week, added: [...week.added, ...schedule.oneTimeAdded] };
    const keep = (list, fields) => list.map(r => Object.fromEntries(['_id', ...fields, 'weekSet'].map(f => [f, f === 'weekSet' ? (r.weekSet || 'ALL') : r[f]])))
      .sort((a, b) => (a.dayOfWeek - b.dayOfWeek) || String(a.startTime).localeCompare(String(b.startTime)));
    return [
      keep(rows.classes, ['dayOfWeek', 'startTime', 'endTime', 'subject', 'room']),
      keep(rows.official, ['dayOfWeek', 'startTime', 'endTime']),
      keep(rows.added, ['dayOfWeek', 'startTime', 'endTime', 'repeat', 'date']), // Doc 3: one-time hours stay in the history
    ];
  })();
  const [user, appointments, events, [classes, consultationHours, addedHours], imports, statuses, statusEntries] = await Promise.all([
    User.findById(userId).select('activatedAt hiddenConsultationSides').lean(),
    Appointment.find(personalAppointmentFilter(userId))
      .select('studentId facultyId studentName studentSection date time duration reason status casePresented interventionTaken remarks completedAt appeal createdAt updatedAt')
      .populate('facultyId', 'name')
      .populate('studentId', 'name')
      .sort({ createdAt: -1 }).lean(),
    HistoryEvent.find(personalHistoryFilter(userId)).sort({ occurredAt: -1 }).lean(),
    semesterRows,
    ScheduleImport.find({ facultyId: userId }).select('status effectivityDate semesterKey term academicYear createdAt activatedAt classes consultationHours').sort({ createdAt: -1 }).lean(),
    StatusHistory.find({ facultyId: userId }).select('status note timestamp').sort({ timestamp: -1 }).lean(),
    FacultyStatusEntry.find({ facultyId: userId }).select('type reason reasonOther makeUpInfo startAt endAt isNotice createdAt').lean(),
  ]);
  if (!user) return null;
  const hidden = own ? user.hiddenConsultationSides || [] : [];
  const personalAppointments = appointments.map(appointment => ({
    ...appointment,
    historyRole: String(appointment.studentId && appointment.studentId._id || appointment.studentId) === String(userId)
      ? 'STUDENT'
      : 'FACULTY',
  })).filter(appointment => !hidden.includes(appointment.historyRole));
  return {
    activatedAt: user.activatedAt,
    appointments: personalAppointments,
    // An appointment event is written for each person with the side they were on (details.recordRole); a hidden side's
    // events are left out of the person's own history too.
    events: events.filter(event => !(event.details && hidden.includes(event.details.recordRole))).map(presentEvent),
    statuses,
    // Status & Notices tab (Phase 4): every status and notice with how it stands now (utils/statusTimeline.js)
    statusLog: statusTimeline({ entries: statusEntries, events, legacy: statuses, now: new Date() }),
    schedule: { classes, consultationHours, addedHours, imports },
  };
}

// Phase 3 per-user view: every personal history route below also exists as /users/:userId/..., for the
// Admin only (the System activity page is the Admin's). That view is the Admin's, not the person's own:
// consultation hours are left out (Doc 3, historyForStaff) and the CSV titles do not say "My".
const ADMIN_ONLY = requireAuth(['ADMIN']);
const viewOf = (req) => (req.params.userId ? { userId: req.params.userId, own: false } : { userId: req.user.userId, own: true });
function checkUserParam(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.userId)) return res.status(404).json({ error: 'User not found.' });
  next();
}

async function sendHistory(req, res) {
  const { userId, own } = viewOf(req);
  try {
    if (own) {
      const history = await loadPersonalHistory(userId);
      if (!history) return res.status(404).json({ error: 'User not found.' });
      return res.json(historyForSelf(history));
    }
    const [user, history] = await Promise.all([User.findById(userId).select('name email role').lean(), loadPersonalHistory(userId, { own })]);
    if (!user || !history) return res.status(404).json({ error: 'User not found.' });
    res.json({ user: { _id: String(user._id), name: user.name, email: user.email, role: user.role }, ...historyForStaff(history) });
  } catch (error) {
    console.error('Personal history load failed:', error.message);
    res.status(500).json({ error: own ? 'Could not load your history.' : 'Could not load this user\'s history.' });
  }
}

async function sendHistoryCsv(req, res) {
  const { userId, own } = viewOf(req);
  try {
    const dates = parseDateRange(req.query);
    if (dates.error) return res.status(400).json({ error: dates.error });
    const history = await loadPersonalHistory(userId, { own });
    if (!history) return res.status(404).json({ error: 'User not found.' });
    const shown = own ? historyForSelf(history) : historyForStaff(history);
    res.setHeader('Content-Disposition', `attachment; filename="${own ? 'my-history' : 'user-history'}.csv"`);
    res.type('text/csv; charset=utf-8').send(personalHistoryCsv(filterPersonalHistory(shown, dates), { own }));
  } catch (error) {
    console.error('Personal history export failed:', error.message);
    res.status(500).json({ error: own ? 'Could not export your history.' : 'Could not export this user\'s history.' });
  }
}

router.get('/me', requireAuth(ALL_ROLES), sendHistory);
router.get('/me/export.csv', requireAuth(ALL_ROLES), sendHistoryCsv);
router.get('/users/:userId', ADMIN_ONLY, checkUserParam, sendHistory);
router.get('/users/:userId/export.csv', ADMIN_ONLY, checkUserParam, sendHistoryCsv);

// One week of a faculty member's schedule as it stood then (docs/history-nav-plan.md 3.5):
//   ?facultyId=  whose schedule: your own, or anyone's for the Admin and the Dean
//   ?date=       a day of the week shown (YYYY-MM-DD)
//   ?asOf=       optional moment (ISO), e.g. a history event's time: the schedule right after that change
// Consultation hours are shown to the faculty member themselves only (Doc 3), as in the live calendar.
router.get('/schedule-week', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const facultyId = String(req.query.facultyId || '');
    const date = String(req.query.date || '');
    if (!mongoose.isValidObjectId(facultyId)) return res.status(400).json({ error: 'Invalid faculty id.' });
    if (!isValidDateString(date)) return res.status(400).json({ error: 'Use a date like 2026-08-10.' });
    const isOwner = facultyId === String(req.user.userId);
    if (!isOwner && !['ADMIN', 'DEAN'].includes(req.user.role)) return res.status(404).json({ error: 'Schedule not found.' });
    let asOf = null;
    if (req.query.asOf !== undefined) {
      asOf = new Date(String(req.query.asOf));
      if (Number.isNaN(asOf.getTime())) return res.status(400).json({ error: 'asOf must be a date and time.' });
    }
    const week = await scheduleForWeek(facultyId, date, { asOf });
    res.json({
      ...week,
      classes: [...week.classes].sort(byDayTime),
      official: isOwner ? [...week.official].sort(byDayTime) : [],
      added: isOwner ? [...week.added].sort(byDayTime) : [],
    });
  } catch (error) {
    console.error('Schedule week load failed:', error.message);
    res.status(500).json({ error: 'Could not load the schedule for that week.' });
  }
});

async function sendConsultationsCsv(req, res) {
  try {
    const { userId, own } = viewOf(req);
    const result = await loadConsultations(userId, req.query, { own });
    if (result.error) return res.status(400).json({ error: result.error });
    const rows = result.records.map((appointment) => [
      appointment.date, appointment.time, endTimeOf(appointment.time, appointment.duration), appointment.duration || 60,
      appointment.facultyId && appointment.facultyId.name || '',
      appointment.studentId && appointment.studentId.name || appointment.studentName,
      appointment.reason, appointment.status, appointment.academicYear, appointment.term, appointment.historyRole,
    ]);
    const csv = buildCsv([{
      title: 'Consultation history',
      header: ['Date', 'Start time', 'End time', 'Length (minutes)', 'Faculty', 'Student', 'Purpose', 'Status', 'Academic year', 'Term', 'Role in this consultation'],
      rows,
    }]);
    res.setHeader('Content-Disposition', `attachment; filename="${own ? 'consultation-history' : 'user-consultation-history'}.csv"`);
    res.type('text/csv; charset=utf-8').send(csv);
  } catch (error) {
    console.error('Consultation history export failed:', error.message);
    res.status(500).json({ error: 'Could not export the consultation history.' });
  }
}

async function sendConsultations(req, res) {
  try {
    const pagination = parsePagination(req.query, 20, 100);
    if (pagination.error) return res.status(400).json({ error: pagination.error });
    const { userId, own } = viewOf(req);
    const result = await loadConsultations(userId, req.query, { own });
    if (result.error) return res.status(400).json({ error: result.error });
    const start = pagination.skip;
    res.json({
      appointments: result.records.slice(start, start + pagination.limit),
      page: pagination.page,
      limit: pagination.limit,
      total: result.records.length,
      pages: Math.ceil(result.records.length / pagination.limit),
      statusCounts: result.statusCounts,
      academicYears: result.academicYears,
      purposes: result.purposes,
      monthlyCounts: result.monthlyCounts,
      sides: result.sides,
      // Only the Admin is told which side this person no longer sees in their own History.
      ...(own ? {} : { hiddenSides: result.hidden }),
    });
  } catch (error) {
    console.error('Consultation history load failed:', error.message);
    res.status(500).json({ error: 'Could not load the consultation history.' });
  }
}

router.get('/consultations/export.csv', requireAuth(ALL_ROLES), sendConsultationsCsv);
router.get('/consultations', requireAuth(ALL_ROLES), sendConsultations);
router.get('/users/:userId/consultations/export.csv', ADMIN_ONLY, checkUserParam, sendConsultationsCsv);
router.get('/users/:userId/consultations', ADMIN_ONLY, checkUserParam, sendConsultations);

router.get('/activity/export.csv', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const result = await loadActivity(req.query, null);
    if (result.error) return res.status(400).json({ error: result.error });
    const csv = buildCsv([{
      title: 'Activity history',
      header: ['Time', 'Done by', 'Role', 'About', 'Event type', 'Action', 'Details'],
      rows: result.rows.map((row) => [formatManilaDateTime(row.time), row.actorName, row.actorRole, row.subjectName, row.eventType, row.description, row.detailLines.join('; ')]),
    }]);
    res.setHeader('Content-Disposition', 'attachment; filename="activity-history.csv"');
    res.type('text/csv; charset=utf-8').send(csv);
  } catch (error) {
    console.error('Activity history export failed:', error.message);
    res.status(500).json({ error: 'Could not export activity history.' });
  }
});

router.get('/activity', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const pagination = parsePagination(req.query, 50, 200);
    if (pagination.error) return res.status(400).json({ error: pagination.error });
    const result = await loadActivity(req.query, pagination);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json({
      rows: result.rows,
      page: pagination.page,
      limit: pagination.limit,
      total: result.total,
      pages: Math.ceil(result.total / pagination.limit),
    });
  } catch (error) {
    console.error('Activity history load failed:', error.message);
    res.status(500).json({ error: 'Could not load activity history.' });
  }
});

module.exports = router;
module.exports.loadActivity = loadActivity; // exported so the feed can be checked against a test database
