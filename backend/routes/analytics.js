const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const ConsultationHours = require('../models/ConsultationHours');
const AddedConsultationHours = require('../models/AddedConsultationHours');
const { buildFacultyAnalytics } = require('../utils/facultyAnalytics');
const { buildSharedReport } = require('../utils/reportMetrics');
const { sharedReportCsv, facultyReportCsv } = require('../utils/csvExport');
const { requireAuth } = require('../middleware/auth');
const { manilaNow } = require('../utils/manilaTime');
const { loadDatedSchedules } = require('../utils/scheduleResolver');
const { weekHours } = require('../utils/tabReads');
const { parseDateRange } = require('../utils/dateRange');
const { isAllDates, inPeriod } = require('../utils/reportPeriod');

// Doc 4: the consultation hours of the schedule tab in use this week (resolveActiveSet), so rows of other tabs are
// not counted. Doc 3: "This week only" added hours count only in the week of their date (Monday to Sunday); weekend
// added hours count like any other. The rule itself: utils/tabReads.js weekHours().
async function hoursThisWeek(facultyIds) {
  const today = manilaNow().dateStr;
  const dated = await loadDatedSchedules(facultyIds);
  const official = [], added = [];
  for (const s of dated.values()) {
    const w = weekHours(s, today);
    official.push(...w.official);
    added.push(...w.added);
  }
  return { official, added };
}

const STAFF = ['ADMIN', 'DEAN'];
const APPOINTMENT_FIELDS = 'status date time studentId studentName studentSection facultyId reason appeal autoRejected createdAt';

// ?from=2026-08-01&to=2026-12-31 limits a report to consultations dated in that period; no dates = all dates.
// A wrong date is answered with 400 here, so the routes below always have a valid req.range.
function readPeriod(req, res, next) {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ error: range.error });
  req.range = range;
  next();
}
const periodOf = ({ from, to }) => ({ from, to });

// The appointments a report needs: dated in the period, or sent in it (the "requests submitted" chart counts by the day sent).
function periodFilter({ from, to, manilaRange }) {
  if (isAllDates({ from, to })) return {};
  return { $or: [{ date: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } }, { createdAt: manilaRange }] };
}

// The busiest-hours table is as tall as the consultation hours of this week. A period without today
// uses only the hours of its own appointments, because the schedule may have been different then.
const usesHoursNow = (range) => inPeriod(manilaNow().dateStr, range);

// GET /api/analytics/report — the shared Admin/Dean report, in one request.
// All numbers come from pure functions in utils/reportMetrics.js. Account health is Admin-only.
async function loadSharedReport(role, range) {
  const hoursNow = usesHoursNow(range);
  const [appointments, users, withHours, withAdded] = await Promise.all([
    Appointment.find(periodFilter(range)).select(APPOINTMENT_FIELDS).lean(),
    User.find({}).select('name email role accountStatus programPosition gender schoolId onboardingComplete').lean(),
    hoursNow ? ConsultationHours.distinct('facultyId') : [],
    hoursNow ? AddedConsultationHours.distinct('facultyId') : [],
  ]);
  const ids = [...new Set([...withHours, ...withAdded].map(String))];
  const { official, added } = hoursNow ? await hoursThisWeek(ids) : { official: [], added: [] };
  return buildSharedReport({
    appointments, users,
    hoursRows: [...official, ...added],
    todayIso: manilaNow().dateStr,
    period: periodOf(range),
    includeAccountHealth: role === 'ADMIN',
  });
}

router.get('/report', requireAuth(STAFF), readPeriod, async (req, res) => {
  try {
    res.json({ generatedAt: new Date().toISOString(), ...(await loadSharedReport(req.user.role, req.range)) });
  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ error: 'Could not compute analytics.' });
  }
});

// The same report as a CSV file (opens in Excel / Sheets). Built here on the server so the formula-injection
// guard in utils/csvExport.js cannot be skipped. Dean and Admin only, same as the report; the Dean's file
// leaves out the Admin-only account-health section because it comes from the same loader.
router.get('/report.csv', requireAuth(STAFF), readPeriod, async (req, res) => {
  try {
    const report = await loadSharedReport(req.user.role, req.range);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ccis-sync-report-${manilaNow().dateStr}.csv"` });
    res.send(sharedReportCsv(report, { generatedAt: new Date().toISOString(), role: req.user.role }));
  } catch (error) {
    console.error('Analytics export error:', error.message);
    res.status(500).json({ error: 'Could not export the report.' });
  }
});

// ── A faculty member's OWN analytics: only their appointments and hours, never anyone else's ──
async function loadFacultyAnalytics(facultyId, range) {
  const [appointments, { official, added }] = await Promise.all([
    Appointment.find({ facultyId, ...periodFilter(range) }).select(APPOINTMENT_FIELDS).lean(),
    usesHoursNow(range) ? hoursThisWeek([facultyId]) : { official: [], added: [] },
  ]);
  return buildFacultyAnalytics({ appointments, official, added, todayIso: manilaNow().dateStr, period: periodOf(range) });
}

router.get('/me', requireAuth(['FACULTY', 'DEAN']), readPeriod, async (req, res) => {
  try {
    res.json({ generatedAt: new Date().toISOString(), ...(await loadFacultyAnalytics(req.user.userId, req.range)) });
  } catch (error) {
    console.error('Faculty analytics error:', error.message);
    res.status(500).json({ error: 'Could not compute your analytics.' });
  }
});

// CSV of the logged-in faculty member's own analytics (never anyone else's: the id comes from the token).
router.get('/me.csv', requireAuth(['FACULTY', 'DEAN']), readPeriod, async (req, res) => {
  try {
    const [report, me] = await Promise.all([loadFacultyAnalytics(req.user.userId, req.range), User.findById(req.user.userId).select('name').lean()]);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="my-analytics-${manilaNow().dateStr}.csv"` });
    res.send(facultyReportCsv(report, { generatedAt: new Date().toISOString(), name: me?.name || '' }));
  } catch (error) {
    console.error('Faculty export error:', error.message);
    res.status(500).json({ error: 'Could not export your analytics.' });
  }
});

module.exports = router;
